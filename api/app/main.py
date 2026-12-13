"""RINF Describe HTTP API.

Every page is built live from ERA's SPARQL endpoint with the describe shapes
(livepage.py): the class pages, the plain triples and their labels (live.py). The
search box asks RINF Atlas's public search API (atlas.py); the start-page examples
and the sitemaps are SPARQL queries too, kept for a day. Nothing is stored.
"""
from __future__ import annotations

import logging
import math
import os
import re
import tempfile
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from urllib.parse import quote_plus
from xml.sax.saxutils import escape

import httpx
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from . import atlas, datamodel, live, livepage, ontology, shapes
from . import rdf as R
from .cache import TTLCache

log = logging.getLogger("describe")

# Environments, in menu order: key=label pairs; the first is the default.
ENVS = [tuple((part.split("=", 1) + [part.upper()])[:2]) for part in
        (p.strip() for p in os.environ.get("DESCRIBE_ENVS", "prod=PROD,uat=UAT").split(",")) if part]
ENDPOINTS = {
    "prod": "https://graph.data.era.europa.eu/repositories/rinf-plus",
    "uat": "https://graph.uat.data.test-era.europa.eu/repositories/rinf-plus",
}
# ERA's dataset explorer: who published a graph, and when.
DATASET_APIS = {
    "prod": "https://rinf.data.era.europa.eu/api/v1",
    "uat": "https://rinf.uat.data.test-era.europa.eu/api/v1",
}
for _k, _v in os.environ.items():  # DESCRIBE_SPARQL_PROD=https://... overrides or adds one, DESCRIBE_DATASETS_PROD too
    for _prefix, _map in (("DESCRIBE_SPARQL_", ENDPOINTS), ("DESCRIBE_DATASETS_", DATASET_APIS)):
        if _k.startswith(_prefix) and _v.strip():
            _map[_k[len(_prefix):].lower()] = _v.strip()
# Rows per SPARQL query and queries in flight for a page.
LIVE_BATCH = int(os.environ.get("DESCRIBE_LIVE_BATCH", "12"))
LIVE_WORKERS = int(os.environ.get("DESCRIBE_LIVE_WORKERS", "8"))
PAGE_CACHE_SECONDS = 600
DAY = 86400
# RINF Atlas: the "Open in RINF Atlas" button and the search box. Empty: IRIs only.
ATLAS_URL = os.environ.get("DESCRIBE_ATLAS_URL", "https://rinf-atlas.matdata.eu").rstrip("/")
# Public address of the instance; with it the API serves the sitemaps of the describe pages
# (docs/seo.md). Without it there are none.
PUBLIC_URL = os.environ.get("DESCRIBE_PUBLIC_URL", "").strip().rstrip("/")
SITEMAP_SIZE = 40000  # URLs per sitemap file (the protocol allows 50,000)
# The sitemaps are built in the background, once a day, and served from files here.
SITEMAP_DIR = Path(os.environ.get("DESCRIBE_SITEMAP_DIR") or Path(tempfile.gettempdir()) / "describe-sitemaps")
SITEMAP_TIMEOUT = 300.0  # one sitemap query: tens of seconds over the whole store
TRIPLES_MAX = 5000  # triples in /api/triples and in an export
GRAPH_MAX = 200

dset: shapes.DescribeSet = shapes.DescribeSet([], {})
shape_error: str | None = None  # why the shapes did not load, for /api/health
_cache = TTLCache(int(os.environ.get("DESCRIBE_CACHE_ENTRIES", "2000")),
                  int(float(os.environ.get("DESCRIBE_CACHE_MB", "64")) * 1024 * 1024) or None)
ontologies = ontology.Cache()


@asynccontextmanager
async def lifespan(app: FastAPI):
    global dset, shape_error
    try:
        dset = shapes.load()
    except shapes.ShapeError as e:  # pages then show the generic tabs only
        log.error("describe shapes are invalid, no class pages: %s", e)
        shape_error = str(e)
    if PUBLIC_URL and dset.shapes:
        threading.Thread(target=_sitemap_loop, name="sitemaps", daemon=True).start()
    yield


app = FastAPI(title="RINF Describe API", version="1.4.0", lifespan=lifespan,
              docs_url="/api/docs", openapi_url="/api/openapi.json")
app.add_middleware(GZipMiddleware, minimum_size=1024)

# How long browsers and proxies may keep an answer, in step with what the API keeps itself.
# Answers that set their own Cache-Control (exports, sitemaps) keep it; errors are not kept.
_BROWSER_SECONDS = {"/api/examples": 3600, "/api/config": 300, "/api/health": 0}


@app.middleware("http")
async def cache_headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if request.method == "GET" and path.startswith("/api/") and "cache-control" not in response.headers:
        seconds = _BROWSER_SECONDS.get(path, PAGE_CACHE_SECONDS // 2) if response.status_code == 200 else 0
        response.headers["Cache-Control"] = f"public, max-age={seconds}" if seconds else "no-store"
    return response


@app.exception_handler(live.Overloaded)
async def overloaded(request: Request, e: live.Overloaded):
    """Too many queries to ERA in flight, or ERA keeps failing: ask the client to come back."""
    log.warning("%s: %s", request.url.path, e)
    return JSONResponse({"detail": "ERA's SPARQL endpoint is busy or not answering; try again shortly."},
                        status_code=503, headers={"Retry-After": str(e.retry_after), "Cache-Control": "no-store"})


def _cached(key: tuple, seconds: float | Callable[[Any], float], fn: Callable[[], Any]) -> Any:
    """fn(), kept for `seconds` under key (or for as long as `seconds(value)` says); see cache.py."""
    return _cache.get(key, seconds, fn)


def _env(env: str | None) -> str:
    keys = [k for k, _ in ENVS]
    if not env:
        env = keys[0]
    if env not in keys or env not in ENDPOINTS:
        raise HTTPException(404, f"unknown environment {env!r}")
    return env


def _iri(uri: str) -> str:
    """An IRI from a request: http(s) only, which every IRI in ERA's data is. Pages link to it,
    so javascript: or data: must not get through."""
    if not (R.valid_iri(uri) and uri.lower().startswith(("http://", "https://"))):
        raise HTTPException(400, "not a valid IRI: an http(s) address is expected")
    return uri


def _sparql(env: str, query: str, timeout: float = 30.0) -> list[dict]:
    try:
        return live.sparql(ENDPOINTS[env], query, timeout)
    except httpx.HTTPError as e:
        raise HTTPException(502, f"ERA's SPARQL endpoint did not answer: {e}") from e


def _labels(env: str, iris: set[str]) -> dict[str, str]:
    """skos:prefLabel or rdfs:label of each IRI, read from the endpoint (labels are a nicety:
    an endpoint that fails here leaves them out)."""
    if not iris:
        return {}
    try:
        with ThreadPoolExecutor(4) as pool:
            return livepage.labels(lambda q: live.sparql(ENDPOINTS[env], q), iris, pool)
    except (httpx.HTTPError, live.Overloaded) as e:
        log.warning("%s: no labels: %s", env, e)
        return {}


def _triples(env: str, iri: str, direction: str, limit: int) -> tuple[list[dict], dict[str, str]]:
    try:
        return live.triples(ENDPOINTS[env], iri, direction, limit)
    except httpx.HTTPError as e:
        raise HTTPException(502, f"ERA's SPARQL endpoint did not answer: {e}") from e


@app.get("/api/health")
def health():
    """Up, and with its class pages: 503 when the shapes did not load (the pages would quietly
    show the generic tabs only), so the container's health check and monitoring see it."""
    body = {"ok": shape_error is None and bool(dset.shapes), "shapes": len(dset.shapes)}
    if body["ok"]:
        return body
    return JSONResponse({**body, "error": shape_error or "no describe shapes found"}, status_code=503)


@app.get("/api/config")
def config():
    return {"envs": [{"key": k, "label": label} for k, label in ENVS if k in ENDPOINTS],
            "atlasUrl": ATLAS_URL or None}


def _ontology(env: str) -> ontology.Ontology:
    return ontologies.get(env, lambda q: live.sparql(ENDPOINTS[env], q, 60.0))


_PATH_IRI = re.compile(r"<([^>]+)>")


def _terms(ds: shapes.DocShape, doc: dict, onto: ontology.Ontology) -> dict[str, dict]:
    """Label, definition, unit and RINF index of the properties on a page: in its rows' paths
    and among its RINF parameters."""
    iris: set[str] = set()
    for row in ds.rows:
        for p in [row.path, *row.params.values(), *(c.path for c in row.columns)]:
            iris.update(_PATH_IRI.findall(p or ""))
    for e in doc["rows"].values():
        for x in e.get("parameters", []):
            iris.add(x["p"])
            if x.get("via"):
                iris.add(x["via"])
    for lst in doc.get("dataStatus", {}).values():
        iris.update(lst)
    return onto.subset(iris)


def _page(env: str, iri: str) -> dict:
    """The class pages of a resource built from ERA's endpoint, kept for a few minutes."""
    def build():
        try:
            return livepage.page(lambda q: live.sparql(ENDPOINTS[env], q), iri, dset,
                                 batch=LIVE_BATCH, workers=LIVE_WORKERS, onto=_ontology(env))
        except httpx.HTTPError as e:
            raise HTTPException(502, f"ERA's SPARQL endpoint did not answer: {e}") from e
    # A shape can keep its pages longer (rd:cacheSeconds: a national line sums up thousands of tracks).
    return _cached(("page", env, iri), lambda p: p.get("cacheSeconds") or PAGE_CACHE_SECONDS, build)


def _dataset(env: str, graph: str | None) -> dict | None:
    """Publisher, title, country and publication date of a provider graph (ERA's dataset explorer)."""
    if not graph:
        return None
    pub = _cached(("datasets", env), 3600, lambda: live.published(DATASET_APIS.get(env)))
    d = pub.get(graph.rstrip("/").rsplit("/", 1)[-1])
    return {"graph": graph, **d} if d else {"graph": graph}


ERA = "http://data.europa.eu/949/"
TRAIL_HOPS = 4


class _NoTrail(Exception):
    """The trail could not be read: not cached, so the next request tries again."""


def _trail(env: str, iri: str) -> list[dict]:
    """What the resource is part of, nearest first: era:isPartOf (or the inverse era:hasPart,
    as the pages' shape:part-of), or a section's era:nationalLine, followed up a few steps (a
    tunnel, its track, its section of line, the line). Each step with its label, the class it
    has a page for (or its ERA class) and that page's name. Where a resource is part of several
    things, the first by IRI is taken, so the trail is stable."""
    step = f"(<{ERA}isPartOf>|^<{ERA}hasPart>|<{ERA}nationalLine>)"
    nest, names = "", [f"?x{i}" for i in range(TRAIL_HOPS)]
    for i in reversed(range(TRAIL_HOPS)):
        prev = f"<{iri}>" if i == 0 else names[i - 1]
        nest = f"OPTIONAL {{ {prev} {step} {names[i]} FILTER(isIRI({names[i]}) && {names[i]} != <{iri}>) {nest} }}"
    try:
        rows = live.sparql(ENDPOINTS[env], f"SELECT {' '.join(names)} WHERE {{ {nest} }} ORDER BY {' '.join(names)} LIMIT 1")
    except (httpx.HTTPError, live.Overloaded) as e:
        log.warning("%s: no trail: %s", env, e)
        raise _NoTrail from e
    chain: list[str] = []
    for n in names:
        v = rows[0].get(n[1:], {}).get("value") if rows else None
        if not v or v in chain or v == iri:
            break
        chain.append(v)
    if not chain:
        return []
    try:
        types = live.sparql(ENDPOINTS[env], "SELECT ?s ?t WHERE { VALUES ?s { " + " ".join(f"<{c}>" for c in chain)
                            + " } ?s a ?t FILTER(STRSTARTS(STR(?t), '" + ERA + "')) }")
    except (httpx.HTTPError, live.Overloaded) as e:
        raise _NoTrail from e
    onto = _ontology(env)
    paged = {s.class_iri: s.label for s in dset.shapes}
    by: dict[str, list[str]] = {}
    for b in types:
        by.setdefault(b["s"]["value"], []).append(b["t"]["value"])
    labels = _labels(env, set(chain))
    out = []
    for c in chain:
        ts = sorted(by.get(c, []), key=lambda t: (t not in paged, -onto.depth(t), t))
        cls = ts[0] if ts else None
        name = paged.get(cls) or (onto.classes.get(cls) or {}).get("label") if cls else None
        out.append({"iri": c, "label": labels.get(c), "class": cls, "classLabel": name})
    return out


def _trail_or_none(env: str, iri: str) -> list[dict]:
    try:
        return _cached(("trail", env, iri), PAGE_CACHE_SECONDS, lambda: _trail(env, iri))
    except _NoTrail:
        return []


def _definition(onto: ontology.Ontology, classes: list[str], pages: list[dict]) -> dict | None:
    """The ERA definition of the class the page is about (the first class page's class, else the
    most specific ERA class): its label and the first sentence of its rdfs:comment."""
    order = [p["class"] for p in pages] + sorted(classes, key=lambda c: -onto.depth(c))
    for c in order:
        info = onto.classes.get(c) or {}
        text = (info.get("comment") or "").strip()
        if text:
            first = re.split(r"(?<=[.!?])\s+(?=[A-Z])", text, maxsplit=1)[0]
            return {"class": c, "label": info.get("label"), "text": first}
    return None


def _rules(onto: ontology.Ontology, classes: list[str], terms: dict[str, dict]) -> dict[str, dict]:
    """What ERA's SHACL shapes say about the page's properties on the resource's classes (and
    their superclasses): datatype or class, and how many values are allowed."""
    cs = list(dict.fromkeys([*classes, *(a for c in classes for a in onto.ancestors(c))]))
    out: dict[str, dict] = {}
    for c in cs:
        for m in onto.model.get(c, []):
            if m["p"] in terms and m["p"] not in out:
                out[m["p"]] = {k: m[k] for k in ("min", "max", "datatype", "class") if k in m} | {"on": c}
    return out


@app.get("/api/describe")
def describe(uri: str, env: str | None = None):
    """The page of one resource: its class pages (layout + evaluated values), classes, labels."""
    env, iri = _env(env), _iri(uri)
    p = _page(env, iri)
    onto = _ontology(env)
    labels = dict(p["labels"])
    pages, terms = [], {}
    for ds, doc in p["pages"]:
        d = ds.definition(dset.groups)
        pages.append({"shape": ds.iri, "class": ds.class_iri, "label": d["label"], "rows": d["rows"],
                      "groups": d["groups"], "doc": doc})
        terms.update(_terms(ds, doc, onto))
    trail = _trail_or_none(env, iri) if p["classes"] else []
    return {"iri": iri, "env": env, "source": "live" if p["classes"] or p["counts"]["out"] else "missing",
            "trail": trail, "definition": _definition(onto, p["classes"], pages),
            "rules": _rules(onto, p["classes"], terms),
            "title": labels.get(iri), "classes": p["classes"], "graph": p["graph"],
            "dataset": _dataset(env, p["graph"]), "pages": pages, "counts": p["counts"], "labels": labels,
            "terms": terms, "chapters": onto.chapters if pages else {}, "timing": p["timing"]}


@app.get("/api/model")
def model(uri: str, env: str | None = None):
    """The data model of the resource's class from ERA's SHACL shapes (the "Data model" tab), with
    how often the resource uses each property, out and in."""
    env, iri = _env(env), _iri(uri)
    p = _page(env, iri)
    onto = _ontology(env)
    m = datamodel.model(onto, p["classes"])
    if m and p["pages"]:
        # What the page shows: its rows' paths walked from the class over ERA's model.
        m["page"] = datamodel.page_model(onto, m["focus"], p["pages"][0][0].rows, dset.groups)
    if not m:
        return {"iri": iri, "env": env, "model": None, "used": {"out": {}, "in": {}, "via": {}}}

    def used():
        # "via": given on a common characteristics subset the resource belongs to.
        q = (f"SELECT ?d ?p (COUNT(*) AS ?n) WHERE {{ {{ <{iri}> ?p ?o BIND('out' AS ?d) }} UNION "
             f"{{ ?s ?p <{iri}> BIND('in' AS ?d) }} UNION {{ <{iri}> <http://data.europa.eu/949/belongsTo> ?c . "
             f"?c a <http://data.europa.eu/949/CommonCharacteristicsSubset> ; ?p ?o BIND('via' AS ?d) }} }} GROUP BY ?d ?p")
        out: dict[str, dict[str, int]] = {"out": {}, "in": {}, "via": {}}
        for b in _sparql(env, q):
            out[b["d"]["value"]][b["p"]["value"]] = int(b["n"]["value"])
        return out
    return {"iri": iri, "env": env, "model": m, "used": _cached(("used", env, iri), PAGE_CACHE_SECONDS, used)}


@app.get("/api/model/class")
def class_model(cls: str = Query(..., alias="class"), env: str | None = None):
    """A class and its superclasses with their properties from ERA's SHACL shapes, for opening a
    branch of the data model's content tree."""
    env, c = _env(env), _iri(cls)
    m = datamodel.model(_ontology(env), [c])
    if not m:
        raise HTTPException(404, "ERA's SHACL shapes say nothing about this class")
    return {"class": c, "env": env, "focus": m["focus"], "boxes": m["boxes"], "classes": m["classes"]}


@app.get("/api/rows")
def rows(uri: str, key: str, env: str | None = None, offset: int = Query(0, ge=0, le=1_000_000)):
    """More of a table with rd:limit: its linked resources from `offset`, with their labels."""
    env, iri = _env(env), _iri(uri)
    p = _page(env, iri)
    for ds, doc in p["pages"]:
        row = next((r for r in ds.rows if r.key == key and r.columns and r.limit), None)
        if row:
            break
    else:
        raise HTTPException(404, f"no paged table {key!r} on this page")
    total = doc["rows"].get(key, {}).get("total")
    if isinstance(total, int) and offset >= total:  # past the end: no query to ERA
        return {"key": key, "offset": offset, "items": [], "total": total, "labels": {}}
    parts = livepage.branches(iri, ds, [row], status=False, offset=offset)

    def read():
        q = livepage.query(None if row.scope_all else p["graph"], parts)
        doc = livepage.assemble(shapes.DocShape(ds.iri, ds.class_iri, ds.label, [row]), _sparql(env, q))
        return doc["rows"].get(key, {})
    entry = _cached(("rows", env, iri, key, offset), PAGE_CACHE_SECONDS, read)
    found: set[str] = set()
    livepage.collect_iris(entry.get("items", []), found)
    return {"key": key, "offset": offset, "items": entry.get("items", []), "total": entry.get("total"),
            "labels": _labels(env, found)}


@app.get("/api/triples")
def triples(uri: str, env: str | None = None, dir: str = Query("out", pattern="^(out|in)$"),
            limit: int = Query(1000, ge=1, le=TRIPLES_MAX)):
    """All properties (dir=out) or incoming links (dir=in) of a resource, with labels."""
    env, iri = _env(env), _iri(uri)
    rows, labels = _triples(env, iri, dir, limit)
    return {"iri": iri, "env": env, "dir": dir, "triples": rows, "labels": labels,
            "truncated": len(rows) >= limit}


@app.get("/api/graph")
def graph(uri: str, env: str | None = None):
    """Neighbourhood of a resource for the graph view: its links out and in, one hop."""
    env, iri = _env(env), _iri(uri)
    out, lab_out = _triples(env, iri, "out", GRAPH_MAX)
    inc, lab_in = _triples(env, iri, "in", GRAPH_MAX)
    nodes = sorted({iri} | {t["o"] for t in out if t["o_iri"]} | {t["s"] for t in inc})
    types: dict[str, list[str]] = {}
    ok = [n for n in nodes if not any(c in n for c in '<> "{}|^`\\')]
    for i in range(0, len(ok), 200):
        vals = " ".join(f"<{n}>" for n in ok[i:i + 200])
        for b in _sparql(env, f"SELECT ?s ?t WHERE {{ VALUES ?s {{ {vals} }} ?s a ?t }}"):
            if b["t"]["type"] == "uri":
                types.setdefault(b["s"]["value"], []).append(b["t"]["value"])
    labels = {**lab_out, **lab_in, **_labels(env, {c for cs in types.values() for c in cs})}
    return {"iri": iri, "env": env, "out": out, "in": inc, "types": types, "labels": labels}


_SAFE = re.compile(r"[^A-Za-z0-9_.-]+")


@app.get("/api/export")
def export(uri: str, env: str | None = None, format: str = Query("ttl", pattern="^(ttl|nt|rdf|jsonld|csv)$")):
    """The resource's outgoing triples as Turtle, N-Triples, RDF/XML, JSON-LD or CSV."""
    env, iri = _env(env), _iri(uri)
    rows, labels = _triples(env, iri, "out", TRIPLES_MAX)
    if not rows:
        raise HTTPException(404, "no triples for this resource")
    # More than TRIPLES_MAX (an infrastructure manager, a long national line): the file holds
    # the first ones in predicate and object order, and says so.
    cut = len(rows) >= TRIPLES_MAX
    name = _SAFE.sub("-", iri.rstrip("/").rsplit("/", 1)[-1]).strip("-") or "resource"
    if format == "nt":
        body, media = R.ntriples(rows), "application/n-triples"
    elif format == "rdf":
        body, media = R.rdfxml(rows), "application/rdf+xml"
    elif format == "jsonld":
        body, media = R.jsonld(rows), "application/ld+json"
    elif format == "csv":
        body, media = R.table(rows, labels), "text/csv"
    else:
        note = f"\nthe first {TRIPLES_MAX} triples only: the resource has more" if cut else ""
        body, media = R.turtle(rows, f"{iri}\nenvironment {env}, from ERA's SPARQL endpoint{note}"), "text/turtle"
    headers = {"Content-Disposition": f'attachment; filename="{name}.{format}"'}
    if cut:
        headers["X-Describe-Truncated"] = str(TRIPLES_MAX)
    return Response(body, media_type=f"{media}; charset=utf-8", headers=headers)


def _classes(env: str | None = None) -> list[str]:
    """The classes that have a class page: those of the shapes and their subclasses (every
    infrastructure class has the base page)."""
    own = {s.class_iri for s in dset.shapes}
    onto = _ontology(env or ENVS[0][0])
    return sorted(own.union(*(onto.descendants(c) for c in own)))


def _example_shapes() -> list[shapes.DocShape]:
    """The shapes of a class of its own: not a base page under other class pages."""
    onto = _ontology(ENVS[0][0])
    own = {s.class_iri for s in dset.shapes}
    return [s for s in dset.shapes if not (onto.descendants(s.class_iri) & own)]


@app.get("/api/search")
def search(q: str = Query(..., min_length=2, max_length=200), env: str | None = None,
           limit: int = Query(20, ge=1, le=50)):
    """Resources of a class with a page layout whose name matches, from RINF Atlas's search."""
    env = _env(env)
    if R.valid_iri(q) and q.startswith("http"):
        return {"results": [{"iri": q, "label": None, "class": None}]}
    if not ATLAS_URL:
        return {"results": []}
    try:
        return {"results": atlas.search(ATLAS_URL, env, q, _classes(env), limit)}
    except httpx.HTTPError as e:
        raise HTTPException(502, f"RINF Atlas's search did not answer: {e}") from e


@app.get("/api/examples")
def examples(env: str | None = None):
    """One resource per class page, for the start page."""
    env = _env(env)

    def find():
        out = []
        for ds in sorted(_example_shapes(), key=lambda s: s.label):
            hit = _sparql(env, f"SELECT ?s WHERE {{ ?s a <{ds.class_iri}> FILTER(isIRI(?s)) }} LIMIT 1")
            if hit:
                out.append({"class": ds.class_iri, "classLabel": ds.label, "iri": hit[0]["s"]["value"]})
        labels = _labels(env, {r["iri"] for r in out})
        return [{**r, "label": labels.get(r["iri"])} for r in out]
    return {"results": _cached(("examples", env), DAY, find)}


# ---------- sitemaps: one URL per resource with a class page, default environment only ----------
# Each file is one query over the whole store that takes 15 to 30 s and longer the further in
# it starts, more than a crawler (or nginx) waits for. So a background thread builds them all,
# one after the other, when the API starts and then once a day, and the API serves the files.
_XML = "application/xml; charset=utf-8"
_SITEMAP_HEADERS = {"Cache-Control": "public, max-age=3600"}
_sitemaps: dict[str, Any] = {"files": None, "built": None}  # files: how many the index lists


def _form(v: str) -> str:
    """Form encoding as the browser's URLSearchParams writes it (which also escapes ~)."""
    return quote_plus(v, safe="*").replace("~", "%7E")


def _sitemap_env() -> str:
    if not PUBLIC_URL:
        raise HTTPException(404, "no sitemap: DESCRIBE_PUBLIC_URL is not set")
    return ENVS[0][0]


def _sitemap_values() -> str:
    return " ".join(f"<{c}>" for c in _classes())


def _sitemap_xml(env: str, n: int) -> str | None:
    """The n-th file of describe pages (from 1), with the publication date of their dataset;
    None past the last."""
    rows = _sparql(env, f"""SELECT ?s (SAMPLE(?g) AS ?graph) WHERE {{ VALUES ?c {{ {_sitemap_values()} }}
                            GRAPH ?g {{ ?s a ?c }} FILTER(isIRI(?s)) }}
                            GROUP BY ?s ORDER BY ?s OFFSET {(n - 1) * SITEMAP_SIZE} LIMIT {SITEMAP_SIZE}""",
                   timeout=SITEMAP_TIMEOUT)
    if not rows:
        return None
    out = []
    for r in rows:
        iri = r["s"]["value"]
        # The same address the pages give as canonical (web/src/seo.ts): uri, then env.
        loc = f"{PUBLIC_URL}/describe?uri={_form(iri)}&env={_form(env)}"
        modified = (_dataset(env, r["graph"]["value"]) or {}).get("modified") if "graph" in r else None
        mod = f"<lastmod>{modified[:10]}</lastmod>" if modified else ""
        out.append(f"  <url><loc>{escape(loc)}</loc>{mod}</url>\n")
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
            f"{''.join(out)}</urlset>\n")


def build_sitemaps() -> int:
    """Write every sitemap file to SITEMAP_DIR (each replaced whole, so the old one is served
    until the new one is there) and drop files past the last. Returns how many there are."""
    env = ENVS[0][0]
    t0 = time.perf_counter()
    res = _sparql(env, f"SELECT (COUNT(DISTINCT ?s) AS ?n) WHERE {{ VALUES ?c {{ {_sitemap_values()} }} "
                       "?s a ?c FILTER(isIRI(?s)) }", timeout=SITEMAP_TIMEOUT) if _classes() else []
    files = math.ceil((int(res[0]["n"]["value"]) if res else 0) / SITEMAP_SIZE)
    SITEMAP_DIR.mkdir(parents=True, exist_ok=True)
    if _sitemaps["files"] is None or files > _sitemaps["files"]:
        _sitemaps["files"] = files  # the index may list the new files while they are built
    n = 0
    for n in range(1, files + 1):
        xml = _sitemap_xml(env, n)
        if xml is None:
            n -= 1
            break
        tmp = SITEMAP_DIR / f".sitemap-{n}.xml.tmp"
        tmp.write_text(xml, encoding="utf-8")
        tmp.replace(SITEMAP_DIR / f"sitemap-{n}.xml")
    for old in SITEMAP_DIR.glob("sitemap-*.xml"):
        if int(old.stem.split("-")[1]) > n:
            old.unlink(missing_ok=True)
    _sitemaps.update(files=n, built=time.time())
    log.info("sitemaps: %d files built in %.0f s", n, time.perf_counter() - t0)
    return n


def _sitemap_loop() -> None:
    # Files kept from before a restart (a volume) are served while the new ones are built.
    kept = [int(f.stem.split("-")[1]) for f in SITEMAP_DIR.glob("sitemap-*.xml")] if SITEMAP_DIR.is_dir() else []
    if kept:
        _sitemaps["files"] = max(kept)
    while True:
        try:
            build_sitemaps()
            wait = DAY
        except Exception as e:  # noqa: BLE001 - ERA down or slow: keep the old files, try again soon
            log.warning("sitemaps not built, retrying in 15 minutes: %s", e)
            wait = 900
        time.sleep(wait)


def _not_yet() -> Response:
    return Response("The sitemaps are being built; try again later.\n", status_code=503,
                    media_type="text/plain", headers={"Retry-After": "900", "Cache-Control": "no-store"})


@app.get("/api/sitemap.xml")
def sitemap_index():
    """Sitemap index: the static pages (sitemap-site.xml, written by the web container) and
    one file per SITEMAP_SIZE describe pages. nginx serves it at /sitemap.xml."""
    _sitemap_env()
    files = _sitemaps["files"]
    if files is None:
        return _not_yet()
    locs = [f"{PUBLIC_URL}/sitemap-site.xml"] + [f"{PUBLIC_URL}/sitemap-{i}.xml" for i in range(1, files + 1)]
    body = "".join(f"  <sitemap><loc>{escape(u)}</loc></sitemap>\n" for u in locs)
    return Response('<?xml version="1.0" encoding="UTF-8"?>\n'
                    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
                    f"{body}</sitemapindex>\n", media_type=_XML, headers=_SITEMAP_HEADERS)


@app.get("/api/sitemap-{n:int}.xml")
def sitemap_page(n: int):
    """The n-th file of describe pages (from 1), as last built."""
    _sitemap_env()
    path = SITEMAP_DIR / f"sitemap-{n}.xml"
    if n >= 1 and path.is_file():
        return Response(path.read_bytes(), media_type=_XML, headers=_SITEMAP_HEADERS)
    if n >= 1 and (_sitemaps["files"] is None or n <= _sitemaps["files"]):
        return _not_yet()
    raise HTTPException(404, "no such sitemap")

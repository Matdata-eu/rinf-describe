"""RINF Atlas's public search, for the search box: names of sections of line, tracks and the
other classes with a page layout, found in Atlas's full-text index.

Atlas 2.x serves its search through TripleTrail's map API at `{tripletrail}/tiles/features`
(Atlas 1.x's `/api/search` is gone). `{tripletrail}` is the environment's TripleTrail path from
Atlas's `/api/envs` (e.g. `/tt/rinf-prod` when TripleTrail is shared with other apps), or
`/tt/{env}` when Atlas does not say. The class keys come from Atlas's `/api/meta`."""
from __future__ import annotations

import time
from urllib.parse import urljoin

import httpx

_client = httpx.Client(headers={"Accept": "application/json",
                                "User-Agent": "rinf-describe (+https://github.com/Matdata-eu/rinf-describe)"},
                       timeout=10.0)
_meta: dict[tuple[str, str], tuple[float, dict[str, tuple[str, int]]]] = {}
_tt: dict[tuple[str, str], tuple[float, str]] = {}

# TripleTrail lists the features collection by collection, in the order asked, so a few more
# than `limit` are fetched and ranked here (see `_rank`).
_FETCH_FACTOR = 3
_FETCH_MAX = 150


def class_keys(base: str, env: str) -> dict[str, tuple[str, int]]:
    """Atlas's (class key, feature count) of each class IRI it maps, kept for an hour."""
    hit = _meta.get((base, env))
    if hit and time.time() - hit[0] < 3600:
        return hit[1]
    r = _client.get(f"{base}/api/meta", params={"env": env})
    r.raise_for_status()
    keys = {c["class_iri"]: (c["class"], c.get("count") or 0)
            for c in r.json().get("classes", []) if c.get("class_iri") and c.get("class")}
    _meta[(base, env)] = (time.time(), keys)
    return keys


def tripletrail_url(base: str, env: str) -> str:
    """The URL of the environment's TripleTrail map API, from Atlas's `/api/envs`, kept for an hour.

    Falls back to `{base}/tt/{env}` when Atlas has no `/api/envs` or does not list a
    `tripletrail` path for the environment (Atlas 2.0 and 2.1 on a TripleTrail of its own)."""
    hit = _tt.get((base, env))
    if hit and time.time() - hit[0] < 3600:
        return hit[1]
    path, known = f"/tt/{env}", False
    try:
        r = _client.get(f"{base}/api/envs")
        known = r.status_code in (200, 404)
        if r.status_code == 200:
            for e in r.json():
                if isinstance(e, dict) and e.get("key") == env and e.get("tripletrail"):
                    path = e["tripletrail"]
                    break
    except (httpx.HTTPError, ValueError):
        known = False
    url = urljoin(base.rstrip("/") + "/", path).rstrip("/")
    if known:  # an Atlas that could not answer is asked again next time
        _tt[(base, env)] = (time.time(), url)
    return url


def _rank(label: str | None, q: str) -> int:
    """0 = the name is the query, 1 = starts with it, 2 = a word starts with it, 3 = other."""
    name, q = (label or "").casefold(), q.casefold().strip()
    if name == q:
        return 0
    if name.startswith(q):
        return 1
    if any(w.startswith(q) for w in name.replace("|", " ").replace("-", " ").split()):
        return 2
    return 3


def search(base: str, env: str, q: str, classes: list[str], limit: int) -> list[dict]:
    """[{iri, label, class}] of the resources of `classes` whose name matches q, best first."""
    keys = class_keys(base, env)
    # Smaller classes first, so that tracks and signals (hundreds of thousands) do not fill
    # the page before operational points, tunnels or sections of line get a turn.
    wanted = sorted({keys[c] for c in classes if c in keys}, key=lambda kc: (kc[1], kc[0]))
    if not wanted:
        return []
    iri_of = {k: c for c, (k, _) in keys.items()}
    params = [("collection", k) for k, _ in wanted]
    params += [("q", q), ("limit", str(min(limit * _FETCH_FACTOR, _FETCH_MAX)))]
    r = _client.get(f"{tripletrail_url(base, env)}/tiles/features", params=params)
    r.raise_for_status()
    hits = [{"iri": f["iri"], "label": f.get("label"), "class": iri_of.get(f.get("collection")) or f.get("class")}
            for f in r.json().get("features", []) if f.get("iri")]
    hits.sort(key=lambda h: _rank(h["label"], q))  # stable: Atlas's order within a rank
    return hits[:limit]

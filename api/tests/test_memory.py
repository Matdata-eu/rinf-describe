"""#25: a huge entity's page must not hold every SPARQL result at once."""
import json

from app import live, livepage
from app.shapes import DocShape, Row


def test_parse_results_shares_equal_terms():
    t = {"type": "uri", "value": "http://example.org/track/1"}
    doc = {"head": {"vars": ["k", "c", "v"]}, "results": {"bindings": [
        {"k": {"type": "literal", "value": "o|r"}, "c": t, "v": {"type": "literal", "value": "10"}},
        {"k": {"type": "literal", "value": "o|r"}, "c": t, "v": {"type": "literal", "value": "20"}},
    ]}}
    a, b = live.parse_results(json.dumps(doc).encode())
    assert a == doc["results"]["bindings"][0] and b == doc["results"]["bindings"][1]
    assert a["c"] is b["c"] and a["k"] is b["k"]  # one dict per distinct term
    assert a is not b and a["v"] is not b["v"]


def test_assembler_fed_in_parts_builds_the_same_document():
    ds = DocShape("urn:ds", "urn:class", "Thing", [
        Row("length", "Length", "urn:p", over="urn:child", aggregate="sum"),
        Row("name", "Name", "urn:name"),
    ])

    def b(k, v, c=None):
        out = {"k": {"type": "literal", "value": k}, "v": {"type": "literal", "value": v}}
        if c:
            out["c"] = {"type": "uri", "value": c}
        return out

    rows = [b("o|length", "3", "urn:c1"), b("v|name", "A"), b("o|length", "4", "urn:c2"),
            b("o|length", "3", "urn:c1"), b("v|name", "A")]
    whole = livepage.assemble(ds, rows)
    parts = livepage.Assembler(ds)
    for n in range(0, len(rows), 2):
        parts.feed(rows[n:n + 2])
    assert parts.doc() == whole
    assert whole["rows"]["name"]["values"] == [{"value": "A"}]

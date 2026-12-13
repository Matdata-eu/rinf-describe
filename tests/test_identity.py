"""The identity line and the ERA rules a page gets from the ontology (api/app/main.py)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "api"))

from app import main  # noqa: E402
from app.ontology import Ontology  # noqa: E402

ERA = "http://data.europa.eu/949/"


def onto() -> Ontology:
    o = Ontology()
    o.parents = {f"{ERA}Tunnel": {f"{ERA}InfrastructureElement"}}
    o.classes = {f"{ERA}Tunnel": {"label": "Tunnel", "comment": "A tunnel is a hole. It has two ends."},
                 f"{ERA}InfrastructureElement": {"label": "Infrastructure element", "comment": "Anything."}}
    o.model = {f"{ERA}Tunnel": [{"p": f"{ERA}length", "max": 1, "datatype": "xsd:double"}],
               f"{ERA}InfrastructureElement": [{"p": f"{ERA}length", "min": 1}, {"p": f"{ERA}inCountry", "max": 1}]}
    return o


def test_definition_is_the_first_sentence_of_the_page_class():
    d = main._definition(onto(), [f"{ERA}InfrastructureElement", f"{ERA}Tunnel"], [{"class": f"{ERA}Tunnel"}])
    assert d == {"class": f"{ERA}Tunnel", "label": "Tunnel", "text": "A tunnel is a hole."}


def test_definition_falls_back_to_the_most_specific_class():
    d = main._definition(onto(), [f"{ERA}InfrastructureElement", f"{ERA}Tunnel"], [])
    assert d["class"] == f"{ERA}Tunnel"


def test_rules_take_the_nearest_class_and_only_page_terms():
    r = main._rules(onto(), [f"{ERA}Tunnel"], {f"{ERA}length": {}})
    assert r == {f"{ERA}length": {"max": 1, "datatype": "xsd:double", "on": f"{ERA}Tunnel"}}

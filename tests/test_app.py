import pytest
from fastapi.testclient import TestClient

from sqltool import app as app_module

client = TestClient(app_module.app)


def test_transform_substitutes_then_minifies():
    response = client.post(
        "/api/transform",
        json={"sql": "select *\nfrom {{ t }} -- x", "variables": {"t": "a.b"}, "substitute": True, "minify": True},
    )
    assert response.json()["sql"] == "select * from a.b"


def test_tokens_unavailable_is_not_an_error(monkeypatch):
    def fail():
        raise OSError("offline")

    monkeypatch.setattr(app_module, "_encoder", fail)
    response = client.post("/api/tokens", json={"texts": ["select 1"]})
    assert response.status_code == 200
    assert response.json()["counts"] is None


@pytest.mark.parametrize(
    ("content", "status", "body"),
    [(None, 200, {}), ('{"a": 1}', 200, {"a": 1}), ("{bad", 500, None), ("[1]", 500, None)],
)
def test_config(tmp_path, monkeypatch, content, status, body):
    path = tmp_path / "variables.json"
    if content is not None:
        path.write_text(content, encoding="utf-8")
    monkeypatch.setattr(app_module, "VARIABLES_FILE", path)
    monkeypatch.setattr(app_module, "NAMES_FILE", tmp_path / "names.json")
    response = client.get("/api/config")
    assert response.status_code == status
    if body is not None:
        assert response.json() == {"variables": body, "names": {}}


def test_names_are_replaced_then_filled_in():
    body = {"sql": "select 1 from OLD.S.t", "names": {"OLD": "{db}"}, "variables": {"db": "NEW"}}
    assert client.post("/api/transform", json=body).json()["sql"] == "select 1 from {db}.S.t"
    result = client.post("/api/transform", json=body | {"substitute": True}).json()
    assert (result["sql"], result["names_replaced"]) == ("select 1 from NEW.S.t", 1)


def test_validate():
    response = client.post("/api/validate", json={"sql": "select 1\nfrom t where"})
    assert response.json()["errors"][0]["line"] == 2


def test_index_and_vendored_formatter_are_served():
    assert "Snowflake SQL" in client.get("/").text
    assert client.get("/vendor/sql-formatter.min.js").status_code == 200

import pytest
from fastapi.testclient import TestClient

from sqltool import app as app_module

client = TestClient(app_module.app)


def test_transform_replaces_then_minifies():
    body = {"sql": "select *\nfrom {{ t }} -- x", "names": {"{{ t }}": "a.b"}, "minify": True}
    assert client.post("/api/transform", json=body).json() == {"sql": "select * from a.b", "replaced": 1}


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
def test_default_names(tmp_path, monkeypatch, content, status, body):
    path = tmp_path / "names.json"
    if content is not None:
        path.write_text(content, encoding="utf-8")
    monkeypatch.setattr(app_module, "NAMES_FILE", path)
    response = client.get("/api/names")
    assert response.status_code == status
    if body is not None:
        assert response.json() == body


def test_validate_checks_the_replaced_query():
    body = {"sql": "select 1\nfrom t where [x]"}
    assert client.post("/api/validate", json=body | {"names": {"[x]": ""}}).json()["errors"][0]["line"] == 2
    assert client.post("/api/validate", json=body | {"names": {"[x]": "a = 1"}}).json()["errors"] == []


def test_index_and_vendored_formatter_are_served():
    assert "Snowflake SQL" in client.get("/").text
    assert client.get("/vendor/sql-formatter.min.js").status_code == 200

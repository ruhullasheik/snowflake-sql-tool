import pytest
from fastapi.testclient import TestClient

from sqltool import app as app_module

client = TestClient(app_module.app)


def test_transform_substitutes_then_minifies():
    response = client.post(
        "/api/transform",
        json={"sql": "select *\nfrom {{ t }} -- x", "variables": {"t": "a.b"}, "substitute": True, "minify": True},
    )
    assert response.json() == {"sql": "select * from a.b", "missing": []}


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
def test_configured_variables(tmp_path, monkeypatch, content, status, body):
    path = tmp_path / "variables.json"
    if content is not None:
        path.write_text(content, encoding="utf-8")
    monkeypatch.setattr(app_module, "VARIABLES_FILE", path)
    response = client.get("/api/variables")
    assert response.status_code == status
    if body is not None:
        assert response.json() == body


def test_index_and_vendored_formatter_are_served():
    assert "Snowflake SQL" in client.get("/").text
    assert client.get("/vendor/sql-formatter.min.js").status_code == 200

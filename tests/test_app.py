import re

import pytest
from fastapi.testclient import TestClient

from sql4mat import app as app_module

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
    body = {"sql": "select 1\nfrom t where [x]", "rules": ["syntax", "word"], "word": "a"}
    result = client.post("/api/validate", json=body | {"names": {"[x]": ""}}).json()
    assert result["syntax"]["errors"][0]["line"] == 2
    assert len(result["word"]["errors"]) == 1
    result = client.post("/api/validate", json=body | {"names": {"[x]": "a = 1"}}).json()
    assert all(rule == {"errors": [], "unchecked": []} for rule in result.values())


def test_unknown_rules_are_rejected():
    assert client.post("/api/validate", json={"sql": "select 1", "rules": ["other"]}).status_code == 422


def test_page_may_only_contact_its_own_server():
    policy = re.search(r'Content-Security-Policy" content="([^"]+)"', client.get("/").text).group(1)
    assert "default-src 'self'" in policy
    assert "connect-src" not in policy and "http" not in policy and "*" not in policy


def test_index_and_vendored_formatter_are_served():
    assert client.get("/favicon.svg").headers["content-type"].startswith("image/svg+xml")
    assert "<h1>sql4mat</h1>" in client.get("/").text
    assert client.get("/vendor/sql-formatter.min.js").status_code == 200

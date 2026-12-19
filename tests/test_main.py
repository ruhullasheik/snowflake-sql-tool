import threading
from urllib.error import HTTPError
from urllib.request import urlopen

import pytest

import main


@pytest.fixture
def get():
    server = main.Server(("127.0.0.1", 0), main.Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield lambda path: urlopen(f"http://127.0.0.1:{server.server_port}{path}")
    server.shutdown()
    server.server_close()


def test_every_file_may_only_contact_its_own_server(get):
    for path in ("/", "/app.js", "/syntax-worker.js"):
        policy = get(path).headers["Content-Security-Policy"]
        assert "default-src 'self'" in policy
        assert "connect-src" not in policy and "http" not in policy and "*" not in policy


@pytest.mark.parametrize(
    ("path", "kind"),
    [
        ("/", "text/html"),
        ("/app.js", "text/javascript"),
        ("/favicon.svg", "image/svg+xml"),
        ("/vendor/pyodide/pyodide.mjs", "text/javascript"),
        ("/vendor/pyodide/pyodide.asm.wasm", "application/wasm"),
    ],
)
def test_files_have_the_right_type(get, path, kind):
    assert get(path).headers["Content-Type"].split(";")[0] == kind


def test_names_file_is_optional(get, tmp_path, monkeypatch):
    monkeypatch.setattr(main, "NAMES_FILE", tmp_path / "names.json")
    with pytest.raises(HTTPError, match="404"):
        get("/names.json")
    main.NAMES_FILE.write_text('{"a": "b"}', encoding="utf-8")
    assert get("/names.json").read() == b'{"a": "b"}'


def test_other_project_files_are_not_served(get):
    for path in ("/main.py", "/../main.py", "/%2e%2e/main.py"):
        with pytest.raises(HTTPError, match="404"):
            get(path)


def test_files_fit_cloudflare_pages():
    assert all(path.stat().st_size < 25 * 1024 * 1024 for path in main.WEB.rglob("*") if path.is_file())

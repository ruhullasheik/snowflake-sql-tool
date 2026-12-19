"""Runs sql4mat on this computer by serving the web folder. The page does all the work."""

import argparse
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
NAMES_FILE = ROOT / "names.json"  # optional


def read_headers() -> dict[str, str]:
    """The headers Cloudflare Pages sends with every file, so both behave the same."""
    lines = (WEB / "_headers").read_text(encoding="utf-8").splitlines()
    return dict(line.strip().split(": ", 1) for line in lines if line.startswith("  "))


class Handler(SimpleHTTPRequestHandler):
    headers_to_send = read_headers() | {"Cache-Control": "no-cache"}
    # Windows can have other types registered for these, which browsers refuse.
    extensions_map = SimpleHTTPRequestHandler.extensions_map | {
        ".css": "text/css",
        ".js": "text/javascript",
        ".json": "application/json",
        ".mjs": "text/javascript",
        ".svg": "image/svg+xml",
        ".wasm": "application/wasm",
    }

    def __init__(self, *args, **kwargs) -> None:
        super().__init__(*args, directory=str(WEB), **kwargs)

    def translate_path(self, path: str) -> str:
        return str(NAMES_FILE) if path == "/names.json" else super().translate_path(path)

    def end_headers(self) -> None:
        for name, value in self.headers_to_send.items():
            self.send_header(name, value)
        super().end_headers()


class Server(ThreadingHTTPServer):
    # On Windows, reuse would let two copies share a port without an error.
    allow_reuse_address = os.name == "posix"

    def handle_error(self, request, client_address) -> None:
        # Browsers drop connections they no longer need, such as when the page is reloaded.
        if not isinstance(sys.exception(), ConnectionError):
            super().handle_error(request, client_address)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run sql4mat")
    parser.add_argument("--port", type=int, default=8000)
    port = parser.parse_args().port
    try:
        server = Server(("127.0.0.1", port), Handler)
    except OSError as error:
        sys.exit(f"Could not use port {port}: {error.strerror}. Try another one with --port.")
    print(f"sql4mat is running at http://127.0.0.1:{port} (press Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

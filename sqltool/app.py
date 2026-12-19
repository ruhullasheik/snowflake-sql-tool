import json
import logging
from functools import lru_cache
from pathlib import Path
from typing import Any

import tiktoken
from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from sqltool.diff import Line, diff
from sqltool.sqltext import minify, replace_text
from sqltool.validate import validate

ROOT = Path(__file__).resolve().parent
NAMES_FILE = ROOT.parent / "names.json"
SAMPLES_DIR = ROOT / "samples"
ENCODING = "o200k_base"

log = logging.getLogger("uvicorn.error")
app = FastAPI(title="Snowflake SQL tool")


class TransformRequest(BaseModel):
    sql: str
    names: dict[str, str] = {}  # text to replace: new text
    minify: bool = False


class TransformResponse(BaseModel):
    sql: str
    replaced: int


class TokensRequest(BaseModel):
    texts: list[str]


class TokensResponse(BaseModel):
    encoding: str
    counts: list[int] | None  # None when the tokenizer could not be loaded


@lru_cache(maxsize=1)
def _encoder() -> tiktoken.Encoding:
    # Downloads the vocabulary on first use, then reads it from a local cache.
    return tiktoken.get_encoding(ENCODING)


class DiffRequest(BaseModel):
    left: str
    right: str


class Hunk(BaseModel):
    equal: bool
    left: list[Line]
    right: list[Line]


@app.post("/api/diff")
def compare(request: DiffRequest) -> list[Hunk]:
    return [Hunk(**hunk) for hunk in diff(request.left, request.right)]


@app.post("/api/transform")
def transform(request: TransformRequest) -> TransformResponse:
    sql, replaced = replace_text(request.sql, request.names)
    if request.minify:
        sql = minify(sql)
    return TransformResponse(sql=sql, replaced=replaced)


class ValidateRequest(BaseModel):
    sql: str
    names: dict[str, str] = {}


class SqlError(BaseModel):
    line: int
    message: str


class ValidateResponse(BaseModel):
    errors: list[SqlError]
    unchecked: list[str]


@app.post("/api/validate")
def check(request: ValidateRequest) -> ValidateResponse:
    sql, _ = replace_text(request.sql, request.names)
    return ValidateResponse(**validate(sql))


@app.post("/api/tokens")
def tokens(request: TokensRequest) -> TokensResponse:
    try:
        encoder = _encoder()
    except Exception as error:  # offline on first run, proxy, etc.
        log.warning("Tokenizer unavailable: %s", error)
        return TokensResponse(encoding=ENCODING, counts=None)
    counts = [len(encoder.encode(text, disallowed_special=())) for text in request.texts]
    return TokensResponse(encoding=ENCODING, counts=counts)


def _read_names(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except ValueError as error:
        raise HTTPException(500, f"{path.name} is not valid JSON: {error}") from error
    if not isinstance(data, dict):
        raise HTTPException(500, f"{path.name} must contain a JSON object")
    return data


@app.get("/api/names")
def default_names() -> dict[str, Any]:
    """Defaults from the optional names.json in the project folder."""
    return _read_names(NAMES_FILE)


class Sample(BaseModel):
    name: str
    sql: str
    names: dict[str, str]


@app.get("/api/samples")
def samples() -> list[Sample]:
    """Every samples/NAME.sql, shortest first, with replacements from an optional NAME.json."""
    found = [
        Sample(
            name=path.stem,
            sql=path.read_text(encoding="utf-8"),
            names=_read_names(path.with_suffix(".json")),
        )
        for path in SAMPLES_DIR.glob("*.sql")
    ]
    return sorted(found, key=lambda sample: len(sample.sql))


app.mount("/", StaticFiles(directory=ROOT / "static", html=True))

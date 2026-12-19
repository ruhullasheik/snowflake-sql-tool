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
from sqltool.sqltext import minify, replace_names, substitute
from sqltool.validate import validate

ROOT = Path(__file__).resolve().parent
VARIABLES_FILE = ROOT.parent / "variables.json"
NAMES_FILE = ROOT.parent / "names.json"
SAMPLES_DIR = ROOT / "samples"
ENCODING = "o200k_base"

log = logging.getLogger("uvicorn.error")
app = FastAPI(title="Snowflake SQL tool")


class TransformRequest(BaseModel):
    sql: str
    names: dict[str, str] = {}  # replaced before variables
    variables: dict[str, Any] = {}
    substitute: bool = False
    minify: bool = False


class TransformResponse(BaseModel):
    sql: str
    names_replaced: int
    missing: list[str]
    sampled: list[str]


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
    sql, names_replaced = replace_names(request.sql, request.names)
    missing, sampled = [], []
    if request.substitute:
        sql, missing, sampled = substitute(sql, request.variables)
    if request.minify:
        sql = minify(sql)
    return TransformResponse(sql=sql, names_replaced=names_replaced, missing=missing, sampled=sampled)


class ValidateRequest(BaseModel):
    sql: str
    variables: dict[str, Any] = {}


class SqlError(BaseModel):
    line: int
    message: str


class ValidateResponse(BaseModel):
    errors: list[SqlError]
    unchecked: list[str]


@app.post("/api/validate")
def check(request: ValidateRequest) -> ValidateResponse:
    return ValidateResponse(**validate(request.sql, request.variables))


@app.post("/api/tokens")
def tokens(request: TokensRequest) -> TokensResponse:
    try:
        encoder = _encoder()
    except Exception as error:  # offline on first run, proxy, etc.
        log.warning("Tokenizer unavailable: %s", error)
        return TokensResponse(encoding=ENCODING, counts=None)
    counts = [len(encoder.encode(text, disallowed_special=())) for text in request.texts]
    return TokensResponse(encoding=ENCODING, counts=counts)


def _read_config(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except ValueError as error:
        raise HTTPException(500, f"{path.name} is not valid JSON: {error}") from error
    if not isinstance(data, dict):
        raise HTTPException(500, f"{path.name} must contain a JSON object")
    return data


@app.get("/api/config")
def config() -> dict[str, dict[str, Any]]:
    """Defaults from the optional JSON files in the project folder."""
    return {"variables": _read_config(VARIABLES_FILE), "names": _read_config(NAMES_FILE)}


class Sample(BaseModel):
    name: str
    sql: str
    variables: dict[str, Any] = {}
    names: dict[str, str] = {}


@app.get("/api/samples")
def samples() -> list[Sample]:
    """Every samples/NAME.sql, shortest first, with settings from an optional NAME.json."""
    found = [
        Sample(name=path.stem, sql=path.read_text(encoding="utf-8"), **_read_config(path.with_suffix(".json")))
        for path in SAMPLES_DIR.glob("*.sql")
    ]
    return sorted(found, key=lambda sample: len(sample.sql))


app.mount("/", StaticFiles(directory=ROOT / "static", html=True))

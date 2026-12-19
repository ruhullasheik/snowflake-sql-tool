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
from sqltool.sqltext import minify, substitute

ROOT = Path(__file__).resolve().parent
VARIABLES_FILE = ROOT.parent / "variables.json"
ENCODING = "o200k_base"

log = logging.getLogger("uvicorn.error")
app = FastAPI(title="Snowflake SQL tool")


class TransformRequest(BaseModel):
    sql: str
    variables: dict[str, Any] = {}
    substitute: bool = False
    minify: bool = False


class TransformResponse(BaseModel):
    sql: str
    missing: list[str]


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
    sql, missing = request.sql, []
    if request.substitute:
        sql, missing = substitute(sql, request.variables)
    if request.minify:
        sql = minify(sql)
    return TransformResponse(sql=sql, missing=missing)


@app.post("/api/tokens")
def tokens(request: TokensRequest) -> TokensResponse:
    try:
        encoder = _encoder()
    except Exception as error:  # offline on first run, proxy, etc.
        log.warning("Tokenizer unavailable: %s", error)
        return TokensResponse(encoding=ENCODING, counts=None)
    counts = [len(encoder.encode(text, disallowed_special=())) for text in request.texts]
    return TokensResponse(encoding=ENCODING, counts=counts)


@app.get("/api/variables")
def configured_variables() -> dict[str, Any]:
    """Variables from the optional variables.json in the project folder."""
    if not VARIABLES_FILE.exists():
        return {}
    try:
        data = json.loads(VARIABLES_FILE.read_text(encoding="utf-8"))
    except ValueError as error:
        raise HTTPException(500, f"variables.json is not valid JSON: {error}") from error
    if not isinstance(data, dict):
        raise HTTPException(500, "variables.json must contain a JSON object")
    return data


app.mount("/", StaticFiles(directory=ROOT / "static", html=True))

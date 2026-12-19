"""Checks Snowflake syntax with SQLGlot, inside the browser. See syntax-worker.js."""

import json
import logging

import sqlglot
from sqlglot import exp
from sqlglot.errors import ErrorLevel, ParseError, SqlglotError

# sqlglot logs a warning for statements it cannot parse; they are reported below.
logging.getLogger("sqlglot").setLevel(logging.ERROR)


def _describe(error: dict) -> str:
    description, near = error["description"], error["highlight"]
    if description.startswith("Required keyword"):
        return f"Incomplete expression near '{near}'"
    if description.startswith("Invalid expression"):
        return f"Unexpected '{near}'"
    return f"{description.split(' but got <Token')[0]} near '{near}'"


def _check(sql: str) -> dict:
    try:
        statements = sqlglot.parse(sql, read="snowflake", error_level=ErrorLevel.RAISE)
    except ParseError as error:
        # Later errors are usually knock-on effects of the first one.
        found = error.errors[0]
        return {"errors": [{"line": found["line"], "message": _describe(found)}], "unchecked": []}
    except (SqlglotError, RecursionError) as error:
        message = f"Could not read the query: {str(error)[:200]}"
        return {"errors": [{"line": 1, "message": message}], "unchecked": []}

    errors, unchecked = [], []
    for statement in filter(None, statements):
        if isinstance(statement, exp.Command):
            unchecked.append(str(statement.this).upper())
        elif isinstance(statement, (exp.Condition, exp.Alias)) and not isinstance(statement, exp.Query):
            # sqlglot also parses bare expressions, such as "foo bar".
            name = statement.find(exp.Identifier)
            line = name.meta.get("line", 1) if name else 1
            errors.append({"line": line, "message": f"Not a SQL statement: '{statement.sql()[:60]}'"})
    return {"errors": errors, "unchecked": unchecked}


def check(sql: str) -> str:
    """Return {"errors": [{"line", "message"}], "unchecked": [statement type]} as JSON."""
    return json.dumps(_check(sql))

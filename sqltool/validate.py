"""Offline checks on a query, one function per rule.

The syntax check cannot know whether tables or columns exist.
"""

import logging
import re
from collections.abc import Iterable, Iterator

import sqlglot
from sqlglot import exp
from sqlglot.errors import ErrorLevel, ParseError, SqlglotError

from sqltool.sqltext import Token, lex

# sqlglot logs a warning for statements it cannot parse; they are reported below.
logging.getLogger("sqlglot").setLevel(logging.ERROR)

_OPEN = {"(": ")", "[": "]", "{": "}"}
_CLOSE = {close: opened for opened, close in _OPEN.items()}
_CLAUSES = {"FROM", "WHERE", "GROUP", "HAVING", "QUALIFY", "ORDER", "LIMIT", "UNION"}
_SCRIPTING = {"BEGIN", "DECLARE", "LET", "EXECUTE"}


def _fill_variables(sql: str) -> str:
    """Stand in a plain name for variables such as {{ x }}, keeping line breaks."""
    out = []
    for kind, text in lex(sql):
        if kind == "text_var":
            name = re.sub(r"\W+", "_", text).strip("_") or "x"
            text = name + "\n" * text.count("\n")
        elif kind == "block":
            text = " " + "\n" * text.count("\n")
        out.append(text)
    return "".join(out)


def _is_closed(text: str) -> bool:
    if text.startswith("/*"):
        return len(text) >= 4 and text.endswith("*/")
    if text.startswith("$$"):
        return len(text) >= 4 and text.endswith("$$")
    if text.startswith("'"):
        return re.fullmatch(r"'(?:[^'\\]|\\.|'')*'", text, re.DOTALL) is not None
    if text.startswith('"'):
        return re.fullmatch(r'"(?:[^"]|"")*"', text) is not None
    return True


def _indent(line: str) -> int:
    return len(line) - len(line.lstrip())


def _check_tokens(sql: str) -> list[dict]:
    """Find unclosed quotes and brackets, and stray commas."""
    errors = []
    open_brackets: list[tuple[str, int]] = []
    lines = sql.split("\n")
    suspect: int | None = None  # line of the first bracket whose partner is indented less
    line = 1
    previous: Token | None = None
    for token in lex(sql):
        kind, text = token
        if text.startswith("/*") and not _is_closed(text):
            return [{"line": line, "message": "Comment is never closed"}]
        if not _is_closed(text):
            message = "Quote is never closed. The missing quote may be earlier in the query."
            return [{"line": line, "message": message}]
        if kind == "other" and text in _OPEN:
            open_brackets.append((text, line))
        elif kind == "other" and text in _CLOSE:
            if not open_brackets:
                return [*errors, {"line": line, "message": f"'{text}' has no matching '{_CLOSE[text]}'"}]
            opened, opened_line = open_brackets.pop()
            if _OPEN[opened] != text:
                message = f"'{text}' found, but '{opened}' from line {opened_line} is still open"
                return [*errors, {"line": line, "message": message}]
            starts_line = lines[line - 1].lstrip().startswith(text)
            if suspect is None and starts_line and _indent(lines[line - 1]) < _indent(lines[opened_line - 1]):
                suspect = opened_line
        if kind not in ("space", "comment"):
            if previous and previous.text == "," and (text in (",", ")") or text.upper() in _CLAUSES):
                errors.append({"line": line, "message": f"Extra comma before '{text}'"})
            previous = token
        line += text.count("\n")
    if open_brackets and suspect:
        # A missing bracket makes every later one pair up wrongly, so the bracket
        # left over is far from the mistake. The indentation shows where it began.
        return [*errors, {"line": suspect, "message": "A bracket opened here is probably not closed"}]
    for opened, opened_line in open_brackets[-3:]:
        errors.append({"line": opened_line, "message": f"'{opened}' is never closed"})
    return errors


def _describe(error: dict) -> str:
    description, near = error["description"], error["highlight"]
    if description.startswith("Required keyword"):
        return f"Incomplete expression near '{near}'"
    if description.startswith("Invalid expression"):
        return f"Unexpected '{near}'"
    return f"{description.split(' but got <Token')[0]} near '{near}'"


def check_syntax(sql: str) -> dict:
    """Return {"errors": [{"line", "message"}], "unchecked": [statement type]}."""
    text = _fill_variables(sql)
    errors = _check_tokens(text)
    if errors:
        return {"errors": errors, "unchecked": []}

    words = (token.text.upper() for token in lex(text) if token.kind not in ("space", "comment"))
    if (first := next(words, "")) in _SCRIPTING:
        return {"errors": [], "unchecked": [first]}

    try:
        statements = sqlglot.parse(text, read="snowflake", error_level=ErrorLevel.RAISE)
    except ParseError as error:
        # Later errors are usually knock-on effects of the first one.
        found = error.errors[0]
        return {"errors": [{"line": found["line"], "message": _describe(found)}], "unchecked": []}
    except (SqlglotError, RecursionError) as error:
        message = f"Could not read the query: {str(error)[:200]}"
        return {"errors": [{"line": 1, "message": message}], "unchecked": []}

    unchecked = []
    for statement in filter(None, statements):
        if isinstance(statement, exp.Command):
            unchecked.append(str(statement.this).upper())
        elif isinstance(statement, (exp.Condition, exp.Alias)) and not isinstance(statement, exp.Query):
            # sqlglot also parses bare expressions, such as "foo bar".
            name = statement.find(exp.Identifier)
            line = name.meta.get("line", 1) if name else 1
            errors.append({"line": line, "message": f"Not a SQL statement: '{statement.sql()[:60]}'"})
    return {"errors": errors, "unchecked": unchecked}


def check_word(sql: str, word: str) -> list[dict]:
    """The word, or phrase, must appear somewhere in the query, in any letter case."""
    if not word.strip():
        return [{"line": None, "message": "Enter the word to look for"}]
    phrase = r"\s+".join(map(re.escape, word.split()))
    if re.search(rf"(?<!\w){phrase}(?!\w)", sql, re.IGNORECASE):
        return []
    return [{"line": None, "message": f"'{word.strip()}' is not in the query"}]


def _code(sql: str) -> Iterator[tuple[Token, int]]:
    """Every token with its line, leaving out spaces and comments."""
    line = 1
    for token in lex(sql):
        if token.kind not in ("space", "comment"):
            yield token, line
        line += token.text.count("\n")


def check_order_by(sql: str) -> list[dict]:
    """The last statement must finish with its own ORDER BY, optionally with a LIMIT.

    An ORDER BY in brackets belongs to a subquery or function, so it does not count.
    Reading backwards means a bracket left open earlier in the query has no effect.
    """
    tokens = list(_code(sql))
    last_line = tokens[-1][1] if tokens else 1
    while tokens and tokens[-1][0].text == ";":
        tokens.pop()

    depth = 0
    following = ""
    for token, _ in reversed(tokens):
        word = token.text.upper()
        if token.kind == "other" and word in _CLOSE:
            depth += 1
        elif token.kind == "other" and word in _OPEN:
            depth -= 1
        elif depth == 0 and word == "ORDER" and following == "BY":
            return []
        elif depth == 0 and word in (";", "SELECT"):
            break
        if depth < 0:
            break
        following = word
    return [{"line": last_line, "message": "The query does not end with ORDER BY"}]


def check_no_semicolon(sql: str) -> list[dict]:
    last, line = None, 1
    for last, line in _code(sql):
        pass
    if last and last.text == ";":
        return [{"line": line, "message": "The query ends with a semicolon"}]
    return []


def validate(sql: str, rules: Iterable[str], word: str = "") -> dict[str, dict]:
    """Check the given rules and return {rule: {"errors": [...], "unchecked": [...]}}."""
    checks = {
        "syntax": lambda: check_syntax(sql),
        "word": lambda: {"errors": check_word(sql, word), "unchecked": []},
        "order_by": lambda: {"errors": check_order_by(sql), "unchecked": []},
        "no_semicolon": lambda: {"errors": check_no_semicolon(sql), "unchecked": []},
    }
    return {rule: checks[rule]() for rule in rules}

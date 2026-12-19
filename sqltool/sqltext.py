"""Snowflake SQL text operations: variable substitution and minifying.

Works on a light lexer rather than a full parser, so everything that is not
whitespace, a comment or a variable is passed through exactly as written.
"""

import re
from collections.abc import Iterator
from typing import Any

_NAME = r"[A-Za-z_]\w*"

# Order matters: the first alternative that matches wins.
_LEXER = re.compile(
    rf"""
      (?P<comment>--[^\n]* | (?<![:/])//[^\n]* | /\*.*?(?:\*/|\Z) | \{{\#.*?\#\}})
    | (?P<string>\$\$.*?(?:\$\$|\Z)
        | '(?:[^'\\]|\\.|'')*(?:'|\Z)
        | "(?:[^"]|"")*(?:"|\Z))
    | (?P<block>\{{%.*?%\}})
    | (?P<text_var>\{{\{{.*?\}}\}} | <%.*?%> | \$\{{\s*{_NAME}\s*\}} | (?<!&)&\{{\s*{_NAME}\s*\}} | (?<!&)&{_NAME})
    | (?P<value_var>\${_NAME} | (?<![\w)\]"'}}:]):{_NAME})
    | (?P<space>\s+)
    | (?P<word>[\w$]+)
    | (?P<other>.)
    """,
    re.VERBOSE | re.DOTALL,
)

# Variables that are replaced even inside quoted strings.
_IN_STRING = re.compile(
    rf"\{{\{{.*?\}}\}}|<%.*?%>|\$\{{\s*{_NAME}\s*\}}|(?<!&)&\{{\s*{_NAME}\s*\}}|(?<!&)&{_NAME}",
    re.DOTALL,
)

_DBT_CALL = re.compile(r"""(?:var|env_var)\(\s*(['"])(.+?)\1\s*\)""")

_MISSING = object()


def _lex(sql: str) -> Iterator[tuple[str, str]]:
    for match in _LEXER.finditer(sql):
        yield match.lastgroup, match.group()


def _variable_name(token: str) -> str:
    if token.startswith(("{{", "<%")):
        name = token[2:-2].strip("- \t\r\n")
        call = _DBT_CALL.fullmatch(name)
        return call.group(2) if call else name
    return token.lstrip("&$:").strip("{} \t\r\n")


def _get(mapping: Any, key: str) -> Any:
    """Look a key up exactly, then ignoring case, as Snowflake does."""
    if not isinstance(mapping, dict):
        return _MISSING
    if key in mapping:
        return mapping[key]
    for candidate, value in mapping.items():
        if candidate.lower() == key.lower():
            return value
    return _MISSING


def _lookup(variables: dict[str, Any], name: str) -> Any:
    value = _get(variables, name)
    if value is _MISSING and "." in name:
        value = variables
        for part in name.split("."):
            value = _get(value, part)
    # An object has no single SQL rendering; only its members can be used.
    return _MISSING if isinstance(value, dict) else value


def _literal(value: Any) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, list):
        return ", ".join(_literal(item) for item in value)
    if isinstance(value, (int, float)):
        return str(value)
    escaped = str(value).replace("\\", "\\\\").replace("'", "''")
    return f"'{escaped}'"


def _plain(value: Any) -> str:
    if isinstance(value, list):
        return ",".join(_plain(item) for item in value)
    return value if isinstance(value, str) else _literal(value)


def substitute(sql: str, variables: dict[str, Any]) -> tuple[str, list[str]]:
    """Replace variables and return the SQL plus the variables left undefined.

    Template variables ({{x}}, <%x%>, ${x}, &x, &{x}) are pasted in as raw text.
    Value variables ($x, :x) become SQL literals, so strings gain quotes.
    """
    missing: dict[str, None] = {}

    def in_string(match: re.Match[str]) -> str:
        token = match.group()
        value = _lookup(variables, _variable_name(token))
        if value is _MISSING:
            # "&" and "${" are often ordinary characters in a string.
            if token.startswith(("{{", "<%")):
                missing[token] = None
            return token
        return _plain(value)

    out = []
    for kind, token in _lex(sql):
        if kind == "string":
            token = _IN_STRING.sub(in_string, token)
        elif kind in ("text_var", "value_var"):
            value = _lookup(variables, _variable_name(token))
            if value is _MISSING:
                missing[token] = None
            elif kind == "text_var" and isinstance(value, str):
                token = value
            else:
                token = _literal(value)
        out.append(token)
    return "".join(out), list(missing)


_ALWAYS_TIGHT = set(",();")
_OPERATORS = set("=<>+|!")


def _needs_space(run: str, right: str) -> bool:
    """Whether a space is needed between `run` (text since the last space) and `right`.

    Characters such as / - * : @ are left spaced, because closing them up can
    create a comment, a cast, or a longer stage path.
    """
    if run.startswith("@"):
        return right[0] not in ",);"
    before, after = run[-1], right[0]
    if before in _ALWAYS_TIGHT or after in _ALWAYS_TIGHT:
        return False

    def is_operand(char: str) -> bool:
        return char.isalnum() or char in "_'\"$"

    is_bind = after == ":" and len(right) > 1
    if before in _OPERATORS and (is_operand(after) or is_bind):
        return False
    if after in _OPERATORS and is_operand(before):
        return False
    return True


def minify(sql: str) -> str:
    """Drop comments and unneeded whitespace. Strings are never altered."""
    out: list[str] = []
    run = ""  # text since the last emitted space or bracket
    gap = False
    for kind, token in _lex(sql):
        if kind in ("space", "comment"):
            gap = True
            continue
        if gap and run:
            if _needs_space(run, token):
                out.append(" ")
                run = ""
            elif run.startswith("@"):
                run = ""
        gap = False
        out.append(token)
        run = token if run and run[-1] in _ALWAYS_TIGHT else run + token
    return "".join(out)

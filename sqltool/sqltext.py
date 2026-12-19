"""Snowflake SQL text operations: variable substitution and minifying.

Works on a light lexer rather than a full parser, so everything that is not
whitespace, a comment or a variable is passed through exactly as written.
"""

import re
from collections.abc import Iterator
from typing import Any, NamedTuple

_NAME = r"[A-Za-z_]\w*"

# Order matters: the first alternative that matches wins.
_LEXER = re.compile(
    rf"""
      (?P<comment>--[^\n]* | (?<![:/])//[^\n]* | /\*.*?(?:\*/|\Z) | \{{\#.*?\#\}})
    | (?P<string>\$\$.*?(?:\$\$|\Z)
        | '(?:[^'\\]|\\.|'')*(?:'|\Z)
        | "(?:[^"]|"")*(?:"|\Z))
    | (?P<block>\{{%.*?%\}})
    | (?P<text_var>\{{\{{.*?\}}\}} | <%.*?%> | \$\{{\s*{_NAME}\s*\}} | (?<!&)&\{{\s*{_NAME}\s*\}} | (?<!&)&{_NAME} | \{{\s*{_NAME}\s*\}})
    | (?P<value_var>\${_NAME} | (?<![\w)\]"'}}:]):{_NAME})
    | (?P<space>\s+)
    | (?P<word>[\w$]+)
    | (?P<other>.)
    """,
    re.VERBOSE | re.DOTALL,
)

# Variables that are replaced even inside quoted strings.
_IN_STRING = re.compile(
    rf"\{{\{{.*?\}}\}}|<%.*?%>|\$\{{\s*{_NAME}\s*\}}|(?<!&)&\{{\s*{_NAME}\s*\}}|(?<!&)&{_NAME}|\{{\s*{_NAME}\s*\}}",
    re.DOTALL,
)

_DBT_CALL = re.compile(r"""(?:var|env_var)\(\s*(['"])(.+?)\1\s*\)""")

_MISSING = object()

_DATE_VALUE = re.compile(r"\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?)?")
_DATE_NAME = re.compile(r"(?:^|_)(?:date|dt|timestamp|ts)(?:_|$)|(?<!up)date$", re.IGNORECASE)
SAMPLE_DATE = "1990-01-01"


class Token(NamedTuple):
    kind: str
    text: str


class Substitution(NamedTuple):
    sql: str
    missing: list[str]  # variables left in place
    sampled: list[str]  # {date} variables filled with SAMPLE_DATE


def lex(sql: str) -> Iterator[Token]:
    for match in _LEXER.finditer(sql):
        yield Token(match.lastgroup, match.group())


def variable_name(token: str) -> str:
    if token.startswith(("{{", "<%")):
        name = token[2:-2].strip("- \t\r\n")
        call = _DBT_CALL.fullmatch(name)
        return call.group(2) if call else name
    return token.lstrip("&$:").strip("{} \t\r\n")


def _is_single_brace(token: str) -> bool:
    return token[0] == "{" and token[1] != "{"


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


def substitute(sql: str, variables: dict[str, Any]) -> Substitution:
    """Replace variables with their values.

    Template variables ({{x}}, <%x%>, ${x}, &x, &{x}) are pasted in as raw text.
    Value variables ($x, :x) become SQL literals, so strings gain quotes.
    {x} is raw text too, except that dates gain quotes unless already inside some,
    and a date variable without a value gets SAMPLE_DATE.
    """
    missing: dict[str, None] = {}
    sampled: dict[str, None] = {}

    def find(token: str) -> Any:
        name = variable_name(token)
        value = _lookup(variables, name)
        if value is _MISSING and _is_single_brace(token) and _DATE_NAME.search(name):
            sampled[token] = None
            return SAMPLE_DATE
        return value

    def in_string(match: re.Match[str]) -> str:
        token = match.group()
        value = find(token)
        if value is _MISSING:
            # "&" and "${" are often ordinary characters in a string.
            if token.startswith(("{", "<%")):
                missing[token] = None
            return token
        if _is_single_brace(token) and isinstance(value, str) and re.fullmatch(r"'.*'", value):
            value = value[1:-1]
        return _plain(value)

    out = []
    for kind, token in lex(sql):
        if kind == "string":
            token = _IN_STRING.sub(in_string, token)
        elif kind in ("text_var", "value_var"):
            value = find(token)
            if value is _MISSING:
                missing[token] = None
            elif kind == "text_var" and isinstance(value, str):
                is_bare_date = _is_single_brace(token) and _DATE_VALUE.fullmatch(value)
                token = _literal(value) if is_bare_date else value
            else:
                token = _literal(value)
        out.append(token)
    return Substitution("".join(out), list(missing), list(sampled))


def _is_name(token: Token) -> bool:
    if token.kind == "string":
        return token.text.startswith('"')
    return token.kind == "word" and not token.text[0].isdigit()


def _name_key(part: str) -> str:
    return part.strip().strip('"').upper()


def replace_names(sql: str, names: dict[str, str]) -> tuple[str, int]:
    """Replace database and schema names, such as {"DB.SCHEMA": "{db}.{schema}"}.

    Returns the SQL and the number of replacements. Strings, comments and JSON
    paths are left alone. A one-part name must have something after it, so
    "SALES" changes SALES.ORDERS but not a column called sales.
    """
    targets = {tuple(map(_name_key, name.split("."))): new for name, new in names.items()}
    longest = max(map(len, targets), default=0)
    tokens = list(lex(sql))
    out: list[str] = []
    count = i = 0
    while i < len(tokens):
        if not _is_name(tokens[i]):
            out.append(tokens[i].text)
            i += 1
            continue

        start, end = i, i + 1
        while end + 1 < len(tokens) and tokens[end].text == "." and _is_name(tokens[end + 1]):
            end += 2
        i = end
        parts = [token.text for token in tokens[start:end:2]]
        if start and tokens[start - 1].text == ":":  # JSON path, such as src:a.b
            out.append(".".join(parts))
            continue

        keys = [_name_key(part) for part in parts]
        more_follows = end < len(tokens) and tokens[end].text == "."  # such as DB.{table}
        replaced, k = [], 0
        while k < len(parts):
            for size in range(min(longest, len(parts) - k), 0, -1):
                new = targets.get(tuple(keys[k : k + size]))
                if new is not None and (size > 1 or k + 1 < len(parts) or more_follows):
                    replaced.append(new)
                    count += 1
                    k += size
                    break
            else:
                replaced.append(parts[k])
                k += 1
        out.append(".".join(replaced))
    return "".join(out), count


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
    for kind, token in lex(sql):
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

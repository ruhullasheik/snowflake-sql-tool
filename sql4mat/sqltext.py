"""Snowflake SQL text operations: replacing text and minifying.

Minifying works on a light lexer rather than a full parser, so everything that
is not whitespace or a comment is passed through exactly as written.
"""

import re
from collections.abc import Iterator
from typing import NamedTuple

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


class Token(NamedTuple):
    kind: str
    text: str


def lex(sql: str) -> Iterator[Token]:
    for match in _LEXER.finditer(sql):
        yield Token(match.lastgroup, match.group())


def replace_text(sql: str, replacements: dict[str, str]) -> tuple[str, int]:
    """Replace every key with its value, exactly as written, anywhere in the SQL.

    Longer keys win over shorter ones, and replaced text is not searched again.
    Returns the SQL and the number of replacements.
    """
    keys = sorted(filter(None, replacements), key=len, reverse=True)
    if not keys:
        return sql, 0
    pattern = "|".join(map(re.escape, keys))
    return re.subn(pattern, lambda match: replacements[match.group()], sql)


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

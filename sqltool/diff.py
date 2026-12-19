"""Side-by-side line diff with changed words marked inside changed lines."""

import re
from difflib import SequenceMatcher
from itertools import groupby

Segment = tuple[str, bool]  # text, whether it changed
Line = list[Segment]

# Above this, comparing word by word (as with minified queries) is too slow.
_MAX_WORD_PAIRS = 4_000_000

_WORDS = re.compile(r"\w+|\s+|.", re.DOTALL)


def _mark(words: list[str], changed: list[bool]) -> Line:
    pairs = groupby(zip(words, changed), key=lambda pair: pair[1])
    return [("".join(word for word, _ in group), flag) for flag, group in pairs]


def _diff_words(left: str, right: str) -> tuple[Line, Line]:
    a, b = _WORDS.findall(left), _WORDS.findall(right)
    if len(a) * len(b) > _MAX_WORD_PAIRS:
        return [(left, True)], [(right, True)]
    a_changed, b_changed = [True] * len(a), [True] * len(b)
    for i, j, size in SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks():
        a_changed[i : i + size] = [False] * size
        b_changed[j : j + size] = [False] * size
    return _mark(a, a_changed), _mark(b, b_changed)


def diff(left: str, right: str) -> list[dict]:
    """Split two texts into hunks: {"equal": bool, "left": [Line], "right": [Line]}."""
    a = left.split("\n") if left else []
    b = right.split("\n") if right else []
    hunks = []
    for tag, i1, i2, j1, j2 in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        left_lines = [[(line, False)] for line in a[i1:i2]]
        right_lines = [[(line, False)] for line in b[j1:j2]]
        if tag == "replace":
            for k in range(min(i2 - i1, j2 - j1)):
                left_lines[k], right_lines[k] = _diff_words(a[i1 + k], b[j1 + k])
        hunks.append({"equal": tag == "equal", "left": left_lines, "right": right_lines})
    return hunks

import pytest

from sqltool.diff import diff


def text(hunks, side):
    return "\n".join("".join(part for part, _ in line) for hunk in hunks for line in hunk[side])


@pytest.mark.parametrize(
    ("left", "right"),
    [("a\nb\nc", "a\nx\nc"), ("a", ""), ("", ""), ("a\n\nb\n", "\nb"), ("a b", "a  c\nd")],
)
def test_both_texts_can_be_rebuilt(left, right):
    hunks = diff(left, right)
    assert (text(hunks, "left"), text(hunks, "right")) == (left, right)
    assert all(hunk["equal"] for hunk in hunks) == (left == right)


def test_marks_only_changed_words():
    hunks = diff("select a\nwhere x = 1", "select a\nwhere x = 2")
    assert [hunk["equal"] for hunk in hunks] == [True, False]
    assert hunks[1]["left"] == [[("where x = ", False), ("1", True)]]
    assert hunks[1]["right"] == [[("where x = ", False), ("2", True)]]

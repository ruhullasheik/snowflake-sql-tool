import pytest

from sql4mat.sqltext import minify, replace_text


@pytest.mark.parametrize(
    ("sql", "names", "expected", "count"),
    [
        ("from DB.SC.T, DB.SC.U", {"DB.SC": "PROD.S"}, "from PROD.S.T, PROD.S.U", 2),
        ("d > '{start_date}' -- {start_date}", {"{start_date}": "1990-01-01"}, "d > '1990-01-01' -- 1990-01-01", 2),
        ("{{ a }} <% b %> ${c} &d :e $f", {"{{ a }}": "1", "<% b %>": "2", "${c}": "3", "&d": "4", ":e": "5", "$f": "6"}, "1 2 3 4 5 6", 6),
        ("DB.SC.T DB.X.T", {"DB": "A", "DB.SC": "B"}, "B.T A.X.T", 2),
        ("a b", {"a": "b", "b": "a"}, "b a", 2),
        ("x", {"x": r"\1 \\ $&"}, r"\1 \\ $&", 1),
        ("db.sc", {"DB.SC": "X"}, "db.sc", 0),
        ("a", {"": "X"}, "a", 0),
        ("a", {}, "a", 0),
    ],
)
def test_replace_text(sql, names, expected, count):
    assert replace_text(sql, names) == (expected, count)


@pytest.mark.parametrize(
    ("sql", "expected"),
    [
        ("select a , b\nfrom t -- note\nwhere x = 1 ;", "select a,b from t where x=1;"),
        ("select/* c */a // end", "select a"),
        ("select 'a  -- b', \"x  y\", $$ it's  -- $$", "select 'a  -- b',\"x  y\",$$ it's  -- $$"),
        (r"select 'it\'s  ok' ,  1", r"select 'it\'s  ok',1"),
        ("select 1 - -1", "select 1 - -1"),
        ("where a >= 1 and b = :c", "where a>=1 and b=:c"),
        ("{'a': :b}", "{'a': :b}"),
        ("copy into @s/path/ from t", "copy into @s/path/ from t"),
        ("from @s/path (file_format => f)", "from @s/path (file_format=>f)"),
        ("put file:///tmp/a.csv @s", "put file:///tmp/a.csv @s"),
        ("select * from t", "select * from t"),
        ("", ""),
    ],
)
def test_minify(sql, expected):
    assert minify(sql) == expected
    assert minify(expected) == expected

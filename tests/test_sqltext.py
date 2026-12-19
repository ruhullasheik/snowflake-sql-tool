import pytest

from sqltool.sqltext import minify, substitute


@pytest.mark.parametrize(
    ("sql", "variables", "expected"),
    [
        ("from {{ db }}.t", {"db": "PROD"}, "from PROD.t"),
        ("from &db.t, &{db}_x, ${db}, <% db %>", {"db": "PROD"}, "from PROD.t, PROD_x, PROD, PROD"),
        ("where d = :dt and n = $n", {"dt": "2024-01-01", "n": 5}, "where d = '2024-01-01' and n = 5"),
        ("where n = $N", {"n": "O'Neil"}, "where n = 'O''Neil'"),
        ("in ({{ ids }}) or in (:ids)", {"ids": ["a", "b"]}, "in ('a', 'b') or in ('a', 'b')"),
        ("{{ env.db }} {{ var('x') }}", {"env": {"db": "D"}, "x": "X"}, "D X"),
        ("select :a, :b", {"a": None, "b": True}, "select NULL, TRUE"),
        ("x = '{{ d }}' and y = ':d $d'", {"d": "1"}, "x = '1' and y = ':d $d'"),
    ],
)
def test_substitute(sql, variables, expected):
    assert substitute(sql, variables) == (expected, [])


def test_substitute_leaves_json_paths_casts_columns_and_comments_alone():
    sql = "select src:b.c::b, $1, a[0]:b, {'k':b} -- :b {{ b }}"
    assert substitute(sql, {"b": "NO"}) == (sql, [])


def test_substitute_reports_missing_once():
    sql = "select {{ a }}, {{ a }}, :b, 'R&D {{ c }}'"
    assert substitute(sql, {}) == (sql, ["{{ a }}", ":b", "{{ c }}"])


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

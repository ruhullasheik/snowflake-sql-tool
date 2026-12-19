import pytest

from sqltool.sqltext import minify, replace_names, substitute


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
    assert substitute(sql, variables) == (expected, [], [])


def test_substitute_leaves_json_paths_casts_columns_and_comments_alone():
    sql = "select src:b.c::b, $1, a[0]:b, {'k':b} -- :b {{ b }}"
    assert substitute(sql, {"b": "NO"}) == (sql, [], [])


def test_substitute_reports_missing_once():
    sql = "select {{ a }}, {{ a }}, :b, 'R&D {{ c }}'"
    assert substitute(sql, {}) == (sql, ["{{ a }}", ":b", "{{ c }}"], [])


@pytest.mark.parametrize(
    ("sql", "expected"),
    [
        ("where d > {filter_date}", "where d > '2020-05-01'"),
        ("where d > '{filter_date}'", "where d > '2020-05-01'"),
        ("to_timestamp('{ filter_date } 00:00:00')", "to_timestamp('2020-05-01 00:00:00')"),
        ("from {db}.{schema}.t", "from PROD.S.t"),
        ("d > {quoted} or d > '{quoted}'", "d > '2020-05-01' or d > '2020-05-01'"),
    ],
)
def test_single_brace_variables(sql, expected):
    variables = {"filter_date": "2020-05-01", "db": "PROD", "schema": "S", "quoted": "'2020-05-01'"}
    assert substitute(sql, variables) == (expected, [], [])


def test_date_variables_without_a_value_get_a_sample():
    sql = "d > {filter_date} and e > '{start_dt}' and f = {last_update} and {'a': 1}"
    expected = "d > '1990-01-01' and e > '1990-01-01' and f = {last_update} and {'a': 1}"
    assert substitute(sql, {}) == (expected, ["{last_update}"], ["{filter_date}", "{start_dt}"])


@pytest.mark.parametrize(
    ("sql", "names", "expected", "count"),
    [
        ("from DB.SC.T t", {"DB.SC": "{db}.{schema}"}, "from {db}.{schema}.T t", 1),
        ('from db.sc.t, "DB"."SC".u', {"DB.SC": "{x}"}, "from {x}.t, {x}.u", 2),
        ("from DB.SC.T", {"DB": "{db}", "SC": "{schema}"}, "from {db}.{schema}.T", 2),
        ("from {db}.SC.T", {"SC": "{schema}"}, "from {db}.{schema}.T", 1),
        ("from DB.SC.T, DB.OTHER.T", {"DB": "{db}", "DB.SC": "{x}"}, "from {x}.T, {db}.OTHER.T", 2),
        ("use schema DB.SC", {"DB.SC": "{x}"}, "use schema {x}", 1),
        ("list @DB.SC.stage", {"DB.SC": "{x}"}, "list @{x}.stage", 1),
        ("select SC, 'DB.SC.T', j:DB.SC.T -- DB.SC.T", {"DB.SC": "{x}", "SC": "{y}"}, None, 0),
        ("from MYDB.SC.T, DB.SCHEMA2.T", {"DB.SC": "{x}"}, None, 0),
    ],
)
def test_replace_names(sql, names, expected, count):
    assert replace_names(sql, names) == (expected or sql, count)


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

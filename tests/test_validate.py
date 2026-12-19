import pytest

from sqltool.validate import check_no_semicolon, check_order_by, check_syntax, check_word, validate


@pytest.mark.parametrize(
    ("sql", "line", "message"),
    [
        ("select a\nfrom t\nwhere", 3, "Incomplete"),
        ("select (a\nfrom t", 1, "'(' is never closed"),
        ("select f(\n    g(\n        h(a,\n        b\n    )\n)\nfrom t", 3, "probably not closed"),
        ("select a)\nfrom t", 1, "no matching"),
        ("select f(a]\nfrom t", 1, "still open"),
        ("select a,\n,b from t", 2, "Extra comma"),
        ("select a,\nfrom t", 2, "Extra comma"),
        ("select a\nfrom t where b = 'x", 2, "Quote is never closed"),
        ("select a /* x", 1, "Comment is never closed"),
        ("selec a\nfrom t", 2, "Unexpected 'from'"),
        ("select case when a then 1\nfrom t", 1, "Expected END"),
        ("select 1;\nfoo bar", 2, "Not a SQL statement"),
    ],
)
def test_errors(sql, line, message):
    errors = check_syntax(sql)["errors"]
    assert errors[0]["line"] == line
    assert message in errors[0]["message"]


@pytest.mark.parametrize(
    "sql",
    [
        "with p as (select {start_date} as d) select * from {db}.{schema}.t cross join p where t.x > p.d;",
        "select listagg(coalesce(a, ''), '|~|') within group (order by b) from t",
        r"select regexp_replace(a, '[[:punct:]]|\\.|([[:alpha:]]*$)', '', 1, 1, 'i') from t",
        "{% if x %}\nselect {{ ref('a') }}, :b, $c from &d.t\n{% endif %}",
        "copy into @s/x from t file_format = (type = csv)",
        "select {'a': b}, j:a.b::string from t qualify row_number() over (order by 1) = 1",
        "",
    ],
)
def test_valid(sql):
    assert check_syntax(sql) == {"errors": [], "unchecked": []}


def test_reports_what_it_cannot_check():
    assert check_syntax("begin let x := 1; return x; end") == {"errors": [], "unchecked": ["BEGIN"]}


@pytest.mark.parametrize(
    ("sql", "word", "passes"),
    [
        ("select a from t qualify x", "QUALIFY", True),
        ("select a from t group\n  by a", "group by", True),
        ("select * from a.b.ORDERS", "orders", True),
        ("select a -- team: sales", "team: sales", True),
        ("select reorders from t", "orders", False),
        ("select a from t", "limit", False),
        ("select a from t", " ", False),
        ("select a+b", "a.b", False),
    ],
)
def test_word(sql, word, passes):
    assert (check_word(sql, word) == []) is passes


@pytest.mark.parametrize(
    ("sql", "line"),
    [
        ("select a from t order by a", None),
        ("select a from t ORDER\nBY a desc limit 10; -- done", None),
        ("with x as (select 1) select * from x order by (a), f(b)", None),
        ("select 1; select 2 order by 1", None),
        ("select f(a from t order by a", None),
        ("with x as (select f(a from t) select * from x order by a;", None),
        ("", 1),
        ("select a\nfrom t", 2),
        ("select a, row_number() over (order by a)\nfrom t", 2),
        ("select * from (select a from t order by a)", 1),
        ("select a from t order by a;\nselect b from t", 2),
        ("select a from t order by a;\nshow tables", 2),
        ("select a from t -- order by a", 1),
        ("select a from t where b = 'order by'", 1),
    ],
)
def test_order_by(sql, line):
    assert [error["line"] for error in check_order_by(sql)] == ([line] if line else [])


@pytest.mark.parametrize(
    ("sql", "line"),
    [("select 1", None), ("select 1; select 2", None), ("select ';'", None), ("select 1 -- ;", None), ("", None),
     ("select 1;", 1), ("select 1\n; -- done\n", 2)],
)
def test_no_semicolon(sql, line):
    assert [error["line"] for error in check_no_semicolon(sql)] == ([line] if line else [])


def test_only_the_given_rules_are_checked():
    assert validate("select 1;", []) == {}
    results = validate("select 1;", ["syntax", "no_semicolon"])
    assert {rule: len(result["errors"]) for rule, result in results.items()} == {"syntax": 0, "no_semicolon": 1}

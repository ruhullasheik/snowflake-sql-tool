import pytest

from sqltool.validate import validate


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
    errors = validate(sql, {})["errors"]
    assert errors[0]["line"] == line
    assert message in errors[0]["message"]


@pytest.mark.parametrize(
    "sql",
    [
        "with p as (select {filter_date} as d) select * from {db}.{schema}.t cross join p where t.x > p.d;",
        "select listagg(coalesce(a, ''), '|~|') within group (order by b) from t",
        r"select regexp_replace(a, '[[:punct:]]|\\.|([[:alpha:]]*$)', '', 1, 1, 'i') from t",
        "{% if x %}\nselect {{ ref('a') }}, :b, $c from &d.t\n{% endif %}",
        "copy into @s/x from t file_format = (type = csv)",
        "select {'a': b}, j:a.b::string from t qualify row_number() over (order by 1) = 1",
        "",
    ],
)
def test_valid(sql):
    assert validate(sql, {}) == {"errors": [], "unchecked": []}


def test_reports_what_it_cannot_check():
    assert validate("begin let x := 1; return x; end", {}) == {"errors": [], "unchecked": ["BEGIN"]}

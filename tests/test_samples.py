import re

import pytest

from sqltool.app import samples
from sqltool.sqltext import minify, replace_text
from sqltool.validate import check_syntax

SAMPLES = samples()


def test_samples_are_listed_shortest_first():
    assert [sample.name for sample in SAMPLES] == ["simple", "medium", "huge"]


@pytest.mark.parametrize("sample", SAMPLES, ids=lambda sample: sample.name)
def test_sample_is_valid_and_fully_replaced(sample):
    replaced, _ = replace_text(sample.sql, sample.names)
    assert all(key in sample.sql for key in sample.names)
    # "{2,}" and a closing "$" are fine: they are in regular expressions.
    assert not re.search(r"\{[{a-z]|[&$]\w|<%|STATIC_DB|REFERENCE_DB", replaced)
    for sql in (sample.sql, replaced, minify(replaced)):
        assert check_syntax(sql) == {"errors": [], "unchecked": []}


def test_samples_cover_every_placeholder_style():
    text = "".join(sample.sql for sample in SAMPLES)
    for placeholder in ["{{ ", "<% ", "${", "&from_day", "&{", "{team_name}", "$min_revenue", ":region"]:
        assert placeholder in text

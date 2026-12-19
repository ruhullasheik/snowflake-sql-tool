import pytest

from sqltool.app import samples
from sqltool.sqltext import minify, replace_names, substitute
from sqltool.validate import validate

SAMPLES = samples()


def test_samples_are_listed_shortest_first():
    assert [sample.name for sample in SAMPLES] == ["simple", "medium", "huge"]


@pytest.mark.parametrize("sample", SAMPLES, ids=lambda sample: sample.name)
def test_sample_is_valid_and_every_variable_has_a_value(sample):
    named, _ = replace_names(sample.sql, sample.names)
    result = substitute(named, sample.variables)
    assert (result.missing, result.sampled) == ([], [])
    assert "STATIC_DB" not in result.sql and "REFERENCE_DB" not in result.sql
    for sql in (sample.sql, result.sql, minify(result.sql)):
        assert validate(sql, sample.variables) == {"errors": [], "unchecked": []}


def test_samples_cover_every_variable_style():
    text = "".join(sample.sql for sample in SAMPLES)
    for variable in ["{{ ", "<% ", "${", "&from_day", "&{", "{team_name}", "$min_revenue", ":region"]:
        assert variable in text

# Snowflake SQL tool

A plain local web page for Snowflake queries. It formats, minifies, checks
syntax, replaces names and placeholders with your values, and shows token counts
for the query before and after. The Compare page formats two queries, highlights
their differences, and merges changes from either side with the arrows.

## Run

```
uv run main.py
```

Open http://127.0.0.1:8000. Use `--port` to change the port.

## Loading a query

Load opens a local `.sql` file or one of the samples: simple, medium or huge.
The samples are invented and use several placeholder styles. Loading one adds
the replacements it needs, without changing yours.

To add a sample, put `NAME.sql` in `sqltool/samples`, with an optional
`NAME.json` holding its replacements.

## Replacing names

Every key in the Replace names box is replaced with its value:

```json
{
  "STATIC_DB.SCHEMA_DB": "PROD.SALES",
  "{start_date}": "1990-01-01",
  "{{ regions }}": "'EU', 'US'"
}
```

This is a plain text replacement, so any placeholder style works:

- Keys must match exactly, including upper and lower case.
- Matches are replaced everywhere, including inside strings, comments and longer
  words.
- Add SQL quotes to the value if the query needs them and has none.
- When two keys match at the same place, the longer one is used. Replaced text is
  not searched again.

Copy `names.example.json` to `names.json` to fill the box by default (that file
is ignored by Git).

## Syntax check

Queries are parsed offline with [SQLGlot](https://github.com/tobymao/sqlglot), so
the check finds mistakes such as unclosed brackets, stray commas and incomplete
clauses. It does not connect to Snowflake, so it cannot find wrong table, column
or function names, and Snowflake may still reject a query that passes.

## Token counts

Counts use OpenAI's `o200k_base` encoding through `tiktoken`. Other models,
including Claude, will differ. The vocabulary is downloaded on first use;
without a connection the page shows character counts only.

## Privacy

The server listens only on your own machine and queries are not sent anywhere
else. The page remembers the last query and replacements in the browser's
local storage, so avoid putting secrets in them.

## Test

```
uv run pytest
```

Formatting uses [sql-formatter](https://github.com/sql-formatter-org/sql-formatter)
(MIT), bundled in `sqltool/static/vendor`.

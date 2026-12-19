# Snowflake SQL tool

A plain local web page for Snowflake queries. It formats, minifies, checks
syntax, replaces fixed database names with variables, substitutes variables, and shows token counts for the query before and after. The Compare
page formats two queries, highlights their differences, and merges changes from
either side with the arrows.

## Run

```
uv run main.py
```

Open http://127.0.0.1:8000. Use `--port` to change the port.

## Loading a query

Load opens a local `.sql` file or one of the samples: simple, medium or huge.
The samples are invented, and between them use every variable style below.
Loading one adds the variables and names it needs, without changing yours.

To add a sample, put `NAME.sql` in `sqltool/samples`, with an optional
`NAME.json` holding its `variables` and `names`.

## Variables

Type JSON into the Variables box, load a JSON file, or copy
`variables.example.json` to `variables.json` to fill the box by default
(that file is ignored by Git).

| In the query | Replaced with |
| --- | --- |
| `{{ x }}`, `{{ var('x') }}`, `<% x %>`, `${x}`, `&x`, `&{x}` | The text as is, also inside quotes |
| `{x}` | The same, but dates get quotes unless already inside some |
| `$x`, `:x` | A SQL literal, so strings get quotes |

Lists become comma-separated literals, for use in `IN (...)`. Nested objects are
read with dots: `{{ env.db }}`. Other Jinja (`{% if %}`, filters, `ref()`) is not
evaluated. Variables without a value stay in place and are listed under the result.

A `{x}` variable whose name looks like a date, such as `{start_date}`, gets
`1990-01-01` when it has no value. The page says when it does this.

## Replacing names

The Replace names box turns fixed names into variables (or other names):

```json
{"STATIC_DB.SCHEMA_DB": "{db}.{schema}"}
```

`STATIC_DB.SCHEMA_DB.ORDERS` becomes `{db}.{schema}.ORDERS`, and then the
variables are filled in. Untick Substitute variables to keep the `{db}` form.
Letter case is ignored, and strings and comments are left alone. Copy
`names.example.json` to `names.json` to set defaults.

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
else. The page remembers the last query and variables in the browser's local
storage, so avoid putting secrets in them.

## Test

```
uv run pytest
```

Formatting uses [sql-formatter](https://github.com/sql-formatter-org/sql-formatter)
(MIT), bundled in `sqltool/static/vendor`.

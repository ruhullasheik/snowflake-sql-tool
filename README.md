# Snowflake SQL tool

A plain local web page for Snowflake queries. It formats, minifies, substitutes
variables, and shows token counts for the query before and after. The Compare
page formats two queries, highlights their differences, and merges changes from
either side with the arrows.

## Run

```
uv run main.py
```

Open http://127.0.0.1:8000. Use `--port` to change the port.

## Variables

Type JSON into the Variables box, load a JSON file, or copy
`variables.example.json` to `variables.json` to fill the box by default
(that file is ignored by Git).

| In the query | Replaced with |
| --- | --- |
| `{{ x }}`, `{{ var('x') }}`, `<% x %>`, `${x}`, `&x`, `&{x}` | The text as is, also inside quotes |
| `$x`, `:x` | A SQL literal, so strings get quotes |

Lists become comma-separated literals, for use in `IN (...)`. Nested objects are
read with dots: `{{ env.db }}`. Other Jinja (`{% if %}`, filters, `ref()`) is not
evaluated. Variables without a value stay in place and are listed under the result.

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

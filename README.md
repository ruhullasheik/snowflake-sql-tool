# sql4mat

A plain local web page for Snowflake queries. It formats, minifies, checks
syntax, replaces names and placeholders with your values, and shows token counts
for the query before and after.

👋 **Made to help.** sql4mat puts handy SQL tools for developers in one place, free
and without ads.

🔒 **Your queries stay with you.** They are never uploaded or tracked. See
[Privacy](#privacy).

💚 **Contributions are welcome.** Got an idea or a fix? See
[Contributing](#contributing).

## Run

```
uv run main.py
```

Open http://127.0.0.1:8000. Use `--port` to change the port.

## Loading a query

Load opens a local `.sql` file or one of the samples: simple, medium or huge.
The samples are invented and use several placeholder styles. Loading one adds
the replacements it needs, without changing yours.

To add a sample, put `NAME.sql` in `sql4mat/samples`, with an optional
`NAME.json` holding its replacements.

## Replacing names

Every key in the Replace-Names box is replaced with its value:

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

## Validating

Validate checks the query, after names are replaced, against the rules that are
ticked:

| Rule | Passes when |
| --- | --- |
| No syntax errors | The query can be parsed |
| Has the word | The word or phrase is anywhere in the query, in any letter case |
| Ends with ORDER BY | The outer query finishes with `ORDER BY`. A `LIMIT` may follow |
| No semicolon at the end | The last thing in the query, apart from comments, is not `;` |

Click an error to go to its line. The ticked rules are remembered.

Syntax is checked offline with [SQLGlot](https://github.com/tobymao/sqlglot), so
it finds mistakes such as unclosed brackets, stray commas and incomplete clauses.
It does not connect to Snowflake, so it cannot find wrong table, column or
function names, and Snowflake may still reject a query that passes.

## Token counts

Counts use OpenAI's `o200k_base` encoding through `tiktoken`. Other models,
including Claude, will differ. The vocabulary is downloaded on first use;
without a connection the page shows character counts only.

## Privacy

sql4mat runs on your own computer. The page talks only to the small server you
start with `uv run main.py`, which accepts connections from your machine only and
does not store or forward queries. The page's security policy also stops it from
contacting any other site.

The page remembers the last query and replacements in the browser's local
storage, so avoid putting secrets in them.

If you host sql4mat for other people, their queries go to your server, so change
the privacy message behind the envelope icon.

## Contributing

Ideas, fixes and improvements are all welcome, big or small. Open an
[issue](https://github.com/ruhullasheik/sql4mat/issues) to discuss one, or send a
[pull request](https://github.com/ruhullasheik/sql4mat/pulls). Please run the
tests first:

```
uv run pytest
```

Formatting uses [sql-formatter](https://github.com/sql-formatter-org/sql-formatter)
(MIT), bundled in `sql4mat/static/vendor`.

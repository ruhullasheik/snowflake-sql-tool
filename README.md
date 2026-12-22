# sql4mat

A plain web page for Snowflake queries. It formats, minifies, colours, checks syntax,
substitutes your values for names and placeholders, and shows token counts for the
query before and after. All of it happens in your browser.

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

## Help

The **?** at the top right starts a short tour of the page. Use Next and Back, or the
arrow keys. Esc or Skip ends it.

## Options

Options, at the top right, holds the settings in four tabs:

- **General**: Highlight SQL syntax, which colours the SQL.
- **Format**: the letter case of keywords and the indent, which apply in Format mode, and
  Remove semicolon at the end, which is off at first and applies in every mode.
- **Substitutions**: the configuration, as JSON: each key and the value that replaces
  it. Turn it on or off with **Substitute**, above the result.
- **Validation Rules**: which rules Validate checks in the result, and their results.

Changes apply straight away and are remembered. Esc or a click outside closes Options.

## Loading a query

Load opens a local `.sql` file or one of the samples: simple, medium or huge.
The samples are invented and use several placeholder styles. Loading one adds
the replacements it needs, without changing yours.

Paste replaces the query with the text on your clipboard. The browser may ask for
permission first. Clear empties the query and result, and keeps your replacements. Press
Ctrl+Z in the query box to undo either one.

To add a sample, put `NAME.sql` and `NAME.json`, which holds its replacements, in
`web/samples`, then add the name to `SAMPLES` in `web/common.js`.

## Colours

The query and result are coloured: keywords, functions, types, text, numbers, comments
and placeholders, and each line is numbered. For plain text, untick Highlight SQL syntax
in Options, under General. The choice is remembered.

## Finding in the result

Type in Find, above the result, to mark every match, in any letter case. Enter goes to the
next one and Shift+Enter to the previous one. Ctrl+F in the result goes to Find.

## Substitutions

While **Substitute**, above the result, is ticked, every key in Options, under
Substitutions, is replaced with its value. On a first
visit the box holds this example, which Use the example puts back:

```json
{
  "STATIC_DB.SCHEMA_DB": "PROD.SALES",
  "{start_date}": "1990-01-01",
  "{{ regions }}": "'EU', 'US'"
}
```

The JSON is indented for you when it loads, when you paste and when you leave the box.
Text that is not valid JSON is left as it is.

This is a plain text replacement, so any placeholder style works:

- Keys must match exactly, including upper and lower case.
- Matches are replaced everywhere, including inside strings, comments and longer
  words.
- Add SQL quotes to the value if the query needs them and has none.
- When two keys match at the same place, the longer one is used. Replaced text is
  not searched again.

When running it yourself, copy `names.example.json` to `names.json` to fill the
box by default (that file is ignored by Git).

## Validating

Validate, above the result, checks the result against the rules ticked in Options,
under Validation Rules. That is the SQL you will run: names replaced, formatted or
minified, and with the final semicolon removed if that is ticked.

| Rule | Passes when |
| --- | --- |
| No syntax errors | The result can be parsed |
| Has the word | The word or phrase is anywhere in the result, in any letter case |
| Ends with ORDER BY | The outer query finishes with `ORDER BY`. A `LIMIT` may follow |
| No semicolon at the end | The last thing in the result, apart from comments, is not `;` |

A tick or a cross and the count show in the line under the result; click them to see
each rule's result. When a rule fails, Options opens to show why. Click an error to go to its
line in the result. The ticked rules are remembered.

Syntax is checked by [SQLGlot](https://github.com/tobymao/sqlglot), a Python
library that runs inside your browser through [Pyodide](https://pyodide.org). The
first check downloads it (about 6 MB) and can take 10 seconds; later ones are quick.

It finds mistakes such as unclosed brackets, stray commas and incomplete clauses.
It does not connect to Snowflake, so it cannot find wrong table, column or
function names, and Snowflake may still reject a query that passes.

## Token counts

Counts use OpenAI's `o200k_base` encoding. Other models, including Claude, will
differ.

## Privacy

Everything runs in your browser. There is no server that receives queries: the web
host only sends out the files in `web`, the same ones for everyone. The security
policy in `web/_headers` also makes the browser block the page from contacting any
other site.

The page remembers the last query and replacements in the browser's local
storage, so avoid putting secrets in them.

## Publishing

`web` is the whole site, with no build step, and `wrangler.jsonc` tells Cloudflare to
publish it. In the Cloudflare dashboard, create an application from the repository
under Workers & Pages, leave the build command empty and keep the deploy command
`npx wrangler deploy`. Keep Web Analytics off, so that the privacy message stays true.

Every merge into `main` goes live and also creates a GitHub release, numbered one
higher than the last (v1.0.1, v1.0.2). For a bigger step, create a release such as
v1.1.0 by hand, and the next ones continue from it.

## Contributing

Ideas, fixes and improvements are all welcome, big or small. Open an
[issue](https://github.com/ruhullasheik/sql4mat/issues) to discuss one, or send a
[pull request](https://github.com/ruhullasheik/sql4mat/pulls). Please run the
tests first. They need [uv](https://docs.astral.sh/uv/) and
[Node.js](https://nodejs.org) 22 or later. GitHub also runs them on every pull request:

```
npm test
uv run pytest
```

The bundled libraries and their licences are listed in
[web/vendor](web/vendor/README.md).

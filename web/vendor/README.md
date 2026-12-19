# Bundled libraries

Everything here is an unchanged copy of a published release, apart from
`o200k_base.js`, which is several files joined into one.

| File | From | Licence |
| --- | --- | --- |
| `sql-formatter.min.js` | [sql-formatter](https://www.npmjs.com/package/sql-formatter) 15.10.1 | MIT |
| `o200k_base.js` | [gpt-tokenizer](https://www.npmjs.com/package/gpt-tokenizer) 4.1.2 | MIT |
| `sqlglot-30.41.0-py3-none-any.whl` | [SQLGlot](https://pypi.org/project/sqlglot/) 30.41.0 | MIT |
| `pyodide/` | [Pyodide](https://www.npmjs.com/package/pyodide) 314.0.8 | MPL-2.0 |

To rebuild `o200k_base.js` after `npm install gpt-tokenizer esbuild` in an empty folder:

```
echo 'export { countTokens } from "gpt-tokenizer/encoding/o200k_base";' > entry.js
npx esbuild entry.js --bundle --minify --format=esm --charset=utf8 --outfile=o200k_base.js
```

After updating SQLGlot, change its file name in `syntax-worker.js` and `tests/validate.test.js`.

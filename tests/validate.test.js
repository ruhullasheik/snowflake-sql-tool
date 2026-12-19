import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { before, test } from "node:test";

import { minify, replaceText } from "../web/sqltext.js";
import { checkNoSemicolon, checkOrderBy, checkSyntax, checkWord } from "../web/validate.js";
import { countTokens } from "../web/vendor/o200k_base.js";
import { loadPyodide } from "../web/vendor/pyodide/pyodide.mjs";

const PASSED = { errors: [], unchecked: [] };
const web = (path) => new URL(`../web/${path}`, import.meta.url);
let parse;

// As in syntax-worker.js, but reading files instead of fetching them.
before(async () => {
  const python = await loadPyodide();
  python.unpackArchive(new Uint8Array(await readFile(web("vendor/sqlglot-30.41.0-py3-none-any.whl"))), "wheel");
  python.FS.writeFile("syntax.py", await readFile(web("syntax.py"), "utf8"));
  const { check } = python.pyimport("syntax");
  parse = (sql) => JSON.parse(check(sql));
});

const BROKEN = [
  ["select a\nfrom t\nwhere", 3, "Incomplete"],
  ["select (a\nfrom t", 1, "'(' is never closed"],
  ["select f(\n    g(\n        h(a,\n        b\n    )\n)\nfrom t", 3, "probably not closed"],
  ["select a)\nfrom t", 1, "no matching"],
  ["select f(a]\nfrom t", 1, "still open"],
  ["select a,\n,b from t", 2, "Extra comma"],
  ["select a,\nfrom t", 2, "Extra comma"],
  ["select a\nfrom t where b = 'x", 2, "Quote is never closed"],
  ["select a /* x", 1, "Comment is never closed"],
  ["selec a\nfrom t", 2, "Unexpected 'from'"],
  ["select case when a then 1\nfrom t", 1, "Expected END"],
  ["select 1;\nfoo bar", 2, "Not a SQL statement"],
];
for (const [sql, line, message] of BROKEN) {
  test(`syntax error in: ${sql}`, async () => {
    const [error] = (await checkSyntax(sql, parse)).errors;
    assert.equal(error.line, line);
    assert.ok(error.message.includes(message), error.message);
  });
}

const VALID = [
  "with p as (select {start_date} as d) select * from {db}.{schema}.t cross join p where t.x > p.d;",
  "select listagg(coalesce(a, ''), '|~|') within group (order by b) from t",
  String.raw`select regexp_replace(a, '[[:punct:]]|\\.|([[:alpha:]]*$)', '', 1, 1, 'i') from t`,
  "{% if x %}\nselect {{ ref('a') }}, :b, $c from &d.t\n{% endif %}",
  "copy into @s/x from t file_format = (type = csv)",
  "select {'a': b}, j:a.b::string from t qualify row_number() over (order by 1) = 1",
  "",
];
for (const sql of VALID) {
  test(`valid: ${sql}`, async () => assert.deepEqual(await checkSyntax(sql, parse), PASSED));
}

test("simple mistakes are found without loading Python", async () => {
  const fail = () => assert.fail("should not parse");
  assert.equal((await checkSyntax("select (a", fail)).errors.length, 1);
});

test("scripting blocks are reported as not checked", async () => {
  assert.deepEqual(await checkSyntax("begin let x := 1; return x; end", parse), { errors: [], unchecked: ["BEGIN"] });
});

const WORDS = [
  ["select a from t qualify x", "QUALIFY", true],
  ["select a from t group\n  by a", "group by", true],
  ["select * from a.b.ORDERS", "orders", true],
  ["select a -- team: sales", "team: sales", true],
  ["select reorders from t", "orders", false],
  ["select a from t", "limit", false],
  ["select a from t", " ", false],
  ["select a+b", "a.b", false],
];
for (const [sql, word, passes] of WORDS) {
  test(`"${word}" in: ${sql}`, () => assert.equal(checkWord(sql, word).length === 0, passes));
}

const lines = (errors) => errors.map(({ line }) => line);

const ORDER_BY = [
  ["select a from t order by a", []],
  ["select a from t ORDER\nBY a desc limit 10; -- done", []],
  ["with x as (select 1) select * from x order by (a), f(b)", []],
  ["select 1; select 2 order by 1", []],
  ["select f(a from t order by a", []],
  ["with x as (select f(a from t) select * from x order by a;", []],
  ["", [1]],
  ["select a\nfrom t", [2]],
  ["select a, row_number() over (order by a)\nfrom t", [2]],
  ["select * from (select a from t order by a)", [1]],
  ["select a from t order by a;\nselect b from t", [2]],
  ["select a from t order by a;\nshow tables", [2]],
  ["select a from t -- order by a", [1]],
  ["select a from t where b = 'order by'", [1]],
];
for (const [sql, expected] of ORDER_BY) {
  test(`ends with ORDER BY: ${sql}`, () => assert.deepEqual(lines(checkOrderBy(sql)), expected));
}

const SEMICOLON = [
  ["select 1", []],
  ["select 1; select 2", []],
  ["select ';'", []],
  ["select 1 -- ;", []],
  ["", []],
  ["select 1;", [1]],
  ["select 1\n; -- done\n", [2]],
];
for (const [sql, expected] of SEMICOLON) {
  test(`no semicolon at the end: ${sql}`, () => assert.deepEqual(lines(checkNoSemicolon(sql)), expected));
}

const samples = [];
for (const name of ["simple", "medium", "huge"]) {
  const sql = await readFile(web(`samples/${name}.sql`), "utf8");
  const names = JSON.parse(await readFile(web(`samples/${name}.json`), "utf8"));
  samples.push(sql);
  test(`the ${name} sample is valid and fully replaced`, async () => {
    const replaced = replaceText(sql, names).sql;
    for (const key of Object.keys(names)) assert.ok(sql.includes(key), key);
    // "{2,}" and a closing "$" are fine: they are in regular expressions.
    assert.doesNotMatch(replaced, /\{[{a-z]|[&$]\w|<%|STATIC_DB|REFERENCE_DB/);
    for (const text of [sql, replaced, minify(replaced)]) assert.deepEqual(await checkSyntax(text, parse), PASSED);
  });
}

test("the samples use every placeholder style", () => {
  for (const placeholder of ["{{ ", "<% ", "${", "&from_day", "&{", "{team_name}", "$min_revenue", ":region"]) {
    assert.ok(samples.join("").includes(placeholder), placeholder);
  }
});

test("token counts match tiktoken", () => {
  assert.equal(countTokens("select 1"), 3);
  assert.equal(countTokens("select '<|endoftext|>'", { disallowedSpecial: new Set() }), 8);
});

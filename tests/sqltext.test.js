import assert from "node:assert/strict";
import { test } from "node:test";

import { highlightLines, lex, markLines, minify, plainLines, removeFinalSemicolon, replaceText } from "../web/sqltext.js";

const REPLACEMENTS = [
  ["from DB.SC.T, DB.SC.U", { "DB.SC": "PROD.S" }, "from PROD.S.T, PROD.S.U", 2],
  ["d > '{start_date}' -- {start_date}", { "{start_date}": "1990-01-01" }, "d > '1990-01-01' -- 1990-01-01", 2],
  ["{{ a }} <% b %> ${c} &d :e $f", { "{{ a }}": "1", "<% b %>": "2", "${c}": "3", "&d": "4", ":e": "5", $f: "6" }, "1 2 3 4 5 6", 6],
  ["DB.SC.T DB.X.T", { DB: "A", "DB.SC": "B" }, "B.T A.X.T", 2],
  ["a b", { a: "b", b: "a" }, "b a", 2],
  ["x", { x: String.raw`\1 \\ $&` }, String.raw`\1 \\ $&`, 1],
  ["db.sc", { "DB.SC": "X" }, "db.sc", 0],
  ["a", { "": "X" }, "a", 0],
  ["a", {}, "a", 0],
];
for (const [sql, names, expected, count] of REPLACEMENTS) {
  test(`replace in: ${sql}`, () => assert.deepEqual(replaceText(sql, names), { sql: expected, count }));
}

const MINIFIED = [
  ["select a , b\nfrom t -- note\nwhere x = 1 ;", "select a,b from t where x=1;"],
  ["select/* c */a // end", "select a"],
  ["select 'a  -- b', \"x  y\", $$ it's  -- $$", "select 'a  -- b',\"x  y\",$$ it's  -- $$"],
  [String.raw`select 'it\'s  ok' ,  1`, String.raw`select 'it\'s  ok',1`],
  ["select 1 - -1", "select 1 - -1"],
  ["where a >= 1 and b = :c", "where a>=1 and b=:c"],
  ["{'a': :b}", "{'a': :b}"],
  ["copy into @s/path/ from t", "copy into @s/path/ from t"],
  ["from @s/path (file_format => f)", "from @s/path (file_format=>f)"],
  ["put file:///tmp/a.csv @s", "put file:///tmp/a.csv @s"],
  ["select  naïve , 表 from t", "select naïve,表 from t"],
  ["select * from t", "select * from t"],
  ["", ""],
];
for (const [sql, expected] of MINIFIED) {
  test(`minify: ${sql}`, () => {
    assert.equal(minify(sql), expected);
    assert.equal(minify(expected), expected);
  });
}

test("tokens together are the whole text, even when it is broken", () => {
  for (const sql of ["select 'a", "/* x", '"', "$$ a", "{{ a", "😀 表 \\ '\\"]) {
    assert.equal([...lex(sql)].map(({ text }) => text).join(""), sql);
  }
});

const HIGHLIGHTED = [
  ["select a from t", '<span class="t-keyword">select</span> a <span class="t-keyword">from</span> t'],
  ["count(x), count (y)", '<span class="t-function">count</span>(x), count (y)'],
  ["x::varchar(10)", 'x::<span class="t-type">varchar</span>(<span class="t-number">10</span>)'],
  ["'a<b' -- c&d", '<span class="t-string">\'a&lt;b\'</span> <span class="t-comment">-- c&amp;d</span>'],
  ["{{ a }} :b $c {% if %}", '<span class="t-var">{{ a }}</span> <span class="t-var">:b</span> <span class="t-var">$c</span> <span class="t-var">{% if %}</span>'],
  ["<b>", "&lt;b>"],
  ["", ""],
];
for (const [sql, expected] of HIGHLIGHTED) {
  test(`highlight: ${sql}`, () => assert.deepEqual(highlightLines(sql), [expected]));
}

test("highlight: a span on each line of a token over several lines", () =>
  assert.deepEqual(highlightLines("/* a\n\nb */\nx\n"), [
    '<span class="t-comment">/* a</span>',
    "",
    '<span class="t-comment">b */</span>',
    "x",
    "",
  ]));

test("plain lines: escaped, with no colours", () =>
  assert.deepEqual(plainLines("select '<b>' & 1\n\nx"), ["select '&lt;b>' &amp; 1", "", "x"]));

const MARKED = [
  ["select a\nfrom t", "SELECT", ['<mark data-i="0">select</mark> a', "from t"], 1],
  ["a.b a.b", ".", ['a<mark data-i="0">.</mark>b a<mark data-i="1">.</mark>b'], 2],
  ["x\ny", "x\ny", ['<mark data-i="0">x</mark>', '<mark data-i="0">y</mark>'], 1],
  ["'<b>' & ä", "Ä", ["'&lt;b>' &amp; <mark data-i=\"0\">ä</mark>"], 1],
  ["aaa", "aa", ['<mark data-i="0">aa</mark>a'], 1],
  ["a\n", "b", ["a", ""], 0],
  ["a", "", ["a"], 0],
];
for (const [text, query, lines, count] of MARKED) {
  test(`mark ${JSON.stringify(query)} in: ${JSON.stringify(text)}`, () =>
    assert.deepEqual(markLines(text, query), { lines, count }));
}

for (const [sql, expected] of [
  ["select 1;", "select 1"],
  ["select 1", "select 1"],
  ["select 1 ;\n", "select 1\n"],
  ["select 1\n;", "select 1"],
  ["select 1;;", "select 1"],
  ["select 1; -- done\n", "select 1 -- done\n"],
  ["select 1; /* end */", "select 1 /* end */"],
  ["select ';';", "select ';'"],
  ["select 1; select 2;", "select 1; select 2"],
  ["select 1 -- not; this", "select 1 -- not; this"],
  [";", ""],
  ["", ""],
]) {
  test(`removeFinalSemicolon: ${JSON.stringify(sql)}`, () => {
    assert.equal(removeFinalSemicolon(sql), expected);
  });
}

import assert from "node:assert/strict";
import { test } from "node:test";

import { formatJson } from "../web/common.js";

const FORMATTED = [
  ['{"a":"b","c" : 1}', '{\n  "a": "b",\n  "c": 1\n}'],
  ['{\n  "a": "b"\n}', '{\n  "a": "b"\n}'],
  [String.raw`{"{{ a }}":"x, \"y\": [1]  \\"}`, '{\n  "{{ a }}": ' + String.raw`"x, \"y\": [1]  \\"` + "\n}"],
  ['{"b":1.10,"2":1,"1":12345678901234567890,"b":2}', '{\n  "b": 1.10,\n  "2": 1,\n  "1": 12345678901234567890,\n  "b": 2\n}'],
  ['{"a":[1,{"b":null}],"c":{ },"d":[]}', '{\n  "a": [\n    1,\n    {\n      "b": null\n    }\n  ],\n  "c": {},\n  "d": []\n}'],
  [" { } ", "{}"],
  ['{"a": "b",', '{"a": "b",'],
  ["", ""],
];
for (const [text, expected] of FORMATTED) {
  test(`format JSON: ${text}`, () => {
    assert.equal(formatJson(text), expected);
    assert.equal(formatJson(expected), expected);
  });
}

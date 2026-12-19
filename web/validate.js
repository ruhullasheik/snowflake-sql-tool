// Offline checks on a query, one per rule.
//
// The syntax check cannot know whether tables or columns exist.

import { WORD_CHAR, escapeRegExp, lex } from "./sqltext.js";

const OPEN = { "(": ")", "[": "]", "{": "}" };
const CLOSE = { ")": "(", "]": "[", "}": "{" };
const CLAUSES = new Set(["FROM", "WHERE", "GROUP", "HAVING", "QUALIFY", "ORDER", "LIMIT", "UNION"]);
const SCRIPTING = new Set(["BEGIN", "DECLARE", "LET", "EXECUTE"]);

const countLines = (text) => text.split("\n").length - 1;
const isCode = ({ kind }) => kind !== "space" && kind !== "comment";
const indent = (line) => line.length - line.trimStart().length;

/** Stand in a plain name for variables such as {{ x }}, keeping line breaks. */
function fillVariables(sql) {
  let filled = "";
  for (const { kind, text } of lex(sql)) {
    const lineBreaks = "\n".repeat(countLines(text));
    if (kind === "text_var") {
      const name = text.replace(/[^\p{L}\p{N}_]+/gu, "_").replace(/^_+|_+$/g, "");
      filled += (name || "x") + lineBreaks;
    } else if (kind === "block") {
      filled += ` ${lineBreaks}`;
    } else {
      filled += text;
    }
  }
  return filled;
}

function isClosed(text) {
  if (text.startsWith("/*")) return text.length >= 4 && text.endsWith("*/");
  if (text.startsWith("$$")) return text.length >= 4 && text.endsWith("$$");
  if (text.startsWith("'")) return /^'(?:[^'\\]|\\[\s\S]|'')*'$/.test(text);
  if (text.startsWith('"')) return /^"(?:[^"]|"")*"$/.test(text);
  return true;
}

/** Find unclosed quotes and brackets, and stray commas. */
function checkTokens(sql) {
  const errors = [];
  const openBrackets = [];
  const lines = sql.split("\n");
  let suspect = null; // line of the first bracket whose partner is indented less
  let line = 1;
  let previous = "";
  for (const token of lex(sql)) {
    const { kind, text } = token;
    if (!isClosed(text)) {
      const message = text.startsWith("/*")
        ? "Comment is never closed"
        : "Quote is never closed. The missing quote may be earlier in the query.";
      return [{ line, message }];
    }
    if (kind === "other" && text in OPEN) {
      openBrackets.push({ text, line });
    } else if (kind === "other" && text in CLOSE) {
      const opened = openBrackets.pop();
      if (!opened) return [...errors, { line, message: `'${text}' has no matching '${CLOSE[text]}'` }];
      if (OPEN[opened.text] !== text) {
        const message = `'${text}' found, but '${opened.text}' from line ${opened.line} is still open`;
        return [...errors, { line, message }];
      }
      const startsLine = lines[line - 1].trimStart().startsWith(text);
      if (suspect === null && startsLine && indent(lines[line - 1]) < indent(lines[opened.line - 1])) {
        suspect = opened.line;
      }
    }
    if (isCode(token)) {
      if (previous === "," && (text === "," || text === ")" || CLAUSES.has(text.toUpperCase()))) {
        errors.push({ line, message: `Extra comma before '${text}'` });
      }
      previous = text;
    }
    line += countLines(text);
  }
  if (openBrackets.length && suspect) {
    // A missing bracket makes every later one pair up wrongly, so the bracket
    // left over is far from the mistake. The indentation shows where it began.
    return [...errors, { line: suspect, message: "A bracket opened here is probably not closed" }];
  }
  for (const opened of openBrackets.slice(-3)) {
    errors.push({ line: opened.line, message: `'${opened.text}' is never closed` });
  }
  return errors;
}

/**
 * Return {errors: [{line, message}], unchecked: [statement type]}.
 * `parse` does the full check, in the same form. It is only called when there are no simpler mistakes.
 */
export async function checkSyntax(sql, parse) {
  const text = fillVariables(sql);
  const errors = checkTokens(text);
  if (errors.length) return { errors, unchecked: [] };
  const first = [...lex(text)].find(isCode)?.text.toUpperCase();
  if (SCRIPTING.has(first)) return { errors: [], unchecked: [first] };
  return parse(text);
}

/** The word, or phrase, must appear somewhere in the query, in any letter case. */
export function checkWord(sql, word) {
  const parts = word.split(/\s+/).filter(Boolean);
  if (!parts.length) return [{ line: null, message: "Enter the word to look for" }];
  const phrase = parts.map(escapeRegExp).join(String.raw`\s+`);
  if (new RegExp(`(?<!${WORD_CHAR})${phrase}(?!${WORD_CHAR})`, "iu").test(sql)) return [];
  return [{ line: null, message: `'${word.trim()}' is not in the query` }];
}

/** Every token with its line, leaving out spaces and comments. */
function codeTokens(sql) {
  const tokens = [];
  let line = 1;
  for (const token of lex(sql)) {
    if (isCode(token)) tokens.push({ ...token, line });
    line += countLines(token.text);
  }
  return tokens;
}

/**
 * The last statement must finish with its own ORDER BY, optionally with a LIMIT.
 *
 * An ORDER BY in brackets belongs to a subquery or function, so it does not count.
 * Reading backwards means a bracket left open earlier in the query has no effect.
 */
export function checkOrderBy(sql) {
  const tokens = codeTokens(sql);
  const lastLine = tokens.at(-1)?.line ?? 1;
  while (tokens.at(-1)?.text === ";") tokens.pop();

  let depth = 0;
  let following = "";
  for (const { kind, text } of tokens.reverse()) {
    const word = text.toUpperCase();
    if (kind === "other" && word in CLOSE) depth++;
    else if (kind === "other" && word in OPEN) depth--;
    else if (depth === 0 && word === "ORDER" && following === "BY") return [];
    else if (depth === 0 && (word === ";" || word === "SELECT")) break;
    if (depth < 0) break;
    following = word;
  }
  return [{ line: lastLine, message: "The query does not end with ORDER BY" }];
}

export function checkNoSemicolon(sql) {
  const last = codeTokens(sql).at(-1);
  return last?.text === ";" ? [{ line: last.line, message: "The query ends with a semicolon" }] : [];
}

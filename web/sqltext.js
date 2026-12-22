// Snowflake SQL text operations: splitting into tokens, colouring, finding, replacing text and minifying.
//
// Minifying works on a light lexer rather than a full parser, so everything that
// is not whitespace or a comment is passed through exactly as written.

export const WORD_CHAR = String.raw`[\p{L}\p{N}_]`; // like \w, in any language
const NAME = `[A-Za-z_]${WORD_CHAR}*`;

// Order matters: the first alternative that matches wins.
const KINDS = {
  comment: [
    String.raw`--[^\n]*`,
    String.raw`(?<![:\/])\/\/[^\n]*`,
    String.raw`\/\*[\s\S]*?(?:\*\/|$)`,
    String.raw`\{#[\s\S]*?#\}`,
  ],
  string: [
    String.raw`\$\$[\s\S]*?(?:\$\$|$)`,
    String.raw`'(?:[^'\\]|\\[\s\S]|'')*(?:'|$)`,
    String.raw`"(?:[^"]|"")*(?:"|$)`,
  ],
  block: [String.raw`\{%[\s\S]*?%\}`],
  text_var: [
    String.raw`\{\{[\s\S]*?\}\}`,
    String.raw`<%[\s\S]*?%>`,
    String.raw`\$\{\s*${NAME}\s*\}`,
    String.raw`(?<!&)&\{\s*${NAME}\s*\}`,
    `(?<!&)&${NAME}`,
    String.raw`\{\s*${NAME}\s*\}`,
  ],
  value_var: [String.raw`\$${NAME}`, String.raw`(?<![\p{L}\p{N}_)\]"'\}:]):${NAME}`],
  space: [String.raw`\s+`],
  word: [String.raw`[\p{L}\p{N}_$]+`],
  other: [String.raw`[\s\S]`],
};
const LEXER = new RegExp(
  Object.entries(KINDS)
    .map(([kind, patterns]) => `(?<${kind}>${patterns.join("|")})`)
    .join("|"),
  "gu",
);

/** Split SQL into {kind, text} tokens. Together they are the whole text. */
export function* lex(sql) {
  for (const { 0: text, groups } of sql.matchAll(LEXER)) {
    yield { kind: Object.keys(KINDS).find((kind) => groups[kind] !== undefined), text };
  }
}

const KEYWORDS = new Set(`
  ALL ALTER AND ANY AS ASC AT BEFORE BEGIN BETWEEN BY CALL CASE CHANGES COMMIT CONNECT COPY CREATE
  CROSS CURRENT DATABASE DECLARE DELETE DESC DISTINCT DROP ELSE END ESCAPE EXCEPT EXECUTE EXISTS
  FALSE FETCH FILE FIRST FOLLOWING FOR FORMAT FROM FULL GET GRANT GROUP HAVING IF ILIKE IMMEDIATE IN
  INNER INSERT INTERSECT INTERVAL INTO IS JOIN LANGUAGE LAST LATERAL LEFT LET LIKE LIMIT LIST
  MATCHED MATCH_RECOGNIZE MATERIALIZED MERGE MINUS NATURAL NEXT NOT NULL NULLS OFFSET ON ONLY OR
  ORDER OUTER OVER PARTITION PIVOT PRECEDING PRIOR PUT QUALIFY RANGE RECURSIVE REGEXP REMOVE
  REPLACE RETURN RETURNS REVOKE RIGHT RLIKE ROLE ROLLBACK ROW ROWS SAMPLE SCHEMA SECURE SELECT SET
  SOME STAGE START TABLE TABLESAMPLE TEMP TEMPORARY THEN TO TOP TRANSACTION TRANSIENT TRUE
  TRUNCATE UNBOUNDED UNION UNPIVOT UPDATE USE USING VALUES VIEW WAREHOUSE WHEN WHERE WINDOW WITH
`.split(/\s+/));
const TYPES = new Set(`
  ARRAY BIGINT BINARY BOOLEAN BYTEINT CHAR CHARACTER DATE DATETIME DECIMAL DOUBLE FLOAT FLOAT4
  FLOAT8 GEOGRAPHY GEOMETRY INT INTEGER NUMBER NUMERIC OBJECT REAL SMALLINT STRING TEXT TIME
  TIMESTAMP TIMESTAMP_LTZ TIMESTAMP_NTZ TIMESTAMP_TZ TINYINT VARBINARY VARCHAR VARIANT VECTOR
`.split(/\s+/));

/** The colour of a token, named as in style.css, or null for none. */
function colourOf({ kind, text }, next) {
  if (kind === "comment" || kind === "string") return kind;
  if (kind === "text_var" || kind === "value_var" || kind === "block") return "var";
  if (kind !== "word") return null;
  const upper = text.toUpperCase();
  if (KEYWORDS.has(upper)) return "keyword";
  if (TYPES.has(upper)) return "type";
  if (/^\d/.test(text)) return "number";
  return next?.text === "(" ? "function" : null;
}

const escapeHtml = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/**
 * SQL as HTML, one string for each line, with each token that has a colour in
 * <span class="t-COLOUR">. A token over several lines gets a span on each.
 */
export function highlightLines(sql) {
  const tokens = [...lex(sql)];
  const lines = [""];
  tokens.forEach((token, i) => {
    const colour = colourOf(token, tokens[i + 1]);
    token.text.split("\n").forEach((part, n) => {
      if (n) lines.push("");
      if (part) lines[lines.length - 1] += colour ? `<span class="t-${colour}">${escapeHtml(part)}</span>` : escapeHtml(part);
    });
  });
  return lines;
}

/** Text as HTML, one string for each line, with no colours. */
export const plainLines = (text) => text.split("\n").map(escapeHtml);

export const escapeRegExp = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/**
 * Text as HTML, one string for each line, with each match of query, in any letter
 * case, in <mark data-i="N">. A match over several lines gets a mark on each.
 */
export function markLines(text, query) {
  const lines = [""];
  const add = (part, index) =>
    part.split("\n").forEach((piece, n) => {
      if (n) lines.push("");
      if (!piece) return;
      lines[lines.length - 1] += index === null ? escapeHtml(piece) : `<mark data-i="${index}">${escapeHtml(piece)}</mark>`;
    });
  let count = 0;
  let end = 0;
  if (query) {
    for (const { 0: match, index } of text.matchAll(new RegExp(escapeRegExp(query), "giu"))) {
      add(text.slice(end, index), null);
      add(match, count++);
      end = index + match.length;
    }
  }
  add(text.slice(end), null);
  return { lines, count };
}

/**
 * Replace every key with its value, exactly as written, anywhere in the SQL.
 * Longer keys win over shorter ones, and replaced text is not searched again.
 */
export function replaceText(sql, replacements) {
  const keys = Object.keys(replacements)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  if (!keys.length) return { sql, count: 0 };
  let count = 0;
  const replaced = sql.replace(new RegExp(keys.map(escapeRegExp).join("|"), "g"), (key) => {
    count++;
    return replacements[key];
  });
  return { sql: replaced, count };
}

const isTight = (char) => ",();".includes(char);
const isOperator = (char) => "=<>+|!".includes(char);
const isOperand = (char) => /[\p{L}\p{N}_'"$]/u.test(char);

/**
 * Whether a space is needed between `run` (text since the last space) and `right`.
 * Characters such as / - * : @ are left spaced, because closing them up can
 * create a comment, a cast, or a longer stage path.
 */
function needsSpace(run, right) {
  const before = run.at(-1);
  const after = right[0];
  if (run.startsWith("@")) return !",);".includes(after);
  if (isTight(before) || isTight(after)) return false;
  const isBind = after === ":" && right.length > 1;
  if (isOperator(before) && (isOperand(after) || isBind)) return false;
  return !(isOperator(after) && isOperand(before));
}

/** Drop comments and unneeded whitespace. Strings are never altered. */
export function minify(sql) {
  const out = [];
  let run = ""; // text since the last space or bracket in the result
  let gap = false;
  for (const { kind, text } of lex(sql)) {
    if (kind === "space" || kind === "comment") {
      gap = true;
      continue;
    }
    if (gap && run) {
      if (needsSpace(run, text)) {
        out.push(" ");
        run = "";
      } else if (run.startsWith("@")) {
        run = "";
      }
    }
    gap = false;
    out.push(text);
    run = run && isTight(run.at(-1)) ? text : run + text;
  }
  return out.join("");
}

/** Remove the semicolons that end the SQL, with the space before them. Comments after them stay. */
export function removeFinalSemicolon(sql) {
  const tokens = [...lex(sql)];
  let end = tokens.length;
  while (end > 0 && (tokens[end - 1].kind === "space" || tokens[end - 1].kind === "comment")) end--;
  let start = end;
  while (start > 0 && (tokens[start - 1].text === ";" || tokens[start - 1].kind === "space")) start--;
  while (start < end && tokens[start].kind === "space") start++; // keep the space after the code
  if (!tokens.slice(start, end).some(({ text }) => text === ";")) return sql;
  const before = tokens.slice(0, start).map(({ text }) => text).join("").replace(/\s+$/, "");
  const after = tokens.slice(end).map(({ text }) => text).join("");
  return before + after;
}

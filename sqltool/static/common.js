// Shared by the Query and Compare pages.
const $ = (id) => document.getElementById(id);

// Variables and Snowflake syntax that sql-formatter cannot read by itself.
// Each match is treated as a single word.
const PARAM_TYPES = {
  custom: [
    String.raw`\{\{[\s\S]*?\}\}`,
    String.raw`\{%[\s\S]*?%\}`,
    String.raw`<%[\s\S]*?%>`,
    String.raw`[$&]\{\s*\w+\s*\}`,
    String.raw`&[A-Za-z_]\w*`,
    String.raw`(?<![\w)\]"'}:]):[A-Za-z_]\w*`, // :bind, but not json:path or ::cast
    String.raw`@[^\s,;()]+`, // @stage/path
    String.raw`file://[^\s,;()]+`,
    "->>",
    String.raw`\*\*`, // spread operator
    String.raw`\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}`, // {object constants}, kept as written
  ].map((regex) => ({ regex })),
};

async function api(path, body) {
  const options = body && {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
  const response = await fetch(`/api/${path}`, options);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(typeof error.detail === "string" ? error.detail : `Request failed (${response.status})`);
  }
  return response.json();
}

function formatSql(sql, keywordCase, tabWidth) {
  return sqlFormatter.format(sql, {
    language: "snowflake",
    keywordCase,
    tabWidth,
    paramTypes: PARAM_TYPES,
  });
}

function stats(text, tokens) {
  const parts = [`${text.length.toLocaleString()} chars`];
  if (tokens !== undefined) parts.unshift(`${tokens.toLocaleString()} tokens`);
  return parts.join(", ");
}

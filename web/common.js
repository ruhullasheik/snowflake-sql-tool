// Helpers for app.js.
export const $ = (id) => document.getElementById(id);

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

export function formatSql(sql, keywordCase, tabWidth) {
  return sqlFormatter.format(sql, {
    language: "snowflake",
    keywordCase,
    tabWidth,
    paramTypes: PARAM_TYPES,
  });
}

/**
 * Indent JSON, or return the text as it is if it is not valid. Only the spacing changes:
 * JSON.stringify would also drop repeated keys, reorder keys and rewrite numbers.
 */
export function formatJson(text) {
  try {
    JSON.parse(text);
  } catch {
    return text;
  }
  let depth = 0;
  const newLine = () => `\n${"  ".repeat(depth)}`;
  return text
    .match(/"(?:[^"\\]|\\.)*"|[{[]\s*[}\]]|[{}[\],:]|[^\s{}[\],:"]+/g)
    .map((token) => {
      if (/^[{[]\s*[}\]]$/.test(token)) return token[0] + token.at(-1);
      if (token === "{" || token === "[") {
        depth++;
        return token + newLine();
      }
      if (token === "}" || token === "]") {
        depth--;
        return newLine() + token;
      }
      if (token === ",") return token + newLine();
      return token === ":" ? ": " : token;
    })
    .join("");
}

export function stats(text, tokens) {
  const parts = [`${text.length.toLocaleString()} chars`];
  if (tokens !== undefined) parts.unshift(`${tokens.toLocaleString()} tokens`);
  return parts.join(", ");
}

function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", () => resolve(input.files[0]));
    input.click();
  });
}

const SAMPLES = ["simple", "medium", "huge"]; // samples/NAME.sql, with its replacements in NAME.json

async function loadSample(name) {
  const [sql, names] = await Promise.all([fetch(`samples/${name}.sql`), fetch(`samples/${name}.json`)]);
  return { name, sql: await sql.text(), names: await names.json() };
}

/** Fill the Load menu with "Local file" and the samples; onLoad({sql, names}). */
export async function setupLoadMenu(onLoad) {
  const menu = $("load");
  const addItem = (label, action) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      menu.open = false;
      action();
    });
    menu.lastElementChild.append(button);
  };

  addItem("Local file\u2026", async () => {
    const file = await pickFile(".sql,.txt,text/plain");
    onLoad({ sql: await file.text() });
  });
  document.addEventListener("click", (event) => {
    if (!menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !menu.open) return;
    menu.open = false;
    menu.firstElementChild.focus();
  });

  for (const sample of await Promise.all(SAMPLES.map(loadSample)).catch(() => [])) {
    const lines = sample.sql.trimEnd().split("\n").length;
    addItem(`Sample: ${sample.name} (${lines} lines)`, () => onLoad(sample));
  }
}

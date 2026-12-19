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

function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", () => resolve(input.files[0]));
    input.click();
  });
}

/** Fill each Load menu with "Local file" and the samples; onLoad(id, {sql, variables, names}). */
async function setupLoadMenus(onLoad) {
  const menus = [...document.querySelectorAll(".menu")];
  const addItem = (menu, label, action) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      menu.open = false;
      action();
    });
    menu.lastElementChild.append(button);
  };

  for (const menu of menus) {
    addItem(menu, "Local file\u2026", async () => {
      const file = await pickFile(".sql,.txt,text/plain");
      onLoad(menu.dataset.sql, { sql: await file.text() });
    });
  }
  document.addEventListener("click", (event) => {
    for (const menu of menus) if (!menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener("keydown", (event) => {
    const menu = event.key === "Escape" && menus.find((item) => item.open);
    if (!menu) return;
    menu.open = false;
    menu.firstElementChild.focus();
  });

  const samples = await api("samples").catch(() => []);
  for (const menu of menus) {
    for (const sample of samples) {
      const lines = sample.sql.trimEnd().split("\n").length;
      addItem(menu, `Sample: ${sample.name} (${lines} lines)`, () => onLoad(menu.dataset.sql, sample));
    }
  }
}

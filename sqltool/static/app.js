const STORAGE_KEY = "snowflake-sql-tool";

const mode = () => document.querySelector("input[name=mode]:checked").value;

/** Read the Replace names box as {text to replace: new text}. */
function parseNames() {
  const text = $("names").value.trim();
  if (!text) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`Replace names: not valid JSON. ${error.message}`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`Replace names: must be a JSON object, such as ${$("names").placeholder}`);
  }
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== "string" && typeof value !== "number") {
      throw new Error(`Replace names: the value for "${key}" must be text or a number`);
    }
    data[key] = String(value);
  }
  return data;
}

/** Select a line of the query and scroll to it. */
function goToLine(line) {
  const box = $("sql");
  const lines = box.value.split("\n");
  const start = lines.slice(0, line - 1).reduce((total, text) => total + text.length + 1, 0);
  // Refocusing with a plain caret makes the browser scroll to it.
  box.setSelectionRange(start, start);
  box.blur();
  box.focus();
  box.setSelectionRange(start, start + (lines[line - 1] ?? "").length);
}

function showCheck({ errors, unchecked }) {
  const items = errors.map(({ line, message }) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `Line ${line}: ${message}`;
    button.addEventListener("click", () => goToLine(line));
    return button;
  });
  if (unchecked.length) items.push(`Not checked: ${unchecked.join(", ")}`);
  $("check").replaceChildren(...(items.length ? items : ["No syntax errors found"]));
}

let latestRun = 0;

async function run() {
  const thisRun = ++latestRun;
  const isStale = () => thisRun !== latestRun;
  const sql = $("sql").value;
  const messages = [];
  let info = "";
  let names = {};
  let result = "";

  document.querySelectorAll(".format-only").forEach((el) => (el.hidden = mode() !== "format"));
  save();

  try {
    if ($("replaceNames").checked) names = parseNames();
    const transformed = await api("transform", { sql, names, minify: mode() === "minify" });
    if (isStale()) return;
    result = transformed.sql;
    if (sql && Object.keys(names).length) info = `Replaced: ${transformed.replaced}`;
    if (mode() === "format") {
      try {
        result = formatSql(result, $("keywordCase").value, Number($("tabWidth").value));
      } catch (error) {
        messages.push(`Could not format, so the layout is unchanged. ${error.message.split("\n")[0]}`);
      }
    }
  } catch (error) {
    if (isStale()) return;
    messages.push(error.message);
  }

  $("result").value = result;
  $("message").textContent = messages.join(" | ");
  $("info").textContent = info;

  if (sql.trim()) {
    const check = await api("validate", { sql, names }).catch(() => null);
    if (isStale()) return;
    if (check) showCheck(check);
    else $("check").textContent = "Could not check the query";
  } else {
    $("check").replaceChildren();
  }

  const { counts, encoding } = await api("tokens", { texts: [sql, result] }).catch(() => ({}));
  if (isStale()) return;
  $("inputStats").textContent = sql ? stats(sql, counts?.[0]) : "";
  $("outputStats").textContent = result ? stats(result, counts?.[1]) : "";
  const title = counts ? `Counted with ${encoding}. Other models count slightly differently.` : "Token count unavailable";
  $("inputStats").title = $("outputStats").title = title;
}

function save() {
  const state = {
    sql: $("sql").value,
    names: $("names").value,
    mode: mode(),
    replaceNames: $("replaceNames").checked,
    keywordCase: $("keywordCase").value,
    tabWidth: $("tabWidth").value,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage is full or blocked; the tool still works without it.
  }
}

async function restore() {
  let state = null;
  try {
    state = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    // Ignore unreadable saved state.
  }
  if (state) {
    for (const id of ["sql", "names", "keywordCase", "tabWidth"]) $(id).value = state[id] ?? "";
    $("replaceNames").checked = state.replaceNames ?? true;
    document.querySelector(`input[name=mode][value=${state.mode}]`).checked = true;
  }
  if (!$("names").value.trim()) {
    const defaults = await api("names");
    if (Object.keys(defaults).length) $("names").value = JSON.stringify(defaults, null, 2);
  }
}

/** Add a sample's replacements without changing any the user already has. */
function addNames(names) {
  let current;
  try {
    current = parseNames();
  } catch {
    return; // Leave text that is still being edited alone.
  }
  if (Object.keys(names).some((key) => !(key in current))) {
    $("names").value = JSON.stringify({ ...names, ...current }, null, 2);
  }
}

setupLoadMenu(({ sql, names = {} }) => {
  $("sql").value = sql;
  $("sql").setSelectionRange(0, 0);
  $("sql").scrollTop = 0;
  addNames(names);
  run();
});

let timer;
for (const id of ["sql", "names"]) {
  $(id).addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(run, 200);
  });
}
document.querySelector("header").addEventListener("change", run);

$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("result").value);
    $("copy").textContent = "Copied";
  } catch {
    $("result").select();
    $("copy").textContent = "Press Ctrl+C";
  }
  setTimeout(() => ($("copy").textContent = "Copy"), 1500);
});

restore()
  .then(run)
  .catch(async (error) => {
    await run();
    $("message").textContent = error.message;
  });

const STORAGE_KEY = "snowflake-sql-tool";

const mode = () => document.querySelector("input[name=mode]:checked").value;

function parseJson(id, label) {
  const text = $(id).value.trim();
  if (!text) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`${label}: not valid JSON. ${error.message}`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`${label}: must be a JSON object, such as ${$(id).placeholder}`);
  }
  return data;
}

function parseNames() {
  const names = parseJson("names", "Replace names");
  const bad = Object.keys(names).find((name) => typeof names[name] !== "string");
  if (bad !== undefined) throw new Error(`Replace names: the value for "${bad}" must be text in quotes`);
  return names;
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
  const info = [];
  let variables = {};
  let result = "";

  document.querySelectorAll(".format-only").forEach((el) => (el.hidden = mode() !== "format"));
  save();

  try {
    const substitute = $("substitute").checked;
    if (substitute) variables = parseJson("variables", "Variables");
    const transformed = await api("transform", {
      sql,
      substitute,
      variables,
      names: $("replaceNames").checked ? parseNames() : {},
      minify: mode() === "minify",
    });
    if (isStale()) return;
    result = transformed.sql;
    if (transformed.missing.length) messages.push(`No value for: ${transformed.missing.join(", ")}`);
    if (transformed.names_replaced) info.push(`Names replaced: ${transformed.names_replaced}`);
    if (transformed.sampled.length) info.push(`Sample date used for: ${transformed.sampled.join(", ")}`);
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
  $("info").textContent = info.join(" | ");

  if (sql.trim()) {
    const check = await api("validate", { sql, variables }).catch(() => null);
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
    variables: $("variables").value,
    names: $("names").value,
    mode: mode(),
    substitute: $("substitute").checked,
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
    for (const id of ["sql", "variables", "names", "keywordCase", "tabWidth"]) $(id).value = state[id] ?? "";
    $("substitute").checked = state.substitute;
    $("replaceNames").checked = state.replaceNames ?? true;
    document.querySelector(`input[name=mode][value=${state.mode}]`).checked = true;
  }
  const config = await api("config");
  for (const id of ["variables", "names"]) {
    if (!$(id).value.trim() && Object.keys(config[id]).length) $(id).value = JSON.stringify(config[id], null, 2);
  }
}

/** Add a sample's settings without changing any the user already has. */
function addMissing(id, defaults) {
  let current;
  try {
    current = parseJson(id, id);
  } catch {
    return; // Leave text that is still being edited alone.
  }
  if (Object.keys(defaults).some((key) => !(key in current))) {
    $(id).value = JSON.stringify({ ...defaults, ...current }, null, 2);
  }
}

setupLoadMenus((id, { sql, variables = {}, names = {} }) => {
  $(id).value = sql;
  $(id).setSelectionRange(0, 0);
  $(id).scrollTop = 0;
  addMissing("variables", variables);
  addMissing("names", names);
  run();
});

let timer;
for (const id of ["sql", "variables", "names"]) {
  $(id).addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(run, 200);
  });
}
document.querySelector("header").addEventListener("change", run);

let loadInto = "variables";
document.querySelectorAll("[data-load]").forEach((button) =>
  button.addEventListener("click", () => {
    loadInto = button.dataset.load;
    $("file").click();
  }),
);
$("file").addEventListener("change", async () => {
  const [file] = $("file").files;
  if (!file) return;
  $(loadInto).value = await file.text();
  $("file").value = "";
  run();
});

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

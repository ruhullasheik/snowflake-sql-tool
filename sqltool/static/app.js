const STORAGE_KEY = "snowflake-sql-tool";

const mode = () => document.querySelector("input[name=mode]:checked").value;

function parseVariables() {
  const text = $("variables").value.trim();
  if (!text) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`Variables are not valid JSON: ${error.message}`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error('Variables must be a JSON object, such as {"db": "PROD"}');
  }
  return data;
}

let latestRun = 0;

async function run() {
  const thisRun = ++latestRun;
  const isStale = () => thisRun !== latestRun;
  const sql = $("sql").value;
  const messages = [];
  let result = "";

  document.querySelectorAll(".format-only").forEach((el) => (el.hidden = mode() !== "format"));
  save();

  try {
    const substitute = $("substitute").checked;
    const transformed = await api("transform", {
      sql,
      substitute,
      variables: substitute ? parseVariables() : {},
      minify: mode() === "minify",
    });
    if (isStale()) return;
    result = transformed.sql;
    if (transformed.missing.length) messages.push(`No value for: ${transformed.missing.join(", ")}`);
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
    mode: mode(),
    substitute: $("substitute").checked,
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
    for (const id of ["sql", "variables", "keywordCase", "tabWidth"]) $(id).value = state[id];
    $("substitute").checked = state.substitute;
    document.querySelector(`input[name=mode][value=${state.mode}]`).checked = true;
  }
  if (!$("variables").value.trim()) {
    const configured = await api("variables");
    if (Object.keys(configured).length) $("variables").value = JSON.stringify(configured, null, 2);
  }
}

let timer;
for (const id of ["sql", "variables"]) {
  $(id).addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(run, 200);
  });
}
document.querySelector("header").addEventListener("change", run);

$("load").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async () => {
  const [file] = $("file").files;
  if (!file) return;
  $("variables").value = await file.text();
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

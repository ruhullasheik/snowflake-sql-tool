const STORAGE_KEY = "sql4mat";
const MESSAGE_KEY = "sql4mat-message";
const THEME_KEY = "sql4mat-theme"; // also read in index.html

const mode = () => document.querySelector("input[name=mode]:checked").value;

/** Read the Replace-Names box as {text to replace: new text}. */
function parseNames() {
  const text = $("names").value.trim();
  if (!text) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`Replace-Names: not valid JSON. ${error.message}`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`Replace-Names: must be a JSON object, such as ${$("names").placeholder}`);
  }
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== "string" && typeof value !== "number") {
      throw new Error(`Replace-Names: the value for "${key}" must be text or a number`);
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

const RULES = ["syntax", "word", "order_by", "no_semicolon"];
let latestCheck = 0;

/** Results describe one query, so they go as soon as it or the rules change. */
function clearResults() {
  latestCheck++;
  $("verdict").textContent = "";
  document.querySelectorAll("#rules li div").forEach((el) => el.replaceChildren());
}

function showResult(rule, { errors, unchecked }) {
  const line = (tag, className, text) => {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  };
  const items = errors.map((error) => {
    if (error.line === null) return line("p", "failed", `\u2717 ${error.message}`);
    const button = line("button", "failed", `\u2717 Line ${error.line}: ${error.message}`);
    button.type = "button";
    button.addEventListener("click", () => goToLine(error.line));
    return button;
  });
  if (unchecked.length) items.push(line("p", "", `Cannot check: ${unchecked.join(", ")}`));
  if (!items.length) items.push(line("p", "passed", "\u2713 Passed"));
  $(`rule-${rule}`).closest("li").querySelector("div").replaceChildren(...items);
}

async function validate() {
  clearResults();
  const thisCheck = latestCheck;
  const sql = $("sql").value;
  const rules = RULES.filter((rule) => $(`rule-${rule}`).checked);
  let verdict;
  if (!sql.trim()) {
    verdict = "No query to validate";
  } else if (!rules.length) {
    verdict = "All rules are off";
  } else {
    try {
      const names = $("replaceNames").checked ? parseNames() : {};
      const results = await api("validate", { sql, names, rules, word: $("word").value });
      if (thisCheck !== latestCheck) return;
      rules.forEach((rule) => showResult(rule, results[rule]));
      const passed = rules.filter((rule) => !results[rule].errors.length && !results[rule].unchecked.length);
      verdict = `${passed.length} of ${rules.length} passed`;
    } catch (error) {
      if (thisCheck !== latestCheck) return;
      verdict = error.message;
    }
  }
  $("verdict").textContent = verdict;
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

  const { counts, encoding } = await api("tokens", { texts: [sql, result] }).catch(() => ({}));
  if (isStale()) return;
  $("inputStats").textContent = sql ? stats(sql, counts?.[0]) : "";
  $("outputStats").textContent = result ? stats(result, counts?.[1]) : "";
  const title = counts ? `Counted with ${encoding}. Other models count slightly differently.` : "Token count unavailable";
  $("inputStats").title = $("outputStats").title = title;
}

let split = 50;

/** Set the width of the left side, as a percentage of the page. */
function setSplit(percent) {
  split = Math.min(75, Math.max(25, percent));
  document.querySelector("main").style.setProperty("--split", `${split}%`);
  $("splitter").setAttribute("aria-valuenow", Math.round(split));
}

function setupSplitter() {
  const splitter = $("splitter");
  const stop = () => {
    splitter.classList.remove("dragging");
    save();
  };
  splitter.addEventListener("pointerdown", (event) => {
    splitter.setPointerCapture(event.pointerId);
    splitter.classList.add("dragging");
  });
  splitter.addEventListener("pointermove", (event) => {
    if (!splitter.hasPointerCapture(event.pointerId)) return;
    const { left, width } = document.querySelector("main").getBoundingClientRect();
    setSplit(((event.clientX - left) / width) * 100);
  });
  splitter.addEventListener("lostpointercapture", stop);
  splitter.addEventListener("dblclick", () => {
    setSplit(50);
    save();
  });
  splitter.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -2, ArrowRight: 2 }[event.key];
    if (!step) return;
    event.preventDefault();
    setSplit(split + step);
    save();
  });
}

function save() {
  const state = {
    sql: $("sql").value,
    names: $("names").value,
    mode: mode(),
    replaceNames: $("replaceNames").checked,
    keywordCase: $("keywordCase").value,
    tabWidth: $("tabWidth").value,
    split,
    word: $("word").value,
    rules: RULES.filter((rule) => $(`rule-${rule}`).checked),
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
    setSplit(state.split ?? 50);
    $("word").value = state.word ?? "";
    if (state.rules) for (const rule of RULES) $(`rule-${rule}`).checked = state.rules.includes(rule);
    $("word").disabled = !$("rule-word").checked;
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
  clearResults();
  run();
});

let timer;
for (const id of ["sql", "names"]) {
  $(id).addEventListener("input", () => {
    clearResults();
    clearTimeout(timer);
    timer = setTimeout(run, 200);
  });
}
document.querySelector("header").addEventListener("change", run);
$("replaceNames").addEventListener("change", clearResults);

$("rules").addEventListener("input", () => {
  $("word").disabled = !$("rule-word").checked;
  clearResults();
  save();
});
$("rules").addEventListener("submit", (event) => {
  event.preventDefault();
  validate();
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

/** Follow the system theme until the user picks one. The button shows the other theme. */
function setupTheme() {
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: dark)");
  const isDark = () => (root.dataset.theme ? root.dataset.theme === "dark" : system.matches);
  const label = () => {
    const button = $("theme");
    button.title = isDark() ? "Switch to light mode" : "Switch to dark mode";
    button.setAttribute("aria-label", button.title);
    button.querySelector(".sun").toggleAttribute("hidden", !isDark());
    button.querySelector(".moon").toggleAttribute("hidden", isDark());
  };
  $("theme").addEventListener("click", () => {
    root.dataset.theme = isDark() ? "light" : "dark";
    label();
    try {
      localStorage.setItem(THEME_KEY, root.dataset.theme);
    } catch {
      // Storage is blocked; the theme lasts until the page is closed.
    }
  });
  system.addEventListener("change", label);
  label();
}

/** Show a dot on the message icon until the message has been opened. */
function setupMessage() {
  const button = $("message-button");
  const show = (unread) => {
    button.title = unread ? "Unread message" : "Message";
    button.setAttribute("aria-label", button.title);
    button.querySelector(".dot").toggleAttribute("hidden", !unread);
  };
  let unread = true;
  try {
    unread = localStorage.getItem(MESSAGE_KEY) === null;
  } catch {
    // Storage is blocked; the dot comes back on every visit.
  }
  show(unread);
  $("about").addEventListener("toggle", (event) => {
    if (event.newState !== "open") return;
    show(false);
    try {
      localStorage.setItem(MESSAGE_KEY, "read");
    } catch {
      // As above.
    }
  });
}

function setupFullscreen() {
  const button = $("fullscreen");
  const label = () => {
    const isFull = document.fullscreenElement !== null;
    button.title = isFull ? "Exit full screen" : "Full screen";
    button.setAttribute("aria-label", button.title);
    button.querySelector(".enter").toggleAttribute("hidden", isFull);
    button.querySelector(".exit").toggleAttribute("hidden", !isFull);
  };
  button.hidden = !document.fullscreenEnabled; // Not available on iPhones, for example.
  button.addEventListener("click", () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(),
  );
  document.addEventListener("fullscreenchange", label);
  label();
}

setupTheme();
setupMessage();
setupFullscreen();
setupSplitter();
restore()
  .then(run)
  .catch(async (error) => {
    await run();
    $("message").textContent = error.message;
  });

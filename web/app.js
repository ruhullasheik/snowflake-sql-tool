import { $, formatJson, formatSql, highlightBox, setupLoadMenu, stats } from "./common.js";
import { highlightLines, minify, plainLines, removeFinalSemicolon, replaceText } from "./sqltext.js";
import { setupSearch } from "./search.js";
import { setupTour } from "./tour.js";
import { isReady, isStarted, parse, prepare } from "./syntax.js";
import { checkNoSemicolon, checkOrderBy, checkSyntax, checkWord } from "./validate.js";

const STORAGE_KEY = "sql4mat";
const MESSAGE_KEY = "sql4mat-message";
const THEME_KEY = "sql4mat-theme"; // also read in index.html

/** What Substitutions holds on a first visit: a short example to edit. */
const EXAMPLE_NAMES = {
  "STATIC_DB.SCHEMA_DB": "PROD.SALES",
  "{start_date}": "1990-01-01",
  "{{ regions }}": "'EU', 'US'",
};

const mode = () => document.querySelector("input[name=mode]:checked").value;

/** Read the Substitutions box as {text to replace: new text}. */
function parseNames() {
  const text = $("names").value.trim();
  if (!text) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`Substitutions: not valid JSON. ${error.message}`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`Substitutions: must be a JSON object, such as ${$("names").placeholder}`);
  }
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== "string" && typeof value !== "number") {
      throw new Error(`Substitutions: the value for "${key}" must be text or a number`);
    }
    data[key] = String(value);
  }
  return data;
}

/** Tidy a paste in the Substitutions box, keeping the caret in place and Ctrl+Z working. */
function formatPastedNames() {
  const box = $("names");
  const text = formatJson(box.value);
  if (text === box.value) return;
  let left = box.value.slice(0, box.selectionStart).replace(/\s/g, "").length;
  let caret = 0;
  while (left > 0) if (/\S/.test(text[caret++])) left--;
  box.select();
  document.execCommand("insertText", false, text);
  box.setSelectionRange(caret, caret);
}

/** Select a line of the result and scroll to it. */
function goToLine(line) {
  const box = $("result");
  const lines = box.value.split("\n");
  const start = lines.slice(0, line - 1).reduce((total, text) => total + text.length + 1, 0);
  // Refocusing with a plain caret makes the browser scroll to it.
  box.setSelectionRange(start, start);
  box.blur();
  box.focus();
  box.setSelectionRange(start, start + (lines[line - 1] ?? "").length);
}

/** Each rule returns its errors, and the kinds of statement it cannot check. */
const CHECKS = {
  syntax: (sql) => checkSyntax(sql, parse),
  word: (sql) => ({ errors: checkWord(sql, $("word").value) }),
  order_by: (sql) => ({ errors: checkOrderBy(sql) }),
  no_semicolon: (sql) => ({ errors: checkNoSemicolon(sql) }),
};
const RULES = Object.keys(CHECKS);
let latestCheck = 0;

/** Show the overall result next to Validate and under the rules. */
function setVerdict(text, result) {
  for (const el of [$("verdict"), $("rules-verdict")]) {
    el.textContent = text;
    if (result) el.dataset.result = result; // style.css adds a tick or a cross.
    else delete el.dataset.result;
  }
  $("verdict-button").hidden = !text;
}

/** Results describe one result, so they go as soon as it or the rules change. */
function clearResults() {
  latestCheck++;
  $("validate").removeAttribute("aria-busy");
  setVerdict("");
  document.querySelectorAll("#rule-list li div").forEach((el) => el.replaceChildren());
}

const resultBox = (rule) => $(`rule-${rule}`).closest("li").querySelector("div");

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
    button.addEventListener("click", () => {
      $("options").close();
      goToLine(error.line);
    });
    return button;
  });
  if (unchecked.length) items.push(line("p", "", `Cannot check: ${unchecked.join(", ")}`));
  if (!items.length) items.push(line("p", "passed", "\u2713 Passed"));
  resultBox(rule).replaceChildren(...items);
}

/** Check one rule and show the result. Returns whether it passed. */
async function checkRule(rule, sql, isStale) {
  let result;
  try {
    result = { unchecked: [], ...(await CHECKS[rule](sql)) };
  } catch (error) {
    result = { errors: [{ line: null, message: error.message }], unchecked: [] };
  }
  if (!isStale()) showResult(rule, result);
  return !result.errors.length && !result.unchecked.length;
}

/** Check the result, which is what will be run: names replaced, formatted and so on. */
async function validate() {
  clearTimeout(timer);
  run(); // Bring the result up to date with any typing still waiting.
  clearResults();
  const thisCheck = latestCheck;
  const isStale = () => thisCheck !== latestCheck;
  const rules = RULES.filter((rule) => $(`rule-${rule}`).checked);
  const sql = $("result").value;
  if ($("message").textContent && !sql.trim()) return setVerdict("Fix the error first", "failed");
  if (!sql.trim()) return setVerdict("No result to validate");
  if (!rules.length) return setVerdict("All rules are off");
  setVerdict("Checking\u2026");
  if (rules.includes("syntax")) {
    resultBox("syntax").textContent = isReady() ? "Checking\u2026" : "Getting the syntax checker ready\u2026";
  }
  $("validate").setAttribute("aria-busy", "true");
  const passed = await Promise.all(rules.map((rule) => checkRule(rule, sql, isStale))).finally(() => {
    if (!isStale()) $("validate").removeAttribute("aria-busy");
  });
  const allPassed = passed.every(Boolean);
  save();
  if (isStale()) return;
  setVerdict(`${passed.filter(Boolean).length} of ${rules.length} passed`, allPassed ? "passed" : "failed");
  if (!allPassed) openOptions("rules"); // Show what failed.
}

// The word list is 2 MB, so the page does not wait for it.
const tokenizer = import("./vendor/o200k_base.js").catch(() => null);

let latestRun = 0;

async function run() {
  const thisRun = ++latestRun;
  const sql = $("sql").value;
  const messages = [];
  let info = "";
  let result = "";

  save();

  try {
    const names = $("replaceNames").checked ? parseNames() : {};
    const replaced = replaceText(sql, names);
    result = mode() === "minify" ? minify(replaced.sql) : replaced.sql;
    if (sql && Object.keys(names).length) info = `Substituted: ${replaced.count}`;
    if (mode() === "format") {
      try {
        result = formatSql(result, $("keywordCase").value, Number($("tabWidth").value));
      } catch (error) {
        messages.push(`Could not format, so the layout is unchanged. ${error.message.split("\n")[0]}`);
      }
    }
    if ($("noSemicolon").checked) result = removeFinalSemicolon(result);
  } catch (error) {
    messages.push(error.message);
  }

  if (result !== $("result").value) clearResults();
  $("result").value = result;
  refreshSearch();
  $("message").textContent = messages.join(" | ");
  $("info").textContent = info;

  const countTokens = (await tokenizer)?.countTokens;
  if (thisRun !== latestRun) return;
  const count = (text) => countTokens?.(text, { disallowedSpecial: new Set() });
  $("inputStats").textContent = sql ? stats(sql, count(sql)) : "";
  $("outputStats").textContent = result ? stats(result, count(result)) : "";
  const title = countTokens
    ? "Counted with o200k_base. Other models count slightly differently."
    : "Token count unavailable";
  $("inputStats").title = $("outputStats").title = title;
}

/** The draggable line. It sets a size, as a percentage of the page, that style.css uses. */
const SPLITTERS = {
  // Width of the left side.
  split: {
    id: "splitter",
    initial: 50,
    keys: { ArrowLeft: -2, ArrowRight: 2 },
    sizeAt: ({ clientX }, { left, width }) => ((clientX - left) / width) * 100,
  },
};
const sizes = {};

function setSize(name, percent) {
  const splitter = $(SPLITTERS[name].id);
  const [min, max] = ["aria-valuemin", "aria-valuemax"].map((limit) => Number(splitter.getAttribute(limit)));
  sizes[name] = Math.min(max, Math.max(min, percent));
  document.querySelector("main").style.setProperty(`--${name}`, `${sizes[name]}%`);
  splitter.setAttribute("aria-valuenow", Math.round(sizes[name]));
}

function setupSplitter(name) {
  const { id, initial, keys, sizeAt } = SPLITTERS[name];
  const splitter = $(id);
  setSize(name, initial);
  splitter.addEventListener("pointerdown", (event) => {
    splitter.setPointerCapture(event.pointerId);
    splitter.classList.add("dragging");
  });
  splitter.addEventListener("pointermove", (event) => {
    if (!splitter.hasPointerCapture(event.pointerId)) return;
    setSize(name, sizeAt(event, document.querySelector("main").getBoundingClientRect()));
  });
  splitter.addEventListener("lostpointercapture", () => {
    splitter.classList.remove("dragging");
    save();
  });
  splitter.addEventListener("dblclick", () => {
    setSize(name, initial);
    save();
  });
  splitter.addEventListener("keydown", (event) => {
    const step = keys[event.key];
    if (!step) return;
    event.preventDefault();
    setSize(name, sizes[name] + step);
    save();
  });
}

const TABS = ["general", "format", "names", "rules"];

function showTab(tab) {
  for (const name of TABS) {
    const selected = name === tab;
    $(`tab-${name}`).setAttribute("aria-selected", selected);
    $(`tab-${name}`).tabIndex = selected ? 0 : -1;
    $(`pane-${name}`).hidden = !selected;
  }
}

function openOptions(tab) {
  if (tab) showTab(tab);
  if (!$("options").open) $("options").showModal();
}

function setupOptions() {
  const dialog = $("options");
  $("open-options").addEventListener("click", () => openOptions());
  $("verdict-button").addEventListener("click", () => openOptions("rules"));
  $("close-options").addEventListener("click", () => dialog.close());
  // A click on the backdrop lands on the dialog itself. A drag that only ends there does not count.
  let downOnBackdrop = false;
  dialog.addEventListener("pointerdown", (event) => (downOnBackdrop = event.target === dialog));
  dialog.addEventListener("click", (event) => downOnBackdrop && event.target === dialog && dialog.close());
  for (const tab of TABS) $(`tab-${tab}`).addEventListener("click", () => showTab(tab));
  dialog.querySelector("[role=tablist]").addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    const current = TABS.findIndex((tab) => $(`tab-${tab}`).getAttribute("aria-selected") === "true");
    const next = TABS[(current + step + TABS.length) % TABS.length];
    showTab(next);
    $(`tab-${next}`).focus();
  });
  $("reset-names").addEventListener("click", () => {
    $("names").focus();
    replaceAll($("names"), JSON.stringify(EXAMPLE_NAMES, null, 2));
    $("names").dispatchEvent(new Event("change"));
  });
}

function save() {
  const state = {
    sql: $("sql").value,
    names: $("names").value,
    mode: mode(),
    replaceNames: $("replaceNames").checked,
    highlight: $("highlight").checked,
    noSemicolon: $("noSemicolon").checked,
    keywordCase: $("keywordCase").value,
    tabWidth: $("tabWidth").value,
    ...sizes,
    word: $("word").value,
    rules: RULES.filter((rule) => $(`rule-${rule}`).checked),
    usesSyntaxCheck: isStarted(),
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
    $("highlight").checked = state.highlight ?? true;
    $("noSemicolon").checked = state.noSemicolon ?? false;
    showHighlight();
    for (const name in SPLITTERS) setSize(name, state[name] ?? SPLITTERS[name].initial);
    $("word").value = state.word ?? "";
    if (state.rules) for (const rule of RULES) $(`rule-${rule}`).checked = state.rules.includes(rule);
    $("word").disabled = !$("rule-word").checked;
    document.querySelector(`input[name=mode][value=${state.mode}]`).checked = true;
    if (state.usesSyntaxCheck) prepare(); // Have it ready before the first click on Validate.
  }
  if (!$("names").value.trim()) {
    // main.py offers the project's optional names.json; a website has none.
    const isLocal = ["127.0.0.1", "localhost"].includes(location.hostname);
    const response = isLocal ? await fetch("names.json").catch(() => null) : null;
    if (response?.ok) $("names").value = (await response.text()).trim();
    else if (!state) $("names").value = JSON.stringify(EXAMPLE_NAMES); // a first visit
  }
  $("names").value = formatJson($("names").value);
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
// Formatting while typing would fight the user, so wait for a paste or for leaving the box.
$("names").addEventListener("input", (event) => {
  if (event.inputType === "insertFromPaste") formatPastedNames();
});
$("names").addEventListener("change", () => {
  const text = formatJson($("names").value);
  if (text !== $("names").value) $("names").value = text;
  save();
});
document.querySelector("header").addEventListener("change", run);
for (const id of ["keywordCase", "tabWidth", "noSemicolon", "replaceNames"]) $(id).addEventListener("change", run);
$("replaceNames").addEventListener("change", clearResults);

$("pane-rules").addEventListener("input", () => {
  $("word").disabled = !$("rule-word").checked;
  clearResults();
  save();
});
$("pane-rules").addEventListener("submit", (event) => {
  event.preventDefault(); // Enter in the word box
  validate();
});
$("validate").addEventListener("click", validate);

/** Replace all the text in a box in a way that Ctrl+Z can undo. */
function replaceAll(box, text) {
  // For long text, Chrome takes a second with insertText and no time with insertHTML.
  const html = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  box.select();
  document.execCommand("insertHTML", false, html);
  if (box.value === text) return;
  box.select();
  document.execCommand("insertText", false, text);
}

$("paste").addEventListener("click", async () => {
  const box = $("sql");
  let text = null;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    // The browser or the user said no; the query is selected, ready for Ctrl+V.
    $("paste").textContent = "Press Ctrl+V";
    setTimeout(() => ($("paste").textContent = "Paste"), 1500);
  }
  if (text === "") return;
  box.focus();
  box.select();
  if (text === null) return;
  replaceAll(box, text.replace(/\r\n?/g, "\n"));
  box.setSelectionRange(0, 0);
  box.scrollTop = 0;
  run();
});

$("clear").addEventListener("click", () => {
  $("sql").focus();
  $("sql").select();
  document.execCommand("delete"); // Unlike setting the value, Ctrl+Z can undo this.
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

const highlighters = ["sql", "result"].map((id) => highlightBox($(id)));
const refreshSearch = setupSearch($("result"), $("find"), $("findCount"));
const showHighlight = () =>
  highlighters.forEach((setLines) => setLines($("highlight").checked ? highlightLines : plainLines));
$("highlight").addEventListener("change", () => {
  showHighlight();
  save();
});
showHighlight();
setupTheme();
setupMessage();
setupFullscreen();
for (const name in SPLITTERS) setupSplitter(name);
setupOptions();
setupTour($("help-button"));
restore().finally(run);

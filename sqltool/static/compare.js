const COMPARE_KEY = "snowflake-sql-tool-compare";
const SIDES = ["left", "right"];
let hunks = [];
let latestRun = 0;

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

const lineText = (line) => line.map(([text]) => text).join("");

/** Make one side of a hunk match the other, and write that side back to its box. */
function merge(index, from, to) {
  $(to).value = hunks
    .flatMap((hunk, i) => hunk[i === index ? from : to])
    .map(lineText)
    .join("\n");
  run();
}

function mergeButton(index, from, to) {
  const toRight = to === "right";
  const button = element("button", from, toRight ? "→" : "←");
  button.type = "button";
  button.title = toRight ? "Copy to second query" : "Copy to first query";
  button.setAttribute("aria-label", button.title);
  button.addEventListener("click", () => merge(index, from, to));
  return button;
}

function codeCell(side, hunk, row) {
  const line = hunk[side][row];
  const cell = element("div", `code ${line ? (hunk.equal ? "" : side) : "absent"}`);
  for (const [text, changed] of line ?? []) cell.append(changed ? element("mark", "", text) : text);
  return cell;
}

function render() {
  const fragment = document.createDocumentFragment();
  const numbers = { left: 0, right: 0 };
  const number = (side, hunk, row) => element("div", "number", hunk[side][row] ? ++numbers[side] : "");
  hunks.forEach((hunk, index) => {
    for (let row = 0; row < Math.max(hunk.left.length, hunk.right.length); row++) {
      const gutter = element("div", "gutter");
      if (!hunk.equal && row === 0) {
        gutter.append(mergeButton(index, "right", "left"), mergeButton(index, "left", "right"));
      }
      fragment.append(
        number("left", hunk, row), codeCell("left", hunk, row), gutter,
        number("right", hunk, row), codeCell("right", hunk, row),
      );
    }
  });
  $("diff").replaceChildren(fragment);
}

async function run() {
  const thisRun = ++latestRun;
  const isStale = () => thisRun !== latestRun;
  const messages = [];
  save();

  const texts = SIDES.map((side) => {
    const sql = $(side).value;
    if (!$("format").checked || !sql.trim()) return sql;
    try {
      return formatSql(sql, "upper", 4);
    } catch (error) {
      const name = side === "left" ? "first" : "second";
      messages.push(`Could not format the ${name} query, so it is compared as written. ${error.message.split("\n")[0]}`);
      return sql;
    }
  });

  let summary = "";
  try {
    const result = await api("diff", { left: texts[0], right: texts[1] });
    if (isStale()) return;
    hunks = result;
    const count = hunks.filter((hunk) => !hunk.equal).length;
    if (texts.some(Boolean)) summary = count ? `${count} ${count === 1 ? "change" : "changes"}` : "No differences";
  } catch (error) {
    if (isStale()) return;
    hunks = [];
    messages.push(error.message);
  }
  render();
  $("summary").textContent = summary;
  $("message").textContent = messages.join(" | ");

  const originals = SIDES.map((side) => $(side).value);
  const { counts } = await api("tokens", { texts: originals }).catch(() => ({}));
  if (isStale()) return;
  SIDES.forEach((side, i) => ($(`${side}Stats`).textContent = originals[i] ? stats(originals[i], counts?.[i]) : ""));
}

function save() {
  const state = { left: $("left").value, right: $("right").value, format: $("format").checked, wrap: $("wrap").checked };
  try {
    localStorage.setItem(COMPARE_KEY, JSON.stringify(state));
  } catch {
    // Storage is full or blocked; the page still works without it.
  }
}

function applyWrap() {
  $("diff").classList.toggle("nowrap", !$("wrap").checked);
}

try {
  const state = JSON.parse(localStorage.getItem(COMPARE_KEY));
  if (state) {
    for (const side of SIDES) $(side).value = state[side];
    for (const option of ["format", "wrap"]) $(option).checked = state[option];
  }
} catch {
  // Ignore unreadable saved state.
}

let timer;
for (const side of SIDES) {
  $(side).addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(run, 200);
  });
}
$("format").addEventListener("change", run);
$("wrap").addEventListener("change", () => {
  applyWrap();
  save();
});

let loadInto = "left";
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

$("fullscreen").addEventListener("click", () =>
  document.fullscreenElement ? document.exitFullscreen() : $("differences").requestFullscreen(),
);
document.addEventListener("fullscreenchange", () => {
  $("fullscreen").textContent = document.fullscreenElement ? "Exit full screen" : "Full screen";
});

applyWrap();
run();

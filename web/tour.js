/** A short guided tour: it lights up one part of the page at a time, with a note. */

const STEPS = [
  { target: ".input", title: "Query", text: "Put your SQL here. Type it, Paste it or Load a file." },
  { target: ".modes", title: "Pick a style", text: "Format makes it neat. Minify makes it short. No-Format leaves it." },
  { target: ".output", title: "Result", text: "The new SQL shows here. Click Copy to take it." },
  { target: ".bar-toggle", title: "Substitute", text: "Tick to swap in your values. Untick to leave the SQL as it is. Set them in Options." },
  { target: "#find", title: "Find", text: "Type a word to see where it is." },
  { target: "#validate", title: "Validate", text: "Checks the result. \u2713 is good. \u2717 means fix something." },
  { target: "#open-options", title: "Options", text: "Change how it looks, set your substitutions, and pick the checks." },
  { target: "#help-button", title: "That's it!", text: "Click ? to see this again. Nothing leaves your computer." },
];

const GAP = 10; // between the lit part and the note

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

export function setupTour(button) {
  const layer = make("div", "tour-layer"); // stops clicks on the page during the tour
  const spot = make("div", "tour-spot");
  layer.append(spot);
  const note = make("div", "tour-note");
  note.setAttribute("role", "dialog");
  note.setAttribute("aria-modal", "true");
  note.setAttribute("aria-labelledby", "tour-title");
  const title = make("h2");
  title.id = "tour-title";
  const text = make("p");
  const count = make("span", "tour-count");
  const skip = make("button", "tour-skip", "Skip");
  const back = make("button", "", "Back");
  const next = make("button", "tour-next", "Next");
  for (const b of [skip, back, next]) b.type = "button";
  const actions = make("div", "tour-actions");
  actions.append(count, skip, back, next);
  note.append(title, text, actions);

  let step = -1;

  function place() {
    const target = document.querySelector(STEPS[step].target);
    const box = target.getBoundingClientRect();
    const pad = 4;
    Object.assign(spot.style, {
      top: `${box.top - pad}px`,
      left: `${box.left - pad}px`,
      width: `${box.width + pad * 2}px`,
      height: `${box.height + pad * 2}px`,
    });
    // Below the part if there is room, else above it, else inside it at the top.
    const { offsetWidth: w, offsetHeight: h } = note;
    let top = box.bottom + GAP;
    if (top + h > innerHeight - 8) top = box.top - GAP - h;
    if (top < 8) top = Math.max(8, box.top + 16);
    const left = Math.min(Math.max(8, box.left + box.width / 2 - w / 2), innerWidth - w - 8);
    Object.assign(note.style, { top: `${top}px`, left: `${left}px` });
  }

  function show(n) {
    step = n;
    const { target, title: heading, text: words } = STEPS[step];
    document.querySelector(target).scrollIntoView({ block: "nearest" });
    title.textContent = heading;
    text.textContent = words;
    count.textContent = `${step + 1} of ${STEPS.length}`;
    back.hidden = step === 0;
    skip.hidden = step === STEPS.length - 1;
    next.textContent = step === STEPS.length - 1 ? "Done" : "Next";
    place();
    next.focus();
  }

  function start() {
    document.body.append(layer, note);
    addEventListener("resize", place);
    addEventListener("scroll", place, true);
    document.addEventListener("keydown", onKey, true);
    show(0);
  }

  function end() {
    layer.remove();
    note.remove();
    removeEventListener("resize", place);
    removeEventListener("scroll", place, true);
    document.removeEventListener("keydown", onKey, true);
    step = -1;
    button.focus();
  }

  const go = (by) => (step + by >= STEPS.length ? end() : step + by >= 0 && show(step + by));

  function onKey(event) {
    const actionsFor = { Escape: end, ArrowRight: () => go(1), ArrowLeft: () => go(-1) };
    if (event.key === "Tab") {
      // Keep the keyboard inside the note.
      const buttons = [...note.querySelectorAll("button:not([hidden])")];
      const at = buttons.indexOf(document.activeElement);
      buttons.at((at + (event.shiftKey ? -1 : 1)) % buttons.length).focus();
    } else if (!actionsFor[event.key]) {
      return;
    } else {
      actionsFor[event.key]();
    }
    event.preventDefault();
    event.stopPropagation();
  }

  next.addEventListener("click", () => go(1));
  back.addEventListener("click", () => go(-1));
  skip.addEventListener("click", end);
  button.addEventListener("click", () => (step < 0 ? start() : end()));
}

// The Find box of the result: marks every match behind the text and steps through them.
import { markLines } from "./sqltext.js";

/** Search the text of a box inside <div class="editor">. Returns a function to call when the text changes. */
export function setupSearch(box, input, counter) {
  const layer = box.parentElement.querySelector(".marks");
  let count = 0;
  let current = 0; // the match that Enter moved to

  const follow = () => {
    layer.scrollTop = box.scrollTop;
  };
  const show = (scroll) => {
    layer.querySelectorAll("mark.current").forEach((mark) => mark.classList.remove("current"));
    const marks = layer.querySelectorAll(`mark[data-i="${current}"]`);
    marks.forEach((mark) => mark.classList.add("current"));
    counter.textContent = input.value ? (count ? `${current + 1} of ${count}` : "No matches") : "";
    if (scroll && marks.length) {
      const top = marks[0].getBoundingClientRect().top - layer.getBoundingClientRect().top + layer.scrollTop;
      box.scrollTop = top - box.clientHeight / 2; // The scroll event brings the layers along.
    }
  };
  const paint = (scroll) => {
    if (!input.value) {
      count = 0;
      layer.replaceChildren(); // Nothing to mark costs nothing.
    } else {
      const found = markLines(box.value, input.value);
      count = found.count;
      layer.innerHTML = found.lines.map((line) => `<div>${line || "<br>"}</div>`).join("");
    }
    current = Math.min(current, Math.max(count - 1, 0));
    follow();
    show(scroll);
  };

  input.addEventListener("input", () => {
    current = 0;
    paint(true);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && input.value) {
      input.value = "";
      paint(false);
    }
    if (event.key !== "Enter" || !count) return;
    event.preventDefault();
    current = (current + (event.shiftKey ? -1 : 1) + count) % count;
    show(true);
  });
  box.addEventListener("scroll", follow);
  box.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "f") return;
    event.preventDefault(); // In the result, Ctrl+F means this box rather than the browser's.
    input.focus();
    input.select();
  });
  new ResizeObserver(follow).observe(box);
  return () => paint(false);
}

// One press starts once, as in the app (src/ds/one-press.ts): the editor's Render, Export, Finish, Upscale, Generate and Try again
// buttons start real work, so the second half of a double click and a held Enter are dropped. A button is known by its words, as the
// panel is redrawn between the two halves.
export const ONCE_MS = 600;
const DOUBLE_MS = 900;
const STARTS = /^\s*(Render|Export|Finish|Upscale|Generate|Try again)\b/;

const button = (target) => target?.closest?.("button") ?? null;
const words = (target) => { const text = button(target)?.textContent ?? ""; return STARTS.test(text) ? text.trim() : null; };
const drop = (event) => { event.preventDefault(); event.stopImmediatePropagation(); };

export function once() {
  let last;
  return {
    click(event) {
      // The editor's own menu clicks a hidden button for the person: that is not a second press.
      if (!event.detail) return;
      const name = words(event.target), { clientX: x = 0, clientY: y = 0 } = event;
      // The export dialog's button has the words of the one that opened it, in another place: that is a wanted press.
      const near = last && Math.abs(last.x - x) < 24 && Math.abs(last.y - y) < 24;
      if (name && last && event.timeStamp - last.at < (event.detail > 1 ? DOUBLE_MS : ONCE_MS)
        && ((near && last.name === name) || event.detail > 1)) { last.at = event.timeStamp; return drop(event); }
      last = { name, x, y, at: event.timeStamp };
    },
    keydown(event) {
      if (event.key === "Enter" && event.repeat && words(event.target)) drop(event);
    },
  };
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  const guard = once();
  window.addEventListener("click", guard.click, true);
  window.addEventListener("keydown", guard.keydown, true);
}

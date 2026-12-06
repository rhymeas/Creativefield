// CreativeField: descriptions and how-tos sit behind an "i" (user 2026-11-30: "descriptions and how-tos always behind an
// i icon at the right of the box, never as an open wall of text, everywhere in the editor, consistently").
//   - Every description paragraph in the editor (p.hint, p.help, the colour card's long description, the interpreter's
//     line) is folded away; its box gets one "i" at the right end of its heading (or its top right corner when it has
//     none). Hovering, focusing or clicking the "i" shows the box's descriptions in a small bubble; a click keeps it
//     open until the pointer leaves, Escape or a click elsewhere.
//   - A paragraph with a button, link or field in it stays as it is: folding it would hide what it does. So does a
//     status line (aria-live): a result or an error is news.
//   - The editor redraws its panels often; a watcher folds what each redraw brings, once per frame.
// States of a description: shown (before folding, or interactive) -> folded with an "i" -> shown in the bubble.

import { observeDom } from "./cf-util.js";

const SELECTOR = "p.hint, p.help, p.cf-colour-preview, p.cf-says";
const BOX = ".section, .cf-card, .cf-group, dialog, [popover], .cf-viewer, .bubble, .cf-bubble";
const HEAD = ":scope > h2, :scope > h3, :scope > summary, :scope > .panel-head, :scope > .keys-head, :scope > header, :scope > .cf-card-head";

/** Whether a paragraph is a description to fold: words, and nothing to click or type in it. Pure on the element. */
// A status line (aria-live, role=status: a writer's result, an error) is news, not a description: it stays in view.
export const foldable = (p) => Boolean(p.textContent.trim()) && !p.querySelector("button, a, input, select, textarea, label")
  && !p.closest('[aria-live], [role="status"]');

let bubble = null, pinned = null;

function texts(box) {
  return [...box.querySelectorAll(".cf-hint-folded")].filter((p) => p.closest(BOX) === box).map((p) => p.textContent.trim()).filter(Boolean);
}

function show(button, box) {
  const lines = texts(box);
  if (!lines.length) return hide();
  bubble ||= Object.assign(document.createElement("div"), { className: "cf-hint-bubble", role: "tooltip" });
  bubble.replaceChildren(...lines.map((line) => Object.assign(document.createElement("p"), { textContent: line })));
  (button.closest("dialog, [popover]") || document.body).append(bubble);   // above a modal dialog too
  const at = button.getBoundingClientRect();
  bubble.style.left = "0px";
  bubble.style.top = "0px";
  const w = bubble.offsetWidth, h = bubble.offsetHeight;
  const left = Math.max(8, Math.min(at.right - w, window.innerWidth - w - 8));
  const below = at.bottom + 6 + h < window.innerHeight - 8;
  bubble.style.left = left + "px";
  bubble.style.top = (below ? at.bottom + 6 : Math.max(8, at.top - 6 - h)) + "px";
  button.setAttribute("aria-expanded", "true");
}

function hide() {
  bubble?.remove();
  pinned = null;
  for (const b of document.querySelectorAll('.cf-info[aria-expanded="true"]')) b.setAttribute("aria-expanded", "false");
}

function attach(box) {
  if (box.querySelector(":scope > .cf-info, :scope > * > .cf-info")) return;
  const head = box.querySelector(HEAD);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "cf-info" + (head ? "" : " corner");
  button.textContent = "i";
  button.setAttribute("aria-label", "What this does");
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("pointerenter", () => show(button, box));
  button.addEventListener("pointerleave", () => { if (pinned !== button) hide(); });
  button.addEventListener("focus", () => show(button, box));
  button.addEventListener("blur", () => { if (pinned !== button) hide(); });
  button.addEventListener("pointerdown", (event) => event.stopPropagation());   // not a drag of the box's head
  button.addEventListener("click", (event) => {
    event.preventDefault();   // inside a summary: not a fold of its details
    event.stopPropagation();
    if (pinned === button) return hide();
    show(button, box);
    pinned = button;
  });
  // At the heading's right end: after the buttons that already sit there, else pushed right.
  if (head && [...head.children].some((el) => el.matches("button, select, .label-tool"))) button.classList.add("after");
  if (head) head.append(button);
  else {
    box.classList.add("cf-has-info");
    box.append(button);
  }
}

function fold(records) {
  let targets;
  if (!records || !records.length) {
    targets = document.querySelectorAll(SELECTOR);
  } else {
    targets = [];
    for (const r of records) {
      for (const node of r.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.classList.contains("cf-info") || node.classList.contains("cf-hint-bubble")) continue;
        if (node.matches?.(SELECTOR)) targets.push(node);
        if (node.firstElementChild) targets.push(...node.querySelectorAll(SELECTOR));
      }
    }
  }
  for (const p of targets) {
    if (p.classList.contains("cf-hint-folded") || p.closest(".cf-hint-bubble") || !foldable(p)) continue;
    const box = p.closest(BOX) || p.parentElement;
    if (!box) continue;
    p.classList.add("cf-hint-folded");
    attach(box);
  }
}

if (typeof document !== "undefined" && !globalThis.__cfHints) {
  observeDom("__cfHints", fold);
  document.addEventListener("pointerdown", (event) => { if (pinned && !event.target.closest(".cf-info, .cf-hint-bubble")) hide(); }, true);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && bubble?.isConnected) hide(); });
}

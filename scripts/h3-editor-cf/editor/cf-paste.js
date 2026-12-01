// CreativeField: point at a picture box and press Ctrl+V (user 2026-11-30: "easy hover with the mouse over the frame
// boxes and just Ctrl+V paste"). Every place the editor takes a dropped picture (dropTarget: first and last frames, and
// the others) also takes a pasted one while the pointer is over it, with the same handling as a drop. Typing fields keep
// their own paste (What happens adds a pasted picture as a reference, cf-mentions.js).
// States of a box: not pointed at -> pointed at (a Ctrl+V with a picture lands here) -> lit briefly as it takes it.

const handlers = new WeakMap();
let hovered = null;

/** A file the editor takes as a picture: PNG, JPEG or WebP, and not empty (2026-11-30: an empty file was taken as a
 *  reference's picture and left it blank). The one check for every drop, paste and Replace. Pure. */
export const isPicture = (f) => /^image\/(png|jpeg|webp)$/.test(f?.type || "") && f.size > 0;

/** The first picture among the files of a paste or drop, or null. Pure, for the tests. */
export const pictureOf = (files) => [...(files || [])].find(isPicture) || null;

/** Called by the editor's dropTarget for each box: the same `take(file)` serves a paste. */
export function hoverPaste(element, take) {
  if (!element || handlers.has(element)) return;
  handlers.set(element, take);
  element.addEventListener("pointerenter", () => { hovered = element; });
  element.addEventListener("pointerleave", () => { if (hovered === element) hovered = null; });
  if (element.title && !/Ctrl\+V/.test(element.title)) element.title += ", or point at it and paste one with Ctrl+V";
}

function onPaste(event) {
  if (!hovered || !hovered.isConnected) return;
  if (event.target?.closest?.("input, textarea, select, [contenteditable]")) return;
  const file = pictureOf(event.clipboardData?.files);
  if (!file) return;
  event.preventDefault();
  const box = hovered;
  box.classList.add("drop-hot");
  setTimeout(() => box.classList.remove("drop-hot"), 700);
  handlers.get(box)?.(file);
}

if (typeof document !== "undefined" && !globalThis.__cfHoverPaste) {
  globalThis.__cfHoverPaste = true;
  document.addEventListener("paste", onPaste);
}

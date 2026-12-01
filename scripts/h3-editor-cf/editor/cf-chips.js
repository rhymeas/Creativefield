// CreativeField: rows of choice chips fill their width (user 2026-11-30: "the tags should arrange themselves by length so
// the full width is used and at least three fit side by side").
//   - Every chip row (.cf-frame-models: the colour card's rules, models, kinds) is packed longest first: each chip goes
//     into the first row it still fits in, so short chips fill the gaps long ones leave. Only the order on screen
//     changes (CSS order); the buttons, their order for the keyboard and what they do stay as they are.
//   - The theme lets the chips of a row grow to its full width, so no row ends ragged.
//   - A row is packed again when its width changes (panel resized) or its chips change.

const ROWS = ".cf-frame-models";

/** The order (an index per chip) that packs chips of `widths` into rows `room` wide with `gap` between them: longest
 *  first, each into the first row with space, rows kept in the order they were opened. Pure. */
export function pack(widths, room, gap = 4) {
  const rows = [];
  const byLength = widths.map((w, i) => [w, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [w, i] of byLength) {
    const row = rows.find((r) => r.used + gap + w <= room);
    if (row) { row.used += gap + w; row.items.push(i); }
    else rows.push({ used: w, items: [i] });
  }
  const order = new Array(widths.length);
  let n = 0;
  for (const row of rows) for (const i of row.items.sort((a, b) => a - b)) order[i] = n++;
  return order;
}

const watched = new WeakSet();
let sizes = null;

function arrange(row) {
  const chips = [...row.children].filter((el) => el.tagName === "BUTTON");
  if (chips.length < 3 || !row.clientWidth) return;
  row.classList.add("cf-chips-measure");   // natural widths, before growing to fill
  const widths = chips.map((el) => Math.ceil(el.getBoundingClientRect().width));
  row.classList.remove("cf-chips-measure");
  const gap = parseFloat(getComputedStyle(row).columnGap) || 4;
  pack(widths, row.clientWidth, gap).forEach((at, i) => { chips[i].style.order = String(at); });
}

function scan() {
  scheduled = false;
  // Only rows not seen before: the editor draws a row anew when its chips change, and the size watch packs a row again
  // when it gets wider or narrower (its first report comes right away).
  for (const row of document.querySelectorAll(ROWS)) {
    if (watched.has(row)) continue;
    watched.add(row);
    sizes ||= new ResizeObserver((entries) => entries.forEach((e) => arrange(e.target)));
    sizes.observe(row);
    arrange(row);   // at once too: the size watch reports with the next frame, which a background tab never draws
  }
}

let scheduled = false;
function soon() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(scan);
}

if (typeof document !== "undefined" && !globalThis.__cfChips) {
  globalThis.__cfChips = true;
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true });
  soon();
}

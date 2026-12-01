// CreativeField: the Effects panel's own tools (user 2026-11-30: "effects panel subpanels need to be able to collapse
// too. and ... a search icon under effects and it expands to the left on hover").
//   - Each group name (Dissolve, Motion, Social transitions, ...) folds its tiles away and back. Groups start folded
//     (user 2026-11-30: "effects by default collapsed"); the ones opened are kept open.
//   - A search icon at the right of the Effects head opens to the left into a field on hover or focus. Typing shows the
//     tiles whose name or description holds the words, hides empty groups and opens folded ones while searching.
//     Escape or an empty field shows everything again.
// States of a group: folded (the start) <-> open; while a search runs, every group with a match shows open.

const KEY = "h3take.cf.effects.open";
const SEARCH = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>';

const opened = () => {
  try { return new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch (_) { return new Set(); }
};
const keep = (set) => {
  try { localStorage.setItem(KEY, JSON.stringify([...set])); } catch (_) { /* fine */ }
};

/** The groups of the panel: each name with the tiles that follow it. */
function groups(list) {
  const out = [];
  for (const child of list.children) {
    if (child.classList.contains("cf-fx-group")) out.push({ head: child, tiles: [] });
    else if (out.length && child.classList.contains("cf-fx-tile")) out.at(-1).tiles.push(child);
  }
  return out;
}

/** Which tiles a search shows: every word must be in the tile's name or description. Pure, for the tests. */
export function matches(text, words) {
  const hay = String(text || "").toLowerCase();
  return String(words || "").toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

function show(list, words) {
  const open = opened();
  for (const { head, tiles } of groups(list)) {
    let any = false;
    for (const tile of tiles) {
      const hit = !words || matches(tile.textContent + " " + (tile.title || ""), words);
      tile.hidden = !hit || (!words && !open.has(head.dataset.group));
      any = any || hit;
    }
    head.hidden = Boolean(words) && !any;
    head.setAttribute("aria-expanded", String(Boolean(words) || open.has(head.dataset.group)));
  }
}

function foldable(list) {
  for (const { head } of groups(list)) {
    if (head.dataset.group) continue;
    head.dataset.group = head.textContent.trim();
    head.classList.add("cf-fx-fold-group");
    head.setAttribute("role", "button");
    head.tabIndex = 0;
    const flip = () => {
      const open = opened();
      if (open.has(head.dataset.group)) open.delete(head.dataset.group);
      else open.add(head.dataset.group);
      keep(open);
      show(list, list.dataset.cfSearch || "");
    };
    head.addEventListener("click", flip);
    head.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      flip();
    });
  }
}

function searchBox(list) {
  const head = list.previousElementSibling;
  if (!head || !head.classList.contains("cf-fx-head") || head.querySelector(".cf-fx-search")) return;
  const box = document.createElement("label");
  box.className = "cf-fx-search";
  box.title = "Search effects";
  const icon = document.createElement("span");
  icon.className = "cf-fx-search-icon";
  icon.innerHTML = SEARCH;
  const input = document.createElement("input");
  input.type = "search";
  input.placeholder = "Search effects";
  input.setAttribute("aria-label", "Search effects");
  const run = () => {
    list.dataset.cfSearch = input.value.trim();
    box.classList.toggle("on", Boolean(input.value));
    if (input.value && list.hidden) list.hidden = false;   // a search opens the panel
    show(list, list.dataset.cfSearch);
  };
  input.addEventListener("input", run);
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();   // the editor's keys (C, G, S...) do not fire while typing here
    if (event.key === "Escape") {
      input.value = "";
      run();
      input.blur();
    }
  });
  box.append(input, icon);
  head.append(box);
}

/** Make the Effects panel's groups fold and give it a search. Safe to call again. */
export function enhance() {
  const list = document.getElementById("cfEffects");
  if (!list) return false;
  foldable(list);
  searchBox(list);
  show(list, list.dataset.cfSearch || "");
  return true;
}

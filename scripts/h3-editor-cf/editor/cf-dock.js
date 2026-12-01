// CreativeField: side panel sections as their own rounded boxes, movable between the left and the right panel, stacked
// into tabs, and sized by hand (user 2026-11-30: "rounded boxes", "drag and move effects panel over to the right side
// panel", "capability to move boxes into tabs when drag and dropped on top of each other", "drag height of the boxes").
//   - Clips, References and Effects are each a box (section.cf-card) made from the editor's own elements, which keep
//     their ids and listeners.
//   - Drag a box by its head, its buttons included (a press that does not move stays a click; a drag starts after 6 px).
//     Between two boxes (a line shows where) it is placed there; onto the middle of a box (that box is outlined) the two
//     become one box with tabs. Drag a tab out to take that box out again; a group left with one box ends.
//   - While dragging (user 2026-11-30: "I don't see where they are dropped"), the box's name follows the pointer, the
//     panel it would land in is outlined, and the line or the tab outline says where in it.
//   - A group of tabs moves whole by the grip at the right of its tabs (user 2026-11-30); dropped onto another box, the
//     two join into one group.
//   - On the right a box can also sit between the panel's own sections (user 2026-11-30: "move Effects and References
//     between Shot and Dialogue"): it keeps the section's name (anchors) and goes back next to it each time the panel
//     is drawn again; where that section is not shown it waits at the end of the right panel.
//   - The grip on a box's lower edge sets its height; a double-click gives it its usual height back.
//   - Every box folds to its head by its name (user 2026-11-30: References could not be folded): Clips and References
//     here, Effects by its own fold button (cf-effects.js).
//   - The right panel's own content scrolls above the boxes docked there. Everything is kept per browser.
// States of a box: alone or a tab in a group; in the left or the right panel; usual or chosen height.

import { nameOf as sectionName } from "./cf-sections.js";   // a section's name, as its folding keeps it

const KEY = "h3take.cf.dock";
const CARDS = [
  { id: "clips", name: "Clips", parts: () => [document.querySelector("aside.bin > .panel-head:not(.cast-head):not(.cf-fx-head)"), document.getElementById("clips")] },
  { id: "refs", name: "References", parts: () => [document.querySelector("aside.bin .cast-head"), document.getElementById("castMenu"), document.getElementById("cast")] },
  { id: "effects", name: "Effects", parts: () => [document.querySelector(".cf-fx-head"), document.getElementById("cfEffects")] },
];
const nameOf = (id) => CARDS.find((c) => c.id === id)?.name || id;

// ---- the arrangement (pure, tested) ------------------------------------------------------------------------------
// A side is a list of entries: a box id, or a list of ids (a group of tabs). active names each group's open tab by its
// first id; heights holds chosen heights by the entry's first id.

/** Where the boxes go: the kept places, with unknown ids dropped, every box once, a group of one a box again, and any
 *  box not named in its usual left place. */
export function arrangement(kept, ids = CARDS.map((c) => c.id)) {
  const seen = new Set();
  const side = (list) => (Array.isArray(list) ? list : []).map((entry) => {
    const members = (Array.isArray(entry) ? entry : [entry]).filter((id) => ids.includes(id) && !seen.has(id));
    members.forEach((id) => seen.add(id));
    return members.length > 1 ? members : members[0];
  }).filter(Boolean);
  const left = side(kept?.left), right = side(kept?.right);
  for (const id of ids) if (!seen.has(id)) left.splice(Math.min(ids.indexOf(id), left.length), 0, id);
  // anchors: a right entry's first id -> { section, before }, the panel section it sits next to.
  const firsts = new Set(right.map((e) => (Array.isArray(e) ? e[0] : e)));
  const anchors = Object.fromEntries(Object.entries(kept?.anchors || {}).filter(([id, a]) => firsts.has(id) && a && typeof a.section === "string"));
  const folded = Object.fromEntries(Object.entries(kept?.folded || {}).filter(([id, on]) => ids.includes(id) && on === true));
  return { left, right, active: { ...(kept?.active || {}) }, heights: { ...(kept?.heights || {}) }, anchors, folded };
}

/** The arrangement after box `id` is dropped: into `side` before entry index `at`, or (with `stack`) onto that entry. */
export function moveBox(layout, id, side, at, stack = false) {
  const out = { ...layout, left: [], right: [], active: { ...layout.active } };
  let target = (layout[side] || [])[at];
  if (target === id && !stack) target = (layout[side] || [])[at + 1];   // dropped next to its own place
  for (const name of ["left", "right"]) {
    for (const entry of layout[name]) {
      const members = (Array.isArray(entry) ? entry : [entry]).filter((m) => m !== id);
      if (members.length) out[name].push(members.length > 1 ? members : members[0]);
      if (entry === target) target = members.length > 1 ? members : members[0];   // the target, without the moved box
    }
  }
  const list = out[side];
  const index = target === undefined ? list.length : list.indexOf(target);
  if (stack && target !== undefined && index >= 0) {
    const group = [...(Array.isArray(target) ? target : [target]), id];
    list[index] = group;
    out.active[group[0]] = id;
  } else list.splice(index < 0 ? list.length : index, 0, id);
  return arrangement(out);
}

/** Move the whole group that `key` opens (its first box) to `side` before entry `at`, or onto it (`stack`) to join
 *  the two into one group. Pure. */
export function moveGroup(layout, key, side, at, stack = false) {
  const whole = [...layout.left, ...layout.right].find((e) => Array.isArray(e) && e[0] === key);
  if (!whole) return moveBox(layout, key, side, at, stack);
  const out = { ...layout, left: [], right: [], active: { ...layout.active } };
  let target = (layout[side] || [])[at];
  if (target === whole && !stack) target = (layout[side] || [])[at + 1];
  for (const name of ["left", "right"]) for (const entry of layout[name]) if (entry !== whole) out[name].push(entry);
  const list = out[side];
  const index = target === undefined || target === whole ? -1 : list.indexOf(target);
  if (stack && index >= 0) {
    const joined = [...(Array.isArray(target) ? target : [target]), ...whole];
    list[index] = joined;
    out.active[joined[0]] = layout.active[key] || key;
  } else list.splice(index < 0 ? list.length : index, 0, whole);
  return arrangement(out);
}

// ---- the page ----------------------------------------------------------------------------------------------------

let layout = null;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (_) { return {}; } };
const write = () => { try { localStorage.setItem(KEY, JSON.stringify(layout)); } catch (_) { /* this visit only */ } };
const bin = () => document.querySelector("aside.bin");
// The boxes and groups by id: a box sitting between the right panel's sections is taken out of the page each time
// the editor draws that panel again, so the page cannot be asked for it.
const cards = new Map(), groups = new Map();
const cardOf = (id) => cards.get(id) || document.querySelector('.cf-card[data-card="' + id + '"]');
const groupOf = (key) => groups.get(key) || document.querySelector('.cf-group[data-group="' + key + '"]');
const sections = () => [...document.querySelectorAll("#inspBody > section.section, #inspBody > details.section")];
const titled = (el) => { const head = el.querySelector(":scope > h3, :scope > summary"); return head ? sectionName(head) : ""; };
const firstOf = (entry) => (Array.isArray(entry) ? entry[0] : entry);

function dock() {
  let box = document.getElementById("cfDockRight");
  if (!box) {
    box = document.createElement("div");
    box.id = "cfDockRight";
    box.className = "cf-dock";
    document.getElementById("inspector")?.append(box);
  }
  return box;
}
const holder = (side) => (side === "left" ? bin() : dock());

/** Wrap each section in its box (once) and lay the boxes out as kept. */
function build() {
  const left = bin();
  if (!left || !document.querySelector(".cf-fx-head")) return false;
  left.classList.add("cf-carded");
  for (const card of CARDS) {
    if (cardOf(card.id)) continue;
    const parts = card.parts().filter(Boolean);
    if (!parts.length) continue;
    const box = document.createElement("section");
    box.className = "cf-card";
    box.dataset.card = card.id;
    box.setAttribute("aria-label", card.name);
    parts[0].before(box);
    box.append(...parts);
    cards.set(card.id, box);
    grab(box.firstElementChild, card.id);
    if (card.id !== "effects") foldButton(box, card.id);
  }
  layout = arrangement(read());
  place();
  // Each time the right panel is drawn again, the boxes between its sections go back next to them.
  const body = document.getElementById("inspBody");
  if (body) new MutationObserver((records) => {
    const ours = (n) => n.nodeType === 1 && (n.classList.contains("cf-card") || n.classList.contains("cf-group"));
    if (records.some((r) => [...r.addedNodes].some((n) => !ours(n)))) place();
  }).observe(body, { childList: true });
  return true;
}

/** Put every box where the layout says: alone, or as a tab in a group; with its chosen height. */
function place() {
  const files = bin().querySelector(":scope > input") || null;   // the hidden file inputs stay last on the left
  for (const old of groups.values()) old.dataset.stale = "1";
  const shown = new Map(sections().map((el) => [titled(el), el]));
  const last = new Map();   // the box last put after a section, so several keep their order
  for (const side of ["left", "right"]) {
    const into = holder(side);
    for (const entry of layout[side]) {
      let el;
      if (Array.isArray(entry)) {
        el = group(entry);
      } else {
        el = cardOf(entry);
        el.classList.remove("cf-tab-member");
        el.hidden = false;
      }
      const anchor = side === "right" ? layout.anchors?.[firstOf(entry)] : null;
      const next = anchor && shown.get(anchor.section);
      if (next && anchor.before) next.before(el);
      else if (next) {
        (last.get(anchor.section) || next).after(el);
        last.set(anchor.section, el);
      } else into.insertBefore(el, side === "left" ? files : null);
      height(el, firstOf(entry));
    }
  }
  for (const [key, old] of groups) if (old.dataset.stale === "1") { old.remove(); groups.delete(key); }
  for (const [id, box] of cards) {
    const shut = Boolean(layout.folded?.[id]);
    box.classList.toggle("cf-card-folded", shut);
    box.querySelector(".cf-card-fold")?.setAttribute("aria-expanded", String(!shut));
  }
  document.getElementById("inspector")?.classList.toggle("cf-docked", layout.right.length > 0);
}

/** A box with tabs for the boxes of a group; the open one shows. */
function group(members) {
  const key = members[0];
  let el = groupOf(key);
  if (!el) {
    el = document.createElement("section");
    el.className = "cf-card cf-group";
    el.dataset.group = key;
    const tabs = document.createElement("div");
    tabs.className = "cf-group-tabs";
    tabs.setAttribute("role", "tablist");
    el.append(tabs);
  }
  groups.set(key, el);
  delete el.dataset.stale;
  const open = members.includes(layout.active[key]) ? layout.active[key] : key;
  const tabs = el.querySelector(".cf-group-tabs");
  tabs.replaceChildren(...members.map((id) => {
    const tab = document.createElement("button");
    tab.className = "cf-group-tab";
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(id === open));
    tab.textContent = nameOf(id);
    tab.addEventListener("click", () => {
      layout.active[key] = id;
      write();
      place();
    });
    grab(tab, id);   // a tab dragged away takes its box out of the group
    return tab;
  }));
  const grip = document.createElement("button");
  grip.type = "button";
  grip.className = "cf-group-grip";
  grip.title = "Drag to move these tabs together";
  grip.setAttribute("aria-label", grip.title);
  grip.innerHTML = '<svg viewBox="0 0 10 16" aria-hidden="true"><circle cx="2.5" cy="3" r="1.3"/><circle cx="7.5" cy="3" r="1.3"/>'
    + '<circle cx="2.5" cy="8" r="1.3"/><circle cx="7.5" cy="8" r="1.3"/><circle cx="2.5" cy="13" r="1.3"/><circle cx="7.5" cy="13" r="1.3"/></svg>';
  grab(grip, key, true);
  tabs.append(grip);
  for (const id of members) {
    const card = cardOf(id);
    card.classList.add("cf-tab-member");
    card.hidden = id !== open;
    el.append(card);
  }
  return el;
}

/** The box's name becomes its fold button, as Effects has one. */
function foldButton(box, id) {
  const title = box.querySelector(".cf-card-head h2");
  if (!title || title.querySelector(".cf-card-fold")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "cf-fx-fold cf-card-fold";
  button.title = "Fold or open " + nameOf(id);
  button.append(...title.childNodes);
  title.append(button);
  button.addEventListener("click", () => {
    layout.folded ||= {};
    if (layout.folded[id]) delete layout.folded[id];
    else layout.folded[id] = true;
    write();
    place();
  });
}

/** The grip on a box's lower edge, and the chosen height if there is one. */
function height(el, key) {
  const chosen = layout.heights[key];
  el.style.flex = chosen ? "0 0 auto" : "";
  el.style.height = chosen ? chosen + "px" : "";
  el.style.maxHeight = chosen ? "none" : "";
  let grip = el.querySelector(":scope > .cf-card-grip");
  if (!grip) {
    grip = document.createElement("div");
    grip.className = "cf-card-grip";
    grip.title = "Drag to set this box's height. Double-click for its usual height";
    grip.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const owner = grip.parentElement, id = owner.dataset.group || owner.dataset.card;
      const start = { y: event.clientY, h: owner.getBoundingClientRect().height };
      grip.classList.add("on");
      const move = (ev) => {
        layout.heights[id] = Math.max(80, Math.min(1400, Math.round(start.h + ev.clientY - start.y)));
        height(owner, id);
      };
      const up = () => {
        grip.classList.remove("on");
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        write();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
    grip.addEventListener("dblclick", () => {
      const owner = grip.parentElement;
      delete layout.heights[owner.dataset.group || owner.dataset.card];
      write();
      place();
    });
  }
  el.append(grip);   // last, so it sits on the lower edge
}

/** Where a box (or with `whole` the group `id` opens) dropped at (x, y) goes: a side, an entry index, and whether it
 *  stacks onto that entry. */
function target(x, y, id, whole = false) {
  for (const side of ["left", "right"]) {
    const panel = side === "left" ? bin() : document.getElementById("inspector");
    const r = panel?.getBoundingClientRect();
    if (!r || x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
    const entries = layout[side];
    const els = entries.map((e) => (Array.isArray(e) ? groupOf(e[0]) : cardOf(e)));
    for (let i = 0; i < els.length; i++) {
      const b = els[i]?.getBoundingClientRect();
      if (!b || y < b.top || y > b.bottom) continue;
      const alone = whole ? firstOf(entries[i]) === id && Array.isArray(entries[i]) : entries[i] === id;
      const band = (y - b.top) / Math.max(1, b.height);
      if (!alone && band > 0.25 && band < 0.75) return { side, at: i, stack: true, el: els[i] };
      // Next to a box that sits by a section: by that section too.
      const anchor = side === "right" ? layout.anchors?.[firstOf(entries[i])] : null;
      return { side, at: band <= 0.5 ? i : i + 1, stack: false, el: els[i], above: band <= 0.5, anchor };
    }
    if (side === "right") {
      for (const el of sections()) {
        const b = el.getBoundingClientRect();
        if (y < b.top || y > b.bottom || !titled(el)) continue;
        const above = (y - b.top) / Math.max(1, b.height) <= 0.5;
        return { side, at: entries.length, stack: false, el, above, anchor: { section: titled(el), before: above } };
      }
    }
    return { side, at: entries.length, stack: false, el: els.at(-1), above: false, end: true, panel: r };
  }
  return null;
}

function grab(handle, id, whole = false) {
  handle.classList.add("cf-card-head");
  handle.title = handle.title || "Drag to move this box; drop it onto another box to make tabs";
  const label = () => (whole ? [...(groupOf(id)?.querySelectorAll(".cf-group-tab") || [])].map((t) => t.textContent).join(" + ") : nameOf(id));
  handle.addEventListener("pointerdown", (event) => {
    // A drag may start on the head's buttons too (Effects' head is mostly its fold button); a press that does not
    // move stays a click. Fields and open menus are left alone.
    if (event.button !== 0 || event.target.closest("input, select, textarea, [popover]")) return;
    const x0 = event.clientX, y0 = event.clientY;
    let moving = false, mark = null, spot = null, ghost = null;
    const card = whole ? groupOf(id) : cardOf(id);
    if (!card) return;
    const panels = () => [bin(), document.getElementById("inspector")].filter(Boolean);
    const move = (ev) => {
      if (!moving && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      if (!moving) {
        moving = true;
        card.classList.add("cf-card-moving");
        mark = document.createElement("div");
        mark.className = "cf-card-mark";
        ghost = document.createElement("div");
        ghost.className = "cf-card-ghost";
        ghost.textContent = label();
        document.body.append(mark, ghost);
      }
      Object.assign(ghost.style, { left: ev.clientX + 14 + "px", top: ev.clientY + 10 + "px" });
      for (const el of document.querySelectorAll(".cf-card-stack")) el.classList.remove("cf-card-stack");
      spot = target(ev.clientX, ev.clientY, id, whole);
      const into = spot ? (spot.side === "left" ? bin() : document.getElementById("inspector")) : null;
      for (const panel of panels()) panel.classList.toggle("cf-drop-side", panel === into);
      mark.hidden = !spot || spot.stack;
      if (!spot) return;
      if (spot.stack) {
        spot.el?.classList.add("cf-card-stack");
        spot.el?.setAttribute("data-stack", "Tabs with " + label());
        return;
      }
      const b = spot.el?.getBoundingClientRect();
      const box = (spot.side === "left" ? bin() : document.getElementById("inspector")).getBoundingClientRect();
      const y = !b ? (spot.side === "left" ? box.top + 6 : box.bottom - 10) : spot.above ? b.top - 5 : b.bottom + 3;
      Object.assign(mark.style, { left: box.left + 8 + "px", width: Math.max(40, box.width - 16) + "px", top: y + "px" });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!moving) return;
      const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };   // the drag was not a click
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
      card.classList.remove("cf-card-moving");
      for (const el of document.querySelectorAll(".cf-card-stack")) el.classList.remove("cf-card-stack");
      for (const panel of panels()) panel.classList.remove("cf-drop-side");
      mark?.remove();
      ghost?.remove();
      if (!spot) return;
      layout = (whole ? moveGroup : moveBox)(layout, id, spot.side, spot.at, spot.stack);
      // Where it now sits: by a section of the right panel, or not (a stack keeps the target's place).
      const entry = layout[spot.side].find((e) => (Array.isArray(e) ? e : [e]).includes(id));
      if (entry && !spot.stack) {
        layout.anchors ||= {};
        if (spot.side === "right" && spot.anchor) layout.anchors[firstOf(entry)] = spot.anchor;
        else delete layout.anchors[firstOf(entry)];
      }
      write();
      place();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
}

export function bind() {
  if (!build()) setTimeout(bind, 200);
}

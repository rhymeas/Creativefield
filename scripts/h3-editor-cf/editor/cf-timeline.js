// CreativeField: Premiere-style timeline editing in the Film Studio (user 2026-11-30).
//   - Selection: click selects one clip; Shift-click adds or removes a clip; dragging on empty track space draws a
//     marquee that selects every clip it touches (Shift keeps what was selected). Ctrl+A selects all.
//   - Moving: dragging a selected clip moves the whole selection; the clips keep their distances and snap.
//   - Overwrite: a clip (or selection) dropped over another clip covers it. The clip underneath is trimmed, split or,
//     when fully covered, taken out. Ctrl-drag inserts instead, Alt+Shift-drag swaps, as before.
//   - Ripple (toggle beside Close gap, on by default): Delete and trims close the space they leave, and a longer clip
//     pushes the clips after it. The end edge ripples while it is dragged; the front edge follows the pointer and the
//     line closes up (or makes room) when it is let go. Off: Delete and trims leave gaps, a longer clip covers its
//     neighbour. "Select this and everything after" (menu) picks the rest of a line, to drag it and make room.
//   - Close gap button or G: closes the selected gap, or with none selected every gap on the track, from frame 0.
//   - C: cuts at the playhead (the blue line): the selected clips under it, or else the clip under it.
// Every trim is a window into the clip's take (item.in / item.out), so a shortened or covered clip keeps its media and
// its edge can be dragged back to the full take at any time.
//
// Selection states: none -> one (click) -> several (Shift-click, marquee, Ctrl+A) -> one or none (click, Escape).

import * as nest from "./cf-nest.js";

import * as sound from "./cf-soundlock.js";
import * as v2 from "./cf-v2.js";
import { presetOf } from "./cf-vfx-presets.js";
import * as jobs from "./cf-jobs.js";
import { hoverPaste } from "./cf-paste.js";
import * as ins from "./cf-insert.js";
import * as cutPlus from "./cf-cutplus.js";
import * as reframe from "./cf-reframe.js";
import "./cf-hints.js";      // descriptions behind an "i", everywhere in the editor
import "./cf-sections.js";   // every right-panel section folds
import "./cf-renderbar.js";  // the render controls in the right panel footer (sound switch)
import "./cf-loading.js";    // a loading line until the project is in
import "./cf-chips.js";      // chip rows packed to fill their width

// Nested clips (cf-nest.js) and the sound lock (cf-soundlock.js) reach the editor through this module, so there is
// one copy of their state.
export { nest, sound, v2, jobs, hoverPaste, cutPlus, reframe };

// ---- pure timeline operations (tested by test-cf-timeline.mjs) ---------------------------------------------------

const rateOf = (item) => item.speed || 1;
const clone = (item) => JSON.parse(JSON.stringify(item));
const tr = (item) => item.transition?.frames || 0;

/** Keep only one side of an item's edge fades (cf-effects), for the two pieces of a split. */
function keepEdge(item, side) {
  if (!item.cf_edge) return;
  const kept = item.cf_edge[side];
  if (kept) item.cf_edge = { [side]: kept };
  else delete item.cf_edge;
}

/** Split `item` at timeline frame `frame`; returns the new right-hand piece, or null when the frame is not inside. */
export function splitItem(item, frame, len, uid) {
  if (!(frame > item.start && frame < item.start + len(item))) return null;
  const cut = Math.round(item.in + (frame - item.start) * rateOf(item));
  if (cut <= item.in || cut >= item.out) return null;
  const piece = { ...clone(item), id: uid("i"), start: frame, in: cut };
  delete piece.transition;
  keepEdge(piece, "out");
  keepEdge(item, "in");
  item.out = cut;
  piece.start = item.start + len(item);
  return piece;
}

/** What is left of `other` when the range [a, b) is laid over it: [], [other] trimmed, or [other, tail]. */
function cover(other, a, b, len, uid, mover) {
  const s = other.start, e = s + len(other);
  if (b <= s || a >= e) return [other];
  // A transition is a wanted overlap with the clip before: leave it alone.
  if (a < s && b <= s + tr(other)) return [other];
  if (b > e && e <= a + tr(mover)) return [other];
  if (a <= s && b >= e) return [];
  const rate = rateOf(other);
  if (a <= s) {
    const nextIn = other.in + Math.round((b - s) * rate);
    if (nextIn >= other.out) return [];
    other.in = nextIn;
    other.start = b;
    delete other.transition;
    return [other];
  }
  if (b >= e) {
    let nextOut = other.in + Math.round((a - s) * rate);
    while (nextOut > other.in && s + Math.max(1, Math.round((nextOut - other.in) / rate)) > a) nextOut--;
    if (nextOut <= other.in) return [];
    other.out = nextOut;
    return [other];
  }
  const tail = splitItem(other, b, len, uid);
  let nextOut = other.in + Math.round((a - s) * rate);
  while (nextOut > other.in && s + Math.max(1, Math.round((nextOut - other.in) / rate)) > a) nextOut--;
  if (nextOut <= other.in) return tail && tail.out > tail.in ? [tail] : [];
  other.out = nextOut;
  return tail && tail.out > tail.in ? [other, tail] : [other];
}

/** Lay the items in `moved` (a Set of ids) over the rest: the rest are trimmed, split or taken out under them.
 *  Uses a sorted two-pointer sweep over movers so complexity is O((N + M) log M) instead of O(N * M). */
export function overwrite(timeline, moved, len, uid) {
  const movers = timeline.filter((i) => moved.has(i.id)).sort((x, y) => x.start - y.start);
  if (!movers.length) return [...timeline];
  const mStarts = movers.map((m) => m.start);
  const mEnds = movers.map((m) => m.start + len(m));
  const out = [];
  let mi = 0;
  // Fast sweep when non-movers are mostly ordered; reset mi only if unsorted item appears.
  let prevStart = -Infinity;
  for (const item of timeline) {
    if (moved.has(item.id)) {
      out.push(item);
      continue;
    }
    if (item.start < prevStart) mi = 0;
    prevStart = item.start;
    const iEnd = item.start + len(item);
    while (mi < movers.length && mEnds[mi] <= item.start) mi++;
    let pieces = [item];
    for (let j = mi; j < movers.length && mStarts[j] < iEnd; j++) {
      const m = movers[j], a = mStarts[j], b = mEnds[j];
      if (pieces.length === 1) pieces = cover(pieces[0], a, b, len, uid, m);
      else pieces = pieces.flatMap((p) => cover(p, a, b, len, uid, m));
      if (!pieces.length) break;
    }
    out.push(...pieces);
  }
  return out;
}

/** Where each item would start with every gap closed, from frame 0. A transition keeps its overlap (clamped strictly
 *  below the preceding clip's length so closeGaps preserves order and is idempotent). */
function packed(timeline, len) {
  const at = new Map();
  let end = 0, prevStart = -1, prevLen = 0;
  for (const item of [...timeline].sort((x, y) => x.start - y.start)) {
    const overlap = prevStart < 0 ? 0 : Math.min(tr(item), Math.max(0, prevLen - 1));
    const start = Math.max(prevStart + 1, end - overlap);
    at.set(item, start);
    prevStart = start;
    prevLen = len(item);
    end = Math.max(end, start + prevLen);
  }
  return at;
}

export const hasGaps = (timeline, len) => [...packed(timeline, len)].some(([item, start]) => item.start !== start);

/** Close every gap on the track. Returns how many clips moved. */
export function closeGaps(timeline, len) {
  let moved = 0;
  for (const [item, start] of packed(timeline, len)) {
    if (item.start !== start) {
      item.start = start;
      moved++;
    }
  }
  return moved;
}

/** Take the items in `ids` out. With ripple, the clips after each one close up by its length (gaps that were there
 *  before stay). Returns the new timeline array. */
export function removeItems(timeline, ids, len, ripple) {
  const gone = timeline.filter((i) => ids.has(i.id)).sort((x, y) => x.start - y.start);
  const kept = timeline.filter((i) => !ids.has(i.id));
  if (ripple && gone.length) {
    // Process right-to-left when transitions are present, or prefix-sum when clean; clamp start >= 0 and clear
    // dangling transition when shifted onto frame 0 or directly after a removed predecessor.
    for (let k = gone.length - 1; k >= 0; k--) {
      const r = gone[k];
      const end = r.start + len(r);
      const shift = len(r) - tr(r);
      for (const other of kept) {
        if (other.start >= end - tr(other)) {
          other.start = Math.max(0, other.start - shift);
          if (other.start === 0) delete other.transition;
        }
      }
    }
  }
  return kept;
}

/** Cut at `frame`: the items in `ids` (or, when null, every item) that the frame is inside. Returns the new pieces. */
export function cutAt(timeline, frame, ids, len, uid) {
  const made = [];
  for (const item of [...timeline]) {
    if (ids && !ids.has(item.id)) continue;
    const piece = splitItem(item, Math.round(frame), len, uid);
    if (piece) {
      timeline.push(piece);
      made.push(piece);
    }
  }
  return made;
}

/** Sync lock for closing gaps (user 2026-11-30): binary search O((N + M) log N) over sorted moves. */
export function follow(moves, others, at = (o) => o.start) {
  const sorted = [...moves].sort((a, b) => a[0] - b[0]);
  if (!sorted.length) return;
  for (const other of others) {
    const pos = at(other);
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid][0] <= pos) lo = mid + 1; else hi = mid; }
    const under = sorted[Math.max(0, lo - 1)];
    other.start = Math.max(0, other.start + under[1] - under[0]);
  }
}

/** Ripple after a front trim, on release (user 2026-11-30). */
export function rippleFront(list, item, start, end, length, len) {
  const shift = len(item) - length;
  for (const other of list) {
    if (other !== item && other.start >= end - tr(other)) {
      other.start = Math.max(0, other.start + shift);
      if (other.start === 0) delete other.transition;
    }
  }
  item.start = Math.max(0, start);
}

/** The ids of the items a marquee from frame a to frame b touches. */
export function touched(timeline, a, b, len) {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  return timeline.filter((i) => i.start < hi && i.start + len(i) > lo).map((i) => i.id);
}

/** A group move of `delta` frames, held back so no clip of the group goes before frame 0. */
export const clampDelta = (starts, delta) => Math.max(delta, -Math.min(...starts));

// ---- the editor side ---------------------------------------------------------------------------------------------

let tools = null, extra = null;
const t = () => tools();
const S = () => t().state;
const items = () => v2.all(S().project);   // both picture lines (cf-v2.js); edits stay on each line
const V2 = () => v2.list(S().project);
const lineOf = (id) => (v2.isV2(S().project, id) ? "v2" : "v1");
/** True (with the lock's toast) when any of these clips sits on a locked picture line. */
const lockedAny = (ids) => {
  const line = [...ids].map(lineOf).find((l) => sound.lineLocked(S().project, l));
  return line ? sound.guard(line) : false;
};
const len = (item) => extra.itemLength(item);
let sel = new Set();
let keep = false;
const lastPress = { use: null, at: 0 };
// Editing works on units: a plain clip, or a whole nest on the main track (cf-nest.js). Without nests the units are
// the timeline's own items, so nothing changes for a project without them.
const ulen = (u) => (u.cf_use ? u.out - u.in : len(u));
const U = () => nest.units(S().project);
const put = (list) => nest.commit(S().project, list, len);
/** The units the items `ids` belong to: a nest's piece stands for its whole nest. */
function unitIds(ids) {
  const out = new Set();
  for (const i of items()) if (ids.has(i.id)) out.add(i.cf_nest ? i.cf_nest.use : i.id);
  return out;
}
/** A nest and a group are chosen whole: any of their clips brings the others. */
function widen(ids) {
  const chosenNow = items().filter((i) => ids.has(i.id));
  const groups = new Set(chosenNow.filter((i) => i.cf_group).map((i) => i.cf_group));
  const uses = new Set(chosenNow.filter((i) => i.cf_nest).map((i) => i.cf_nest.use));
  const out = new Set(ids);
  if (groups.size) for (const i of items()) if (i.cf_group && groups.has(i.cf_group)) out.add(i.id);
  for (const i of items()) if (out.has(i.id) && i.cf_nest) uses.add(i.cf_nest.use);
  if (uses.size) for (const i of items()) if (i.cf_nest && uses.has(i.cf_nest.use)) out.add(i.id);
  return out;
}

// ---- groups (Premiere's Group, Ctrl+G / Ctrl+Shift+G): item.cf_group, or use.cf_group for a nest ----------------

/** Group the selected clips: a click on one then selects them all, and they move, cut and go together. */
export function group() {
  const list = U();
  const ids = unitIds(chosen());
  if (ids.size < 2) return t().toast("Select two or more clips to group them.");
  if (lockedAny(chosen())) return;
  t().checkpoint();
  const id = t().uid("g");
  for (const u of list) if (ids.has(u.id)) u.cf_group = id;
  for (const i of V2()) if (ids.has(i.id)) i.cf_group = id;
  put(list);
  sel = widen(chosen());
  changed("Grouped " + ids.size + " clips. Ctrl+Shift+G ungroups them.");
}

/** Ungroup the groups the selection touches. */
export function ungroup() {
  const list = U();
  const ids = unitIds(chosen());
  const groups = new Set([...list, ...V2()].filter((u) => ids.has(u.id) && u.cf_group).map((u) => u.cf_group));
  if (!groups.size) return t().toast("The selection holds no group.");
  t().checkpoint();
  for (const u of [...list, ...V2()]) if (groups.has(u.cf_group)) delete u.cf_group;
  put(list);
  changed("Ungrouped.");
}

/** Premiere's track select forward: this clip and every clip after it on its line, to drag them and make room. */
export function selectForward(item) {
  const line = lineOf(item.id) === "v2" ? V2() : S().project.timeline;
  pickMany(line.filter((i) => i.start >= item.start).map((i) => i.id), item.id);
}

/** Rows for a clip's right-click menu: select forward, Group when several are selected, Ungroup on a grouped clip. */
export function groupRows(item, act) {
  const rows = [act("Select this and everything after", () => selectForward(item))];
  if (unitIds(chosen()).size > 1 && !(item.cf_group && [...chosen()].every((id) => items().find((i) => i.id === id)?.cf_group === item.cf_group))) {
    rows.push(act("Group", group, { key: "Ctrl+G" }));
  }
  if (item.cf_group) rows.push(act("Ungroup", ungroup, { key: "Ctrl+Shift+G" }));
  return rows;
}
let drag = null;
const RIPPLE_KEY = "cf.timeline.ripple";
let ripple = true;
try { ripple = localStorage.getItem(RIPPLE_KEY) !== "0"; } catch (_) {}

/** True while more than one clip is selected (and the editor's own selected clip is one of them). */
export const many = () => sel.size > 1 && sel.has(S().item);
export const picked = (item) => many() && sel.has(item.id);
export const chosen = () => (many() ? new Set(sel) : S().item ? new Set([S().item]) : new Set());

/** Called by selectClip: a plain selection replaces the group, unless a press on a group member keeps it. */
export function selected(itemId) {
  if (keep) {
    keep = false;
    return;
  }
  sel = widen(new Set(itemId ? [itemId] : []));
}

export const rippleOn = () => ripple;

/** A right-click on a member of the selection keeps the selection (for Nest). */
export function hold(item) {
  if (many() && sel.has(item.id)) keep = true;
}

function pickMany(ids, primary) {
  sel = widen(new Set(ids));
  const first = items().find((i) => i.id === primary) || items().filter((i) => sel.has(i.id)).sort((x, y) => x.start - y.start)[0];
  keep = true;
  t().selectClip(first ? first.clip : null, first ? first.id : null);
  keep = false;
}

/** The first thing a press on a clip does. Shift (without Alt, which slips) adds or removes the clip and starts no
 *  drag. A press on a member of the selection keeps the selection, so the drag moves all of it. */
export function press(event, item) {
  if (event.button !== 0) {
    hold(item);   // a right-click on the selection keeps it, for its menu (Nest)
    return false;
  }
  const frozen = sound.lineLocked(S().project, lineOf(item.id));   // cf-soundlock.js: this clip's picture line is locked
  if (!frozen && nest.trim(event, item)) return true;   // the outer edge of a nest: its window grows or shrinks
  // A second press on the same nest opens it. A dblclick never arrives: the first press redraws the clip's block.
  const use = item.cf_nest?.use, now = event.timeStamp;
  if (use && !event.shiftKey && lastPress.use === use && now - lastPress.at < 450) {
    lastPress.use = null;
    nest.show(item.cf_nest.nest);
    return true;
  }
  lastPress.use = use || null;
  lastPress.at = now;
  if (event.shiftKey && !event.altKey) {
    const next = chosen();
    const mine = widen(new Set([item.id]));
    if (next.has(item.id) && next.size > mine.size) for (const id of mine) next.delete(id);
    else for (const id of mine) next.add(id);
    pickMany([...next], next.has(item.id) ? item.id : [...next][0]);
    return true;
  }
  if (many() && sel.has(item.id)) keep = true;
  if (frozen) return still(event, item);
  return false;
}

/** A press on a locked picture line: the clip is selected, and a drag only says that the line is locked. */
function still(event, item) {
  t().selectClip(item.clip, item.id);
  const x0 = event.clientX;
  const move = (ev) => {
    if (Math.abs(ev.clientX - x0) < 5) return;
    sound.guard(lineOf(item.id));
    off();
  };
  const off = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", off);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", off);
  return true;
}

/** Snap points for a drag, without the clips that move along, and the state the drag starts from. */
export function begin(item, edge) {
  const group = !edge && many() && sel.has(item.id) ? new Set(sel) : new Set([item.id]);
  const domMap = new Map();
  if (typeof document !== "undefined") {
    for (const el of document.querySelectorAll(".block[data-item], .wave[data-item]")) {
      const k = el.dataset.item;
      let arr = domMap.get(k);
      if (!arr) { arr = []; domMap.set(k, arr); }
      arr.push(el);
    }
  }
  drag = { item, edge, group, track: lineOf(item.id), from: new Map(items().map((i) => [i.id, { start: i.start, in: i.in, out: i.out }])), length: len(item), y: null, domMap };
  const here = drag;
  const follow = (ev) => { here.y = ev.clientY; };   // which picture line the clip is over (cf-v2.js)
  window.addEventListener("pointermove", follow);
  window.addEventListener("pointerup", () => window.removeEventListener("pointermove", follow), { once: true });
  const points = [0, S().playhead];
  for (const other of items()) if (!group.has(other.id)) points.push(other.start, other.start + len(other));
  return points;
}

function place(item) {
  const left = Math.round(item.start * S().zoom) + "px";
  const cached = drag?.domMap?.get(item.id);
  const els = cached || document.querySelectorAll('.block[data-item="' + item.id + '"], .wave[data-item="' + item.id + '"]');
  for (const el of els) el.style.left = left;
}

/** After each pointer move: the group follows its clip; with ripple, a trim moves the clips on its own line along. */
export function during(item, edge, origin) {
  if (!drag || drag.item !== item) return;
  if (!edge && drag.group.size === 1) {
    const to = drag.y === null ? null : v2.laneAt(drag.y);
    const from = v2.isV2(S().project, item.id) ? "v2" : "v1";
    for (const [id, name] of [["cfLaneV2", "v2"], ["laneV", "v1"]]) document.getElementById(id)?.classList.toggle("cf-lane-target", to === name && to !== from);
  }
  if (!edge && drag.group.size > 1) {
    const starts = [...drag.group].map((id) => drag.from.get(id)?.start ?? 0);
    const delta = clampDelta(starts, item.start - origin.start);
    item.start = origin.start + delta;
    for (const other of items()) {
      if (other === item || !drag.group.has(other.id)) continue;
      other.start = drag.from.get(other.id).start + delta;
      place(other);
    }
    return cue(item);
  }
  if (!edge) return cue(item);
  // The front edge always goes where it is dragged; ripple works on the end edge and stays on this clip's own line.
  if (edge !== "r" || !ripple || sound.lineLocked(S().project, drag.track)) return;
  const end = origin.start + drag.length;
  const shift = len(item) - drag.length;
  const line = drag.track === "v2" ? V2() : S().project.timeline;
  for (const other of line) {
    if (other === item) continue;
    const from = drag.from.get(other.id);
    if (from && from.start >= end - tr(other)) {
      other.start = Math.max(0, from.start + shift);
      place(other);
    }
  }
}

/** A whole clip (or selection) on the main picture line, over other clips: the blue line on the cut it would go into
 *  (cf-insert.js). On the way to Picture 2 there is none. */
function cue(item) {
  const toV2 = drag.y !== null && v2.laneAt(drag.y) === "v2";
  const dir = item.start - (drag.from.get(item.id)?.start ?? item.start);
  drag.cut = lineOf(item.id) === "v1" && !toV2 ? ins.insertCut(U(), unitIds(drag.group), ulen, dir) : null;
  ins.showLine(drag.cut, S().zoom);
}

/** On release, in place of the editor's settle(): a whole clip or group dragged over others goes into the cut the blue
 *  line shows and pushes them aside (cf-insert.js); dropped on free space it stays where it is. Edge trims cover what
 *  they reach, or with ripple have already moved the clips after them. */
export function land(item, edge) {
  const group = drag && drag.item === item ? drag.group : new Set([item.id]);
  const y = drag && drag.item === item ? drag.y : null;
  const from = drag && drag.item === item ? drag.from.get(item.id) : null, length = drag?.length;
  const cut = drag && drag.item === item ? drag.cut ?? null : null, before = drag?.from;
  drag = null;
  ins.showLine(null);
  for (const lane of document.querySelectorAll(".lane.cf-lane-target")) lane.classList.remove("cf-lane-target");
  const project = S().project;
  // One clip dragged onto the other picture line moves there (cf-v2.js) and covers what it lands on.
  if (!edge && group.size === 1 && y !== null) {
    const to = v2.laneAt(y);
    if (to && to !== lineOf(item.id) && !sound.guard(to)) v2.transfer(project, item, to);   // not onto a locked line
  }
  if (edge === "l" && ripple && from) {   // a front trim: the line closes up (or makes room) once it is let go
    const onV2 = lineOf(item.id) === "v2";
    const line = onV2 ? V2() : U();
    rippleFront(line, item, from.start, from.start + length, length, onV2 ? len : ulen);
    if (onV2) return void (project.cf_v2 = line);
    return put(line);
  }
  if (!edge && cut !== null && lineOf(item.id) === "v1") {
    const ids = unitIds(group);
    // Back to where they were, so the hole they leave is known; the block keeps its own spacing.
    for (const i of items()) if ((group.has(i.id) || (i.cf_nest && ids.has(i.cf_nest.use))) && before?.get(i.id)) i.start = before.get(i.id).start;
    return put(ins.insertMove(U(), ids, cut, ulen, ripple));
  }
  const list = U();   // a moved nest is read from where its pieces went
  if (edge === "r" && ripple) return put(list);   // the clips after it already followed its end
  const ids = unitIds(group);
  put(overwrite(list, ids, ulen, t().uid));
  if (V2().length) project.cf_v2 = overwrite(V2(), ids, len, t().uid);
}

/** Where the dragged clip started, so a drop target is never the clip's own old place. The editor compared with the
 *  clip's live place, which follows the pointer, so insert and swap only worked when the first move jumped clear. */
export const home = (item) => (drag && drag.item === item ? drag.from.get(item.id)?.start ?? item.start : item.start);

/** Drag targets (insert, swap) only for one clip, and insert only with Ctrl held: a plain drag overwrites. */
export const dropAllowed = (item, event, alt) => !item.cf_nest && !v2.isV2(S().project, item.id) && !(many() && sel.has(item.id)) && (alt || event.ctrlKey || event.metaKey);

function changed(message) {
  t().save();
  extra.renderTimeline();
  extra.showFrame();
  if (message) t().toast(message, false, t().undoAction);
}

/** Delete (and Shift+Delete) for the selection. Returns false when there is nothing for it to do. */
export function remove(forceRipple = false) {
  const ids = chosen();
  if (!ids.size) return false;
  if (lockedAny(ids)) return true;
  t().checkpoint();
  put(removeItems(U(), unitIds(ids), ulen, forceRipple || ripple));
  if (V2().length) S().project.cf_v2 = removeItems(V2(), ids, len, forceRipple || ripple);   // each line closes up by itself
  sel = new Set();
  S().item = null;
  changed(ids.size > 1 ? "Removed " + ids.size + " clips." : "");
  return true;
}

export const anyGaps = () => Boolean(S().project) && hasGaps(U(), ulen);

/** Close every gap on the track. */
// Picture 2, the VFX clips and the extra sounds keep their place over the Picture clips when those move; locked lines
// (a locked sound line, a locked Picture 2) stay where they are.
const riders = (project) => [...(project.effects || []), ...(project.sounds || []).filter((s) => !s.cf_locked),
  ...(sound.lineLocked(project, "v2") || project.cf_view ? [] : project.cf_v2 || [])];
// A transition (cf-vfx-presets) is centred on its cut, so its middle says which clip it goes with.
const middle = (o) => (presetOf(o.cf_preset)?.transition ? o.start + o.frames / 2 : o.start);

/** Run an edit that moves the Picture clips (a bridge or a shot put in at a cut, cf-cutplus.js; user 2026-11-30: the
 *  sound line moves along) and let the other lines follow, as closing gaps does. */
export function carry(run) {
  const was = new Map(U().map((u) => [u.id, u.start]));
  const others = riders(S().project);
  run();
  const moves = U().filter((u) => was.has(u.id) && was.get(u.id) !== u.start).map((u) => [was.get(u.id), u.start]);
  if (!moves.length) return;
  // Only what sits from the first moved clip on goes along; what is before it stays.
  const first = Math.min(...moves.map(([from]) => from));
  follow([[0, 0], ...moves], others.filter((o) => middle(o) >= first), middle);
  enforceV2Order(S().project);
  t().save();
  t().renderAll();
}

function enforceV2Order(project) {
  const v2List = !sound.lineLocked(project, "v2") && !project.cf_view && project.cf_v2;
  if (!v2List || v2List.length < 2) return;
  let end = 0;
  for (const item of [...v2List].sort((a, b) => a.start - b.start)) {
    if (item.start < end) item.start = end;
    end = item.start + len(item);
  }
}

cutPlus.useCarry(carry);

export function closeAll() {
  if (sound.guard()) return;
  if (!anyGaps()) {
    t().toast("There are no gaps on the timeline.");
    return;
  }
  t().checkpoint();
  const list = U();
  const was = list.map((u) => [u, u.start]);
  const moved = closeGaps(list, ulen);
  follow(was.map(([u, from]) => [from, u.start]), riders(S().project), middle);
  enforceV2Order(S().project);
  put(list);
  S().gap = null;
  changed("Closed the gaps: " + moved + (moved === 1 ? " clip moved." : " clips moved."));
}

/** C: a cut at the playhead on the selected clips under it, or else on the clip under it. */
export function razor() {
  const frame = S().playhead;
  const lower = sound.lineLocked(S().project, "v1"), higher = sound.lineLocked(S().project, "v2");
  if (lower && (higher || !V2().length)) return sound.guard("v1");
  const list = lower ? [] : U();   // a locked line is not cut
  const upper = S().project.cf_view || higher ? [] : (S().project.cf_v2 = S().project.cf_v2 || []);
  const under = [...list.filter((u) => frame > u.start && frame < u.start + ulen(u)), ...upper.filter((i) => frame > i.start && frame < i.start + len(i))];
  if (!under.length) {
    t().toast("Move the playhead over a clip to cut it.");
    return;
  }
  const mine = unitIds(chosen());
  const targets = under.some((u) => mine.has(u.id)) ? mine : null;
  t().checkpoint();
  const made = [...cutAt(list, frame, targets, ulen, t().uid), ...cutAt(upper, frame, targets, len, t().uid)];
  if (!made.length) return t().toast("The playhead is on a cut already.");
  if (!lower) put(list);
  changed("");
}

function selectAll() {
  const all = items().map((i) => i.id);
  if (all.length) pickMany(all, S().item);
}

/** The editor's key handler asks here first. Returns true when the key was used. */
export function key(event) {
  if (event.altKey) return false;
  const k = event.key.toLowerCase();
  const ctrl = event.ctrlKey || event.metaKey;
  if (!ctrl && k === "c") razor();
  else if (!ctrl && k === "g") closeAll();
  else if (ctrl && k === "a") selectAll();
  else if (ctrl && k === "g") (event.shiftKey ? ungroup : group)();
  else return false;
  return true;
}

/** A press on empty track space: a drag draws a marquee; a click without a drag does what it did (`click`). */
export function lanePress(event, click, line = "v1") {
  const lane = event.currentTarget;
  const pool = () => (line === "v2" ? V2() : S().project.timeline);   // a marquee selects on its own picture line
  const box = lane.getBoundingClientRect();
  const x0 = event.clientX, y0 = event.clientY;
  const before = event.shiftKey ? chosen() : new Set();
  let rect = null, moved = false;
  const frameAt = (x) => (x - box.left) / S().zoom;
  const move = (ev) => {
    if (!moved && Math.abs(ev.clientX - x0) < 4) return;
    moved = true;
    // Over empty track only, the drag sketches a new shot (cf-span) and draws no marquee; once it reaches a clip, it
    // is a marquee and sketches nothing. One drag, one meaning.
    if (!touched(pool(), frameAt(x0), frameAt(ev.clientX), len).length) {
      rect?.remove();
      rect = null;
      for (const block of lane.querySelectorAll(".block")) block.classList.toggle("on", before.has(block.dataset.item) || block.dataset.item === S().item);
      return;
    }
    if (!rect) {
      rect = document.createElement("div");
      rect.className = "cf-marquee";
      lane.append(rect);
    }
    const lo = Math.min(x0, ev.clientX) - box.left, hi = Math.max(x0, ev.clientX) - box.left;
    const top = Math.max(0, Math.min(y0, ev.clientY) - box.top), bottom = Math.min(box.height, Math.max(y0, ev.clientY) - box.top);
    Object.assign(rect.style, { left: lo + "px", width: hi - lo + "px", top: top + "px", height: Math.max(2, bottom - top) + "px" });
    const hit = new Set([...before, ...touched(pool(), frameAt(x0), frameAt(ev.clientX), len)]);
    for (const block of lane.querySelectorAll(".block")) block.classList.toggle("on", hit.has(block.dataset.item));
  };
  const up = (ev) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    if (!moved) return click();
    if (!rect) return;   // an empty-track drag: cf-span made a shot of it
    rect.remove();
    const hit = [...new Set([...before, ...touched(pool(), frameAt(x0), frameAt(ev.clientX), len)])];
    if (hit.length) pickMany(hit, null);
    else t().selectClip(null);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function rippleButton() {
  const gap = document.getElementById("closeGap");
  if (!gap || document.getElementById("cfRippleMode")) return;
  gap.dataset.tip = "Close the selected gap, or every gap on the track (G)";
  const button = document.createElement("button");
  button.id = "cfRippleMode";
  button.className = "tool cf-ripple-mode";
  button.setAttribute("aria-label", "Ripple");
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="7.5" width="6" height="9" rx="1.5"/><rect x="14.5" y="7.5" width="6" height="9" rx="1.5"/><path d="M11 12h2.5"/></svg>';
  const show = () => {
    button.setAttribute("aria-pressed", String(ripple));
    button.dataset.tip = ripple ? "Ripple is on: removing or trimming a clip closes the space it leaves. Click to turn it off"
      : "Ripple is off: removing or trimming a clip leaves a gap. Click to turn it on";
  };
  button.addEventListener("click", () => {
    ripple = !ripple;
    try { localStorage.setItem(RIPPLE_KEY, ripple ? "1" : "0"); } catch (_) {}
    show();
  });
  show();
  gap.after(button);
}

export function bind(toolsFn, extras) {
  tools = toolsFn;
  extra = extras;
  rippleButton();
  jobs.bind(toolsFn);   // render jobs the server no longer has leave the timeline
  v2.bind(toolsFn, { lanePress, guard: sound.guard, overwrite, itemLength: extras.itemLength, renderAll: () => toolsFn().renderAll() });
}

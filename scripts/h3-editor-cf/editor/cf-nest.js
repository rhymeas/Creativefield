// CreativeField: nested clips in the Film Studio (user 2026-11-30, Premiere's nested sequences).
// Select clips, right-click, "Nest": they become one nest with its own timeline, opened in its own tab above the
// timeline (double-click the nest, or click its tab). On the main track the nest is one unit: it moves, trims, cuts (C),
// ripples and is overwritten like a clip, and dragging its edge back brings back what a trim hid.
//
// Data (what the server stores, so the player, the export and the merge see an ordinary flat timeline):
//   project.cf_nests     = [{id, name, items}]          a nest's own timeline; its items start from frame 0
//   project.cf_nest_uses = [{id, nest, start, in, out}] each place a nest sits on the main track, showing [in, out)
//   timeline items with cf_nest = {use, nest, src, at, first, last} are a use's pieces, rebuilt from the two lists
//   (flattenUse). Editing works on units: a plain clip, or a whole use ({id: use id, cf_use: nest id, start, in, out}).
// A tab open on a nest puts the nest's items in project.timeline and parks the main track in project.cf_view
// ({nest, main}); outgoing() turns that back into the stored form for every save, incoming() keeps the tab open
// when the server's copy comes back.
//
// Tab states: Sequence (main track) <-> one nest open (click a tab, double-click a nest, Escape-free: click Sequence).

import * as problem from "./cf-problem.js";
import { startDrag } from "./cf-util.js";

const rateOf = (item) => item.speed || 1;
const clone = (value) => JSON.parse(JSON.stringify(value));
export const pieceId = (use, innerId) => use.id + "-" + innerId;
const MIN = 6;

export const nestLength = (nest, len) => (nest?.items || []).reduce((end, i) => Math.max(end, i.start + len(i)), 0);

/** The timeline items one use shows: each inner item cut to the window [in, out), placed from use.start. */
export function flattenUse(use, nest, len) {
  const raw = [];
  for (const inner of [...(nest?.items || [])].sort((a, b) => a.start - b.start)) {
    const s = Math.max(inner.start, use.in), e = Math.min(inner.start + len(inner), use.out);
    if (e <= s) continue;
    const rate = rateOf(inner);
    const pIn = Math.max(inner.in, Math.min(inner.out, inner.in + Math.round((s - inner.start) * rate)));
    const pOut = Math.min(inner.out, inner.in + Math.round((e - inner.start) * rate));
    if (pOut <= pIn) continue;
    raw.push({ inner, s, e, pIn, pOut });
  }
  const pieces = [];
  for (let idx = 0; idx < raw.length; idx++) {
    const { inner, s, e, pIn, pOut } = raw[idx];
    const isFirst = idx === 0, isLast = idx === raw.length - 1;
    const piece = { ...clone(inner), id: pieceId(use, inner.id), start: use.start + (s - use.in), in: pIn, out: pOut };
    piece.cf_nest = { use: use.id, nest: nest.id, src: inner.id, at: piece.start, first: isFirst, last: isLast };
    if (s !== inner.start || isFirst) delete piece.transition;
    if (piece.cf_edge) {
      if (s !== inner.start || isFirst) delete piece.cf_edge.in;
      if (e !== inner.start + len(inner) || isLast) delete piece.cf_edge.out;
    }
    if (isFirst && use.transition) piece.transition = clone(use.transition);
    if (isFirst && use.cf_edge?.in) piece.cf_edge = { ...piece.cf_edge, in: clone(use.cf_edge.in) };
    if (isLast && use.cf_edge?.out) piece.cf_edge = { ...piece.cf_edge, out: clone(use.cf_edge.out) };
    if (piece.cf_edge && !Object.keys(piece.cf_edge).length) delete piece.cf_edge;
    if (use.cf_mute && !piece.muted && (piece.speed || 1) === 1) Object.assign(piece, { muted: true, cf_sound_locked: true });   // cf-soundlock.js
    delete piece.cf_group;   // on the main track a nest is grouped as a whole (cf-timeline.js)
    if (use.cf_group) piece.cf_group = use.cf_group;
    pieces.push(piece);
  }
  return pieces;
}

/** The length of a unit: a use shows out - in frames of its nest. */
export const unitLength = (len) => (u) => (u.cf_use ? u.out - u.in : len(u));

/** The main track as units. Plain clips are the timeline's own objects; a use is read from its pieces, which may have
 *  been moved together (cf_nest.at is where flattenUse put them). A copy of a piece becomes a plain clip. With no
 *  nests, or a nest open, this is the timeline itself. */
export function units(project) {
  const uses = project.cf_nest_uses || [];
  if (project.cf_view || !uses.length) return project.timeline;
  const pieces = new Map(uses.map((u) => [u.id, []]));
  const out = [];
  for (const item of project.timeline) {
    const mine = item.cf_nest && pieces.get(item.cf_nest.use);
    if (mine && item.id === pieceId({ id: item.cf_nest.use }, item.cf_nest.src)) mine.push(item);
    else {
      delete item.cf_nest;
      out.push(item);
    }
  }
  for (const use of uses) {
    const own = pieces.get(use.id).sort((a, b) => a.start - b.start);
    if (!own.length) continue;   // all its pieces were removed: the use is gone
    const unit = { id: use.id, cf_use: use.nest, start: use.start + (own[0].start - own[0].cf_nest.at), in: use.in, out: use.out };
    const head = own.find((p) => p.cf_nest.first), tail = own.find((p) => p.cf_nest.last);
    if (head?.transition) unit.transition = clone(head.transition);
    const edge = { ...(head?.cf_edge?.in ? { in: clone(head.cf_edge.in) } : {}), ...(tail?.cf_edge?.out ? { out: clone(tail.cf_edge.out) } : {}) };
    if (Object.keys(edge).length) unit.cf_edge = edge;
    if (use.cf_mute) unit.cf_mute = true;
    if (use.cf_group) unit.cf_group = use.cf_group;
    out.push(unit);
  }
  return out;
}

/** Write units back: plain clips as they are, each use as its pieces. A use never shows past its nest's end. */
export function commit(project, list, len) {
  if (project.cf_view || (!(project.cf_nest_uses || []).length && !list.some((u) => u.cf_use))) {
    project.timeline = list;
    return;
  }
  const nests = new Map((project.cf_nests || []).map((n) => [n.id, n]));
  const uses = [], timeline = [];
  for (const unit of list) {
    if (!unit.cf_use) {
      timeline.push(unit);
      continue;
    }
    const nest = nests.get(unit.cf_use);
    if (!nest) continue;
    const end = nestLength(nest, len);
    const use = { id: unit.id, nest: nest.id, start: unit.start, in: Math.max(0, Math.min(unit.in, end - 1)), out: Math.min(unit.out, end) };
    if (use.out <= use.in) continue;
    if (unit.transition) use.transition = unit.transition;
    if (unit.cf_edge) use.cf_edge = unit.cf_edge;
    if (unit.cf_mute) use.cf_mute = true;
    if (unit.cf_group) use.cf_group = unit.cf_group;
    uses.push(use);
    timeline.push(...flattenUse(use, nest, len));
  }
  project.cf_nest_uses = uses;
  project.timeline = timeline;
}

/** Nest the items `ids` of the main track. Returns the new nest, or a reason it cannot be done. */
export function makeNest(project, ids, len, uid) {
  if (project.cf_view) return "Nesting works on the main track. Go back to Sequence first.";
  const chosen = project.timeline.filter((i) => ids.has(i.id));
  if (!chosen.length) return "Select the clips to nest first.";
  if (chosen.some((i) => i.cf_nest)) return "A nest cannot hold another nest yet. Select plain clips.";
  const a = Math.min(...chosen.map((i) => i.start)), b = Math.max(...chosen.map((i) => i.start + len(i)));
  if (project.timeline.some((i) => !ids.has(i.id) && i.start < b && i.start + len(i) > a)) return "Select clips that sit next to each other: another clip lies between them.";
  const list = units(project).filter((u) => !ids.has(u.id));
  project.cf_nests = project.cf_nests || [];
  project.cf_nest_uses = project.cf_nest_uses || [];
  const first = chosen.reduce((x, y) => (y.start < x.start ? y : x));
  const last = chosen.reduce((x, y) => (y.start + len(y) > x.start + len(x) ? y : x));
  const nest = { id: uid("n"), name: "Nest " + (project.cf_nests.length + 1), items: chosen.map((i) => ({ ...clone(i), start: i.start - a })) };
  const use = { id: uid("u"), cf_use: nest.id, start: a, in: 0, out: b - a };
  const lead = nest.items.find((i) => i.id === first.id);
  if (lead.transition) {
    use.transition = lead.transition;   // the cut into the nest belongs to the main track
    delete lead.transition;
  }
  const tail = nest.items.find((i) => i.id === last.id);
  const edge = {};
  if (lead.cf_edge?.in) { edge.in = lead.cf_edge.in; delete lead.cf_edge.in; if (!Object.keys(lead.cf_edge).length) delete lead.cf_edge; }
  if (tail.cf_edge?.out) { edge.out = tail.cf_edge.out; delete tail.cf_edge.out; if (!Object.keys(tail.cf_edge).length) delete tail.cf_edge; }
  if (Object.keys(edge).length) use.cf_edge = edge;
  project.cf_nests.push(nest);
  list.push(use);
  commit(project, list, len);
  return nest;
}

/** Put a nest's pieces back on the main track as plain clips. */
export function unnest(project, useId, len) {
  const list = units(project).flatMap((u) => {
    if (u.id !== useId) return [u];
    const nest = (project.cf_nests || []).find((n) => n.id === u.cf_use);
    return flattenUse({ ...u, nest: u.cf_use }, nest, len).map((p) => {
      delete p.cf_nest;
      return p;
    });
  });
  commit(project, list, len);
}

export const openNest = (project) => project?.cf_view?.nest || null;

/** Open a nest's tab: its items become the timeline, the main track waits in cf_view. */
export function enter(project, nestId, len) {
  if (project.cf_view) leave(project, len);
  const nest = (project.cf_nests || []).find((n) => n.id === nestId);
  if (!nest) return false;
  project.cf_view = { nest: nestId, main: project.timeline };
  project.timeline = nest.items;
  return true;
}

/** Back to the main track: the nest keeps what was edited, and every use of it is rebuilt from it. */
export function leave(project, len) {
  const view = project.cf_view;
  if (!view) return;
  const nest = (project.cf_nests || []).find((n) => n.id === view.nest);
  if (nest) nest.items = project.timeline;
  project.timeline = view.main;
  delete project.cf_view;
  commit(project, units(project), len);
}

/** The stored form of the project, for a save. */
export function outgoing(project, len) {
  if (!project?.cf_view) return project;
  const copy = clone(project);
  leave(copy, len);
  return copy;
}

/** The server's copy, with the nest that is open in this editor kept open. */
export function incoming(project, current, len) {
  const id = openNest(current);
  if (id && project && !project.cf_view) enter(project, id, len);
  return project;
}

// ---- the editor side ---------------------------------------------------------------------------------------------

let tools = null, extra = null, timeline = null;
const t = () => tools();
const S = () => t().state;
const len = (item) => extra.itemLength(item);
const nestOf = (id) => (S().project.cf_nests || []).find((n) => n.id === id) || null;

/** Open a nest's tab, or the main track with null. */
export function show(nestId) {
  const project = S().project;
  if (openNest(project) === nestId) return;
  if (nestId) enter(project, nestId, len);
  else leave(project, len);
  S().item = null;
  S().gap = null;
  timeline.selected(null);
  extra.seek(0);
  extra.renderAll();
}

/** The tabs above the timeline: Sequence and one per nest, shown once a project has a nest. */
export function tabs() {
  const project = S().project;
  if (project) unnestButton();
  const nests = project?.cf_nests || [];
  let bar = document.getElementById("cfNestTabs");
  if (!nests.length) {
    bar?.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "cfNestTabs";
    bar.className = "group cf-nest-tabs";
    bar.setAttribute("role", "tablist");
    bar.setAttribute("aria-label", "Sequence and nests");
    document.querySelector(".tl-tools .group[aria-label='Edit']")?.after(bar);
  }
  const open = openNest(project);
  const tab = (id, name) => {
    const button = document.createElement("button");
    button.className = "cf-nest-tab";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(open === id));
    button.textContent = name;
    button.title = id ? "Open " + name + " (double-click to rename)" : "The main timeline";
    button.addEventListener("click", () => show(id));
    if (id) button.addEventListener("dblclick", () => rename(button, id));
    return button;
  };
  bar.replaceChildren(tab(null, "Sequence"), ...nests.map((n) => tab(n.id, n.name)));
}

function rename(button, id) {
  const nest = nestOf(id);
  if (!nest) return;
  const input = document.createElement("input");
  input.className = "cf-nest-name";
  input.value = nest.name;
  input.setAttribute("aria-label", "Name of the nest");
  const done = (keep) => {
    const name = input.value.trim();
    if (keep && name && name !== nest.name) {
      t().checkpoint();
      nest.name = name.slice(0, 60);
      t().save();
    }
    extra.renderTimeline();
  };
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") done(true);
    if (event.key === "Escape") done(false);
  });
  input.addEventListener("blur", () => done(true));
  button.replaceWith(input);
  input.focus();
  input.select();
}

/** A nest's pieces on the main track: a band, the nest's name on its first piece, double-click opens it. */
export function decorate(block, item) {
  if (item.cf_group) block.classList.add("cf-grouped");   // cf-timeline.js groups
  if (!item.cf_nest) return;
  block.classList.add("cf-nested");
  if (item.cf_nest.first) block.classList.add("cf-first");
  if (item.cf_nest.last) block.classList.add("cf-last");
  const nest = nestOf(item.cf_nest.nest);
  // One clip to the eye: the nest's name on its first piece in place of the inner clip names (user 2026-11-30).
  const name = block.querySelector(".name");
  if (name && item.cf_nest.first && nest) {
    name.textContent = nest.name;
    name.classList.add("cf-nest-name-tag");
  }
  block.title = (nest ? nest.name : "Nest") + ": double-click to open it";   // cf-timeline.press sees the double-click
}

/** The Unnest button beside the edit tools, shown only while a nest is selected (DS rule 26). */
function unnestButton() {
  const project = S().project;
  const piece = !openNest(project) && project.timeline.find((i) => i.id === S().item && i.cf_nest);
  let button = document.getElementById("cfUnnest");
  if (!piece || timeline.sound.pictureLocked(project)) return button?.remove();
  if (!button) {
    button = document.createElement("button");
    button.id = "cfUnnest";
    button.className = "quiet";
    button.textContent = "Unnest";
    button.addEventListener("click", () => {
      const live = S().project.timeline.find((i) => i.id === S().item && i.cf_nest);
      if (live) unnestUse(live.cf_nest.use);
    });
    document.querySelector(".tl-tools .group[aria-label='Edit']")?.after(button);
  }
  button.title = "Put the clips of " + (nestOf(piece.cf_nest.nest)?.name || "the nest") + " back on the timeline";
}

function unnestUse(useId) {
  t().checkpoint();
  unnest(S().project, useId, len);
  timeline.selected(null);
  S().item = null;
  t().save();
  extra.renderAll();
}

/** Rows for a clip's right-click menu. */
export function menu(item, act) {
  if (openNest(S().project) || timeline.sound.pictureLocked(S().project)) return [];
  if (item.cf_nest) {
    const name = nestOf(item.cf_nest.nest)?.name || "the nest";
    return [act("Open " + name, () => show(item.cf_nest.nest)), act("Unnest", () => unnestUse(item.cf_nest.use)), ...timeline.groupRows(item, act)];
  }
  if (timeline.v2.isV2(S().project, item.id)) return timeline.groupRows(item, act);   // nests are made on Picture (V1)
  const ids = new Set([...timeline.chosen()].filter((id) => !timeline.v2.isV2(S().project, id)));
  if (!ids.has(item.id)) ids.add(item.id);
  return [act(ids.size > 1 ? "Nest the " + ids.size + " selected clips" : "Nest this clip", () => nestThese(ids)), ...timeline.groupRows(item, act)];
}

function nestThese(ids) {
  t().checkpoint();
  const made = makeNest(S().project, ids, len, t().uid);
  if (typeof made === "string") return problem.needs("The clips were not nested", made);
  timeline.selected(null);
  S().item = null;
  t().save();
  extra.renderAll();
  t().toast(made.name + " holds " + made.items.length + (made.items.length === 1 ? " clip" : " clips") + ". Double-click it to open it in its own tab.", false, t().undoAction);
}

/** Dragging the outer edge of a nest on the main track: the window into the nest grows or shrinks. With ripple the
 *  clips after it move along; without, a longer nest covers its neighbour on release. Returns true when it took the press. */
export function trim(event, item) {
  const side = event.target.classList?.contains("edge") ? (event.target.classList.contains("l") ? "l" : "r") : null;
  if (!item.cf_nest || !side || event.button !== 0) return false;
  if ((side === "l" && !item.cf_nest.first) || (side === "r" && !item.cf_nest.last)) return false;
  event.preventDefault();
  const project = S().project;
  const base = clone(units(project));
  const use = base.find((u) => u.id === item.cf_nest.use);
  const nest = nestOf(item.cf_nest.nest);
  if (!use || !nest) return true;
  const most = nestLength(nest, len), size = unitLength(len);
  const x0 = event.clientX, oldEnd = use.start + size(use);
  let changed = false, lastIn = use.in, lastOut = use.out, lastStart = use.start;
  const pieceEls = [...document.querySelectorAll('.block[data-item]')].filter((el) => {
    const it = project.timeline.find((p) => p.id === el.dataset.item);
    return it?.cf_nest?.use === use.id;
  });
  const baseLefts = pieceEls.map((el) => parseFloat(el.style.left) || 0);
  const baseWidths = pieceEls.map((el) => parseFloat(el.style.width) || 0);
  startDrag(event, (ev) => {
    const rawD = Math.round((ev.clientX - x0) / S().zoom);
    const d = side === "l" ? Math.max(-use.start, Math.max(-use.in, Math.min(rawD, use.out - MIN - use.in))) : Math.max(use.in + MIN - use.out, Math.min(rawD, most - use.out));
    if (!d && !changed) return;
    if (!changed) t().checkpoint();
    changed = true;
    if (side === "l") {
      lastIn = use.in + d;
      lastStart = use.start + d;
    } else {
      lastOut = use.out + d;
    }
    const pxDelta = d * S().zoom;
    pieceEls.forEach((el, idx) => {
      if (side === "l") {
        if (idx === 0) {
          el.style.left = baseLefts[idx] + pxDelta + "px";
          el.style.width = Math.max(4, baseWidths[idx] - pxDelta) + "px";
        }
      } else if (idx === pieceEls.length - 1) {
        el.style.width = Math.max(4, baseWidths[idx] + pxDelta) + "px";
      }
    });
  }, () => {
    if (!changed) return;
    const list = clone(base);
    const mine = list.find((u) => u.id === use.id);
    mine.in = lastIn;
    mine.out = lastOut;
    mine.start = lastStart;
    if (side === "r" && timeline.rippleOn()) {
      const shift = size(mine) - size(use);
      for (const other of list) if (other !== mine && other.start >= oldEnd - (other.transition?.frames || 0)) other.start = Math.max(0, other.start + shift);
    }
    if (side === "l" && timeline.rippleOn()) {   // the front of a nest ripples once it is let go, like a clip's
      timeline.rippleFront(list, mine, use.start, oldEnd, size(use), size);
      commit(project, list, len);
    } else if (side === "l" || !timeline.rippleOn()) {
      commit(project, timeline.overwrite(list, new Set([use.id]), size, t().uid), len);
    } else {
      commit(project, list, len);
    }
    t().save();
    extra.renderTimeline();
    extra.showFrame();
  });
  return true;
}

export function bind(toolsFn, extras, timelineSide) {
  tools = toolsFn;
  extra = extras;
  timeline = timelineSide;
}

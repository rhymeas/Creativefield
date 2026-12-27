// CreativeField: the Effects panel (user 2026-11-29, Premiere-style). Standard cinematic effects sit in the left
// panel and are dragged onto the timeline:
//   - Drop one on a cut and it becomes the transition between the two clips (the editor's own item.transition).
//   - Drop one on a clip edge with nothing next to it (film start or end, or a clip after a gap) and it becomes an edge
//     fade (item.cf_edge): the clip comes in from black, or white for Dip to white, and goes back out the same way.
// A click on a tile puts the effect on the cut nearest the playhead. Each applied effect shows on its clip with a
// handle: drag it to set how long the effect runs, and use x to remove it. cf_effects.py renders the same list on export.
//
// States of one cut or edge: none -> applied {type, frames} (drop or click) -> resized (handle) -> none (x or "None").

import * as problem from "./cf-problem.js";

export const EFFECTS = [
  { id: "dissolve", name: "Cross dissolve", group: "Dissolve", frames: 12 },
  { id: "black", name: "Dip to black", group: "Dissolve", frames: 24 },
  { id: "white", name: "Dip to white", group: "Dissolve", frames: 24 },
  { id: "blur", name: "Blur dissolve", group: "Dissolve", frames: 12 },
  { id: "wipe", name: "Wipe", group: "Motion", frames: 12 },
  { id: "slide", name: "Slide", group: "Motion", frames: 12 },
  { id: "zoom", name: "Zoom in", group: "Motion", frames: 12 },
  { id: "iris", name: "Iris", group: "Motion", frames: 16 },
];
const BY_ID = Object.fromEntries(EFFECTS.map((e) => [e.id, e]));
const TYPE = "application/x-cf-effect";
const MIN = 2;

export const effectName = (id) => BY_ID[id]?.name || id;

/** The options of the inspector's "Transition in" list. */
export function choices() {
  return [["none", "None"], ...EFFECTS.map((e) => [e.id, e.name])];
}

let tools = null, extra = null;
const t = () => tools();

// ---- where an effect lands -------------------------------------------------------------------------------------

const sorted = () => [...t().state.project.timeline].sort((a, b) => a.start - b.start);
const len = (item) => extra.itemLength(item);
const end = (item) => t().itemEnd(item);

/** The clip that starts where this one ends (or overlaps it through its transition), or null. */
function after(item) {
  return sorted().find((o) => o !== item && o.start >= item.start && o.start <= end(item) && o.start > item.start) || null;
}
function before(item) {
  const prev = extra.previousItem(item);
  return prev && end(prev) >= item.start ? prev : null;
}

/** What a drop at this frame means: {kind: "cut", item} (transition into item) or {kind: "edge", item, side}. */
export function target(frame) {
  const items = sorted();
  const under = items.filter((i) => frame >= i.start && frame < end(i));
  const item = under[under.length - 1] || nearest(items, frame);
  if (!item) return null;
  const side = frame - item.start < len(item) / 2 ? "in" : "out";
  if (side === "in") return before(item) ? { kind: "cut", item, at: item.start } : { kind: "edge", item, side, at: item.start };
  const next = after(item);
  return next ? { kind: "cut", item: next, at: next.start } : { kind: "edge", item, side, at: end(item) };
}
function nearest(items, frame) {
  let best = null, gap = Infinity;
  for (const i of items) {
    const d = Math.min(Math.abs(frame - i.start), Math.abs(frame - end(i)));
    if (d < gap) { gap = d; best = i; }
  }
  return gap * t().state.zoom < 40 ? best : null;
}

// ---- applying ------------------------------------------------------------------------------------------------

export function setEdge(item, side, type, frames) {
  const edge = { ...(item.cf_edge || {}) };
  if (!type || type === "none") delete edge[side];
  else edge[side] = { type, frames: Math.max(MIN, Math.min(Math.round(frames), len(item))) };
  if (Object.keys(edge).length) item.cf_edge = edge;
  else delete item.cf_edge;
  t().save();
  extra.renderTimeline();
  extra.showFrame();
}

function apply(spot, id) {
  const effect = BY_ID[id];
  if (!spot || !effect) return;
  t().checkpoint();
  if (spot.kind === "cut") extra.setTransition(spot.item, id, spot.item.transition?.frames || effect.frames);
  else setEdge(spot.item, spot.side, id, spot.item.cf_edge?.[spot.side]?.frames || effect.frames);
  t().toast(effect.name + (spot.kind === "cut" ? " on the cut" : spot.side === "in" ? " at the start of the clip" : " at the end of the clip"));
}

// ---- the panel -----------------------------------------------------------------------------------------------

function panel() {
  const bin = document.querySelector("aside.bin");
  if (!bin || document.getElementById("cfEffects")) return;
  const open = (() => { try { return localStorage.getItem("h3take.cf.effects") !== "closed"; } catch (_) { return true; } })();
  const head = document.createElement("div");
  head.className = "panel-head cast-head cf-fx-head";
  const title = document.createElement("h2");
  const fold = document.createElement("button");
  fold.className = "cf-fx-fold";
  fold.setAttribute("aria-expanded", String(open));
  fold.textContent = "Effects";
  fold.title = "Drag an effect onto a cut or a clip edge. Click one to put it on the cut nearest the playhead.";
  title.append(fold);
  head.append(title);
  const list = document.createElement("div");
  list.id = "cfEffects";
  list.className = "cf-fx";
  list.hidden = !open;
  for (const group of ["Dissolve", "Motion"]) {
    const label = document.createElement("p");
    label.className = "cf-fx-group";
    label.textContent = group;
    list.append(label);
    for (const effect of EFFECTS.filter((e) => e.group === group)) list.append(tile(effect));
  }
  fold.addEventListener("click", () => {
    list.hidden = !list.hidden;
    fold.setAttribute("aria-expanded", String(!list.hidden));
    try { localStorage.setItem("h3take.cf.effects", list.hidden ? "closed" : "open"); } catch (_) { /* fine */ }
  });
  const cast = document.getElementById("cast");
  const anchor = cast?.nextElementSibling;   // after the references, before the hidden file inputs
  bin.insertBefore(head, anchor || null);
  bin.insertBefore(list, anchor || null);
}

function tile(effect) {
  const button = document.createElement("button");
  button.className = "cf-fx-tile";
  button.draggable = true;
  button.dataset.fx = effect.id;
  button.title = effect.name + ", " + effect.frames + " frames by default. Drag onto a cut or clip edge, or click for the cut at the playhead.";
  const thumb = document.createElement("span");
  thumb.className = "cf-fx-thumb";
  thumb.dataset.fx = effect.id;
  thumb.append(document.createElement("i"));
  const name = document.createElement("span");
  name.textContent = effect.name;
  button.append(thumb, name);
  button.addEventListener("dragstart", (event) => {
    event.dataTransfer.setData(TYPE, effect.id);
    event.dataTransfer.setData("text/plain", effect.name);
    event.dataTransfer.effectAllowed = "copy";
  });
  button.addEventListener("click", () => {
    const spot = target(t().state.playhead);
    if (!spot) return problem.needs("No clip for the effect", "Put a clip on the timeline first.");
    apply(spot, effect.id);
  });
  return button;
}

// ---- dropping on the timeline ----------------------------------------------------------------------------------

function dropZone() {
  const lane = document.getElementById("laneV");
  if (!lane || lane.dataset.cfFx) return;
  lane.dataset.cfFx = "1";
  let ghost = null;
  const ours = (event) => [...(event.dataTransfer?.types || [])].includes(TYPE);
  const frameAt = (event) => Math.max(0, (event.clientX - lane.getBoundingClientRect().left) / t().state.zoom);
  const clear = () => { ghost?.remove(); ghost = null; };
  lane.addEventListener("dragover", (event) => {
    if (!ours(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    event.dataTransfer.dropEffect = "copy";
    const spot = target(frameAt(event));
    if (!spot) return clear();
    if (!ghost) {
      ghost = document.createElement("div");
      ghost.className = "cf-fx-ghost";
      lane.append(ghost);
    }
    ghost.style.left = spot.at * t().state.zoom + "px";
    ghost.dataset.kind = spot.kind === "cut" ? "cut" : spot.side;
    ghost.textContent = spot.kind === "cut" ? "Cut" : spot.side === "in" ? "Start" : "End";
  }, true);
  lane.addEventListener("dragleave", (event) => { if (ours(event) && !lane.contains(event.relatedTarget)) clear(); }, true);
  lane.addEventListener("drop", (event) => {
    if (!ours(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    clear();
    apply(target(frameAt(event)), event.dataTransfer.getData(TYPE));
  }, true);
}

// ---- marks and handles on the clips ------------------------------------------------------------------------------

/** Called for every clip block the timeline draws. */
export function decorate(block, item) {
  if (!tools) return;
  const zoom = t().state.zoom;
  if (item.transition) {
    const frames = item.transition.frames;
    const mark = block.querySelector(".tr");
    if (mark) mark.title = effectName(item.transition.type) + ", " + frames + " frames (" + (frames / t().FPS).toFixed(2) + " s)";
    block.append(handle(frames * zoom, "cut", item, () => item.transition.frames,
      (f) => extra.setTransition(item, item.transition.type, f), +1));
    block.append(remove(4, () => { t().checkpoint(); extra.setTransition(item, "none", 0); }, effectName(item.transition.type)));
  }
  for (const [side, edge] of Object.entries(item.cf_edge || {})) {
    const width = edge.frames * zoom;
    const mark = document.createElement("div");
    mark.className = "cf-fx-edge " + side + (edge.type === "white" ? " white" : "");
    mark.style.width = width + "px";
    mark.title = effectName(edge.type) + (side === "in" ? " in, " : " out, ") + edge.frames + " frames (" + (edge.frames / t().FPS).toFixed(2) + " s)";
    block.append(mark);
    const x = side === "in" ? width : len(item) * zoom - width;
    block.append(handle(x, side, item, () => item.cf_edge?.[side]?.frames || MIN,
      (f) => setEdge(item, side, item.cf_edge[side].type, f), side === "in" ? +1 : -1));
    block.append(remove(side === "in" ? 4 : len(item) * zoom - 18, () => { t().checkpoint(); setEdge(item, side, "none"); }, effectName(edge.type)));
  }
}

function remove(x, run, name) {
  const button = document.createElement("button");
  button.className = "cf-fx-x";
  button.style.left = x + "px";
  button.textContent = "×";
  button.title = "Remove " + name;
  button.setAttribute("aria-label", "Remove " + name);
  button.addEventListener("pointerdown", (event) => event.stopPropagation());
  button.addEventListener("click", (event) => { event.stopPropagation(); run(); });
  return button;
}

let tip = null;
function handle(x, kind, item, frames, set, direction) {
  const grip = document.createElement("div");
  grip.className = "cf-fx-handle " + kind;
  grip.style.left = x - 4 + "px";
  grip.title = "Drag to set how long the effect runs";
  grip.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    t().checkpoint();
    const x0 = event.clientX, f0 = frames();
    let last = f0;
    tip = tip || document.createElement("div");
    tip.className = "cf-fx-tip";
    document.body.append(tip);
    const show = (ev, f) => {
      tip.textContent = f + " frames · " + (f / t().FPS).toFixed(2) + " s";
      Object.assign(tip.style, { left: ev.clientX + 12 + "px", top: ev.clientY - 28 + "px" });
    };
    show(event, f0);
    const move = (ev) => {
      const f = Math.max(MIN, Math.round(f0 + direction * (ev.clientX - x0) / t().state.zoom));
      if (f !== last) { last = f; set(f); }
      show(ev, frames());
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      tip?.remove();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
  return grip;
}

// ---- the preview -------------------------------------------------------------------------------------------------

/** The editor's transition preview for the kinds it does not know. Returns true when it drew the frame. */
export function mix(kind, p, front, back) {
  const own = ["white", "slide", "zoom", "blur", "iris"];
  if (!own.includes(kind)) return false;
  back.style.clipPath = "";
  back.style.opacity = "";
  if (kind === "white") {   // the white sheet itself is drawn by watch()
    front.style.opacity = p < 0.5 ? "1" : "0";
    back.style.opacity = p < 0.5 ? "0" : "1";
  } else if (kind === "slide") {
    front.style.transform = "translateX(" + -p * 100 + "%)";
    back.style.transform = "translateX(" + (1 - p) * 100 + "%)";
  } else if (kind === "zoom") {
    front.style.transform = "scale(" + (1 + p * 0.6) + ")";
    front.style.opacity = String(1 - p);
    back.style.opacity = String(p);
  } else if (kind === "blur") {
    const b = Math.sin(p * Math.PI) * 14;
    front.style.filter = back.style.filter = "blur(" + b.toFixed(1) + "px)";
    back.style.opacity = String(p);
  } else if (kind === "iris") {
    back.style.clipPath = "circle(" + p * 75 + "% at 50% 50%)";
  }
  return true;
}

/** Resets what mix() set; the editor calls it with its own reset. */
export function reset(video) {
  video.style.transform = "";
  video.style.filter = "";
}

let overlay = null, overlayHeld = false;
let lastFrame = -1, lastTlRef = null, lastTlLen = -1, cachedItems = null, lastSource = false;
function overlayAt(alpha, colour) {
  if (!overlay) return;
  overlayHeld = alpha > 0;
  overlay.style.background = colour;
  overlay.style.opacity = String(Math.max(0, Math.min(1, alpha)));
}

// The edge fades in the preview: a black or white sheet over the viewer, as thick as the fade is at the playhead.
function watch() {
  const front = extra.front();
  const stage = front?.parentElement;
  if (!stage || overlay) return;
  overlay = document.createElement("div");
  overlay.className = "cf-fx-overlay";
  stage.append(overlay);
  const update = () => {
    const s = t().state;
    if (!s.project || s.source) {
      if (overlayHeld || !lastSource) { overlayAt(0, "black"); lastSource = true; }
      return;
    }
    const tl = s.project.timeline;
    const frame = s.playhead;
    if (!lastSource && frame === lastFrame && tl === lastTlRef && tl.length === lastTlLen) return;
    lastSource = false;
    if (tl !== lastTlRef || tl.length !== lastTlLen) {
      cachedItems = sorted().filter((i) => i.transition || i.cf_edge);
      lastTlRef = tl;
      lastTlLen = tl.length;
    }
    lastFrame = frame;
    if (!cachedItems.length) { if (overlayHeld) overlayAt(0, "black"); return; }
    let lo = 0, hi = cachedItems.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cachedItems[mid].start <= frame) lo = mid + 1; else hi = mid; }
    const active = [];
    for (let k = lo - 1; k >= 0; k--) {
      const i = cachedItems[k];
      if (end(i) > frame) active.push(i);
      else if (frame - i.start > 600) break;
    }
    const coming = active.find((i) => i.transition && frame < i.start + i.transition.frames);
    if (coming && BY_ID[coming.transition.type] && coming.transition.type === "white") {
      return overlayAt(1 - Math.abs(((frame - coming.start) / coming.transition.frames) * 2 - 1), "white");
    }
    let alpha = 0, colour = "black";
    for (const i of active) {
      for (const [side, edge] of Object.entries(i.cf_edge || {})) {
        const into = side === "in" ? frame - i.start : end(i) - 1 - frame;
        if (into < edge.frames) {
          const a = 1 - into / edge.frames;
          if (a > alpha) { alpha = a; colour = edge.type === "white" ? "white" : "black"; }
        }
      }
    }
    if (active.length || overlayHeld) overlayAt(alpha, colour);
  };
  let timer = 0;
  const tick = () => {
    update();
    const s = t().state;
    const playing = Boolean(s?.playing || (front && !front.paused));
    if (playing) timer = requestAnimationFrame(tick);
    else timer = 0;
  };
  const wake = () => { if (!timer) timer = requestAnimationFrame(tick); };
  stage.addEventListener("play", wake, true);
  window.addEventListener("pointerup", wake, { passive: true });
  window.addEventListener("keydown", wake, { passive: true });
  new MutationObserver(() => update()).observe(stage, { attributes: true, attributeFilter: ["class"] });
  update();
}

export function bind(get, more) {
  tools = get;
  extra = more;
  panel();
  dropZone();
  setTimeout(watch, 0);   // the editor's viewer videos are declared further down its module
}

// CreativeField: VFX without code (user 2026-11-30). The Effects panel gets ready-made VFX (cf-vfx-presets.js: titles,
// lower thirds, typed text, film grain, blur, colour correction, vignette, glow, flash, fade, shake), each with sliders
// in the VFX panel.
//   - Drag one onto empty space on the VFX row: a VFX clip of that effect appears there (its usual length, fitted
//     between its neighbours). Drop it onto a VFX clip: that clip takes the effect and keeps its place and length.
//     Click one: it goes on the VFX row at the playhead.
//   - Drag across the empty VFX row: an empty VFX clip of that length (it shows the picture below unchanged until an
//     effect is dropped on it, or its code is written).
//   - These clips render themselves (keep): a new one, one whose sliders moved, or one whose picture below changed is
//     queued a moment after the change, and the editor's own VFX render (serveEffectRequests) makes its take, so the
//     export always has it. VFX clips written by hand or by an agent keep the Render button as before.
// States of a ready-made clip: todo / stale (waiting a moment) -> queued -> rendering -> rendered; an error stops it.

import { PRESETS, presetOf } from "./cf-vfx-presets.js";
import { CUT_TO_VFX } from "./cf-vfx-cuts.js";
import { enhance } from "./cf-fxpanel.js";   // folding groups and search in the Effects panel

const TYPE = "application/x-cf-vfx";
const CUT = "application/x-cf-effect";   // a cut transition dragged from the panel (cf-effects.js)
const SETTLE = 1500;   // ms a change must rest before a ready-made clip renders again
const GLYPH = { empty: "", title: "T", lower: "L", typewriter: "Ab", grain: "::", blur: "~", colour: "C", vignette: "O", glow: "*",
  flash: "!", fade: "F", shake: "S", whip: ">>", rgb: "RGB", glitch: "#", flip: "|", punch: "+", spin: "@", motionrgb: "RGB~" };

let tools = null, extra = null;
const t = () => tools();
const S = () => t().state;

function newId() {
  return "x" + Math.random().toString(16).slice(2, 10);
}

/** A ready-made VFX clip on the VFX row at `start`, `frames` long, fitted between its neighbours. Returns it or null. */
function place(preset, start, frames) {
  const project = S().project;
  if (project.cf_view) return t().toast("VFX clips go on the Sequence tab."), null;
  const effects = project.effects || (project.effects = []);
  const effect = { id: newId(), name: preset.name, start: Math.max(0, Math.round(start)), frames: Math.max(6, Math.round(frames)),
    source: preset.source, params: {}, rev: 1, takes: [], active: null, cf_auto: true, cf_preset: preset.id };
  [effect.start, effect.frames] = extra.effectRoom(effect, effect.start, effect.frames);
  if (effects.some((e) => effect.start < e.start + e.frames && e.start < effect.start + effect.frames)) {
    t().toast("There is no room on the VFX row there. Move a VFX clip, or drop the effect onto it.");
    return null;
  }
  t().checkpoint();
  effects.push(effect);
  t().save();
  show(effect);
  return effect;
}

/** A VFX clip takes a ready-made effect (with settings to start from); it keeps its place and length. */
function restyle(effect, preset, params = {}, name = preset.name) {
  t().checkpoint();
  Object.assign(effect, { source: preset.source, params: { ...params }, name, cf_auto: true, cf_preset: preset.id });
  delete effect.queued;
  extra.touchEffect(effect);
  t().save();
  show(effect);
}

/** Select the clip and put the playhead in it: the viewer draws it and its sliders show (the editor reads a VFX
 *  clip's controls while the playhead is over it). */
function show(effect) {
  extra.selectEffect(effect.id);
  const at = S().playhead;
  if (at < effect.start || at >= effect.start + effect.frames) t().seek(effect.start + Math.min(12, Math.floor(effect.frames / 2)));
}

const frameAt = (lane, x) => Math.max(0, (x - lane.getBoundingClientRect().left) / S().zoom);

/** The cut nearest to a frame: where a clip of either picture line starts or ends (not frame 0). null without one. */
export function nearestCut(items, frame, len) {
  let best = null;
  for (const item of items) {
    for (const at of [item.start, item.start + len(item)]) {
      if (at > 0 && (best === null || Math.abs(at - frame) < Math.abs(best - frame))) best = at;
    }
  }
  return best;
}

/** A transition goes centred on the cut nearest to `frame`; any other effect goes at `frame`. */
function drop(preset, frame) {
  const frames = Math.max(6, Math.round(preset.seconds * t().FPS));
  if (!preset.transition) return place(preset, frame, frames);
  const project = S().project;
  const cut = nearestCut([...(project.timeline || []), ...(project.cf_view ? [] : project.cf_v2 || [])], frame, (i) => t().itemEnd(i) - i.start);
  if (cut === null) return t().toast("Put two clips on the timeline first: a transition goes on a cut.");
  return place(preset, cut - Math.floor(frames / 2), frames);
}

// ---- the Effects panel -----------------------------------------------------------------------------------------

function tiles() {
  const list = document.getElementById("cfEffects");
  if (!list) return false;
  if (list.querySelector(".cf-vfx-tile")) return enhance();
  for (const [group, label] of [["Transitions", "Social transitions"], ["Text", "Titles and text"], ["Look", "Look"], ["Motion", "VFX motion"]]) {
    const head = document.createElement("p");
    head.className = "cf-fx-group";
    head.textContent = label;
    list.append(head);
    for (const preset of PRESETS.filter((p) => p.group === group)) list.append(tile(preset));
  }
  return enhance();
}

function tile(preset) {
  const button = document.createElement("button");
  button.className = "cf-fx-tile cf-vfx-tile";
  button.draggable = true;
  button.title = preset.about + (preset.transition ? ". Drag onto a cut (it snaps to the nearest one); click for the cut nearest the playhead."
    : ". Drag onto the VFX row, or onto a VFX clip to change it; click for the playhead.");
  const thumb = document.createElement("span");
  thumb.className = "cf-fx-thumb";
  thumb.dataset.vfx = preset.id;
  const glyph = document.createElement("i");
  glyph.textContent = GLYPH[preset.id] ?? "";
  thumb.append(glyph);
  const name = document.createElement("span");
  name.textContent = preset.name;
  button.append(thumb, name);
  button.addEventListener("dragstart", (event) => {
    event.dataTransfer.setData(TYPE, preset.id);
    event.dataTransfer.setData("text/plain", preset.name);
    event.dataTransfer.effectAllowed = "copy";
  });
  button.addEventListener("click", () => drop(preset, S().playhead));
  return button;
}

// ---- the VFX row ----------------------------------------------------------------------------------------------

function ghostOn(lane, start, frames) {
  let ghost = lane.querySelector(".cf-span-ghost");
  if (!ghost) {
    ghost = document.createElement("div");
    ghost.className = "cf-span-ghost";
    lane.append(ghost);
  }
  Object.assign(ghost.style, { left: start * S().zoom + "px", width: Math.max(6, frames) * S().zoom + "px" });
  ghost.textContent = (frames / t().FPS).toFixed(1) + " s";
  return ghost;
}

function bindRow() {
  const lane = document.getElementById("laneX");
  if (!lane || lane.dataset.cfVfx) return;
  lane.dataset.cfVfx = "1";
  // The panel's cut transitions (cf-effects.js) are taken here too: on a VFX clip they become its look (cf-vfx-cuts.js).
  const ours = (event) => [...(event.dataTransfer?.types || [])].some((type) => type === TYPE || type === CUT);
  lane.addEventListener("dragover", (event) => {
    if (!ours(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    const onClip = event.target.closest?.(".fx[data-effect]");
    lane.querySelector(".cf-span-ghost")?.remove();
    for (const block of lane.querySelectorAll(".fx.drop-hot")) block.classList.remove("drop-hot");
    if (onClip) onClip.classList.add("drop-hot");
    else ghostOn(lane, frameAt(lane, event.clientX), 3 * t().FPS);
  });
  const clear = () => {
    lane.querySelector(".cf-span-ghost")?.remove();
    for (const block of lane.querySelectorAll(".fx.drop-hot")) block.classList.remove("drop-hot");
  };
  lane.addEventListener("dragleave", (event) => { if (!lane.contains(event.relatedTarget)) clear(); });
  lane.addEventListener("drop", (event) => {
    if (!ours(event)) return;
    event.preventDefault();
    clear();
    const cut = CUT_TO_VFX[event.dataTransfer.getData(CUT)];
    const preset = presetOf(cut ? cut.preset : event.dataTransfer.getData(TYPE));
    if (!preset) return;
    const onClip = event.target.closest?.(".fx[data-effect]");
    const effect = onClip && (S().project.effects || []).find((e) => e.id === onClip.dataset.effect);
    const named = cut ? event.dataTransfer.getData("text/plain") || preset.name : preset.name;   // "Dip to black", not "Flash"
    if (effect) restyle(effect, preset, cut?.params, named);
    else if (cut) { const made = place(preset, frameAt(lane, event.clientX), preset.seconds * t().FPS); if (made) restyle(made, preset, cut.params, named); }
    else drop(preset, frameAt(lane, event.clientX));
  });
  // A drag across the empty row makes an empty VFX clip of that length; a click does nothing new.
  lane.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target !== lane) return;
    const x0 = event.clientX, from = frameAt(lane, x0);
    let moved = false, span = null;
    const move = (ev) => {
      if (!moved && Math.abs(ev.clientX - x0) < 6) return;
      moved = true;
      const to = frameAt(lane, ev.clientX);
      span = { start: Math.min(from, to), frames: Math.abs(to - from) };
      ghostOn(lane, span.start, span.frames);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      lane.querySelector(".cf-span-ghost")?.remove();
      if (span) place(presetOf("empty"), span.start, Math.max(6, span.frames));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
}

const ours = (event) => [...(event.dataTransfer?.types || [])].includes(TYPE);

/** Transitions (and any ready-made effect) can be dropped on the picture lines too: they go onto the VFX row there.
 *  Picture 2's lane is made at the first redraw, so this runs again until both lanes have it. */
function bindPictures() {
  for (const id of ["laneV", "cfLaneV2"]) {
    const picture = document.getElementById(id);
    if (!picture || picture.dataset.cfVfx) continue;
    picture.dataset.cfVfx = "1";
    picture.addEventListener("dragover", (event) => {
      if (!ours(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    });
    picture.addEventListener("drop", (event) => {
      if (!ours(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const preset = presetOf(event.dataTransfer.getData(TYPE));
      if (preset) drop(preset, frameAt(picture, event.clientX));
    });
  }
}

// ---- ready-made clips render themselves ------------------------------------------------------------------------

const waiting = new Map();   // effect id -> { key, since }

/** Which ready-made clips need a render now: new or out of date, resting for SETTLE ms, not queued, no error. */
export function due(effects, stateOf, now, seen = waiting) {
  const out = [];
  for (const effect of effects || []) {
    const state = effect.cf_auto && !effect.queued && !effect.error ? stateOf(effect) : "";
    if (state !== "todo" && state !== "stale") {
      seen.delete(effect.id);
      continue;
    }
    const key = effect.rev + ":" + state;
    const was = seen.get(effect.id);
    if (!was || was.key !== key) seen.set(effect.id, { key, since: now });
    else if (now - was.since >= SETTLE) {
      seen.delete(effect.id);
      out.push(effect);
    }
  }
  return out;
}

function keep() {
  bindPictures();
  const project = S()?.project;
  if (!project || project.cf_view) return;
  // A ready-made clip follows its preset when the preset improves (its code is not shown, so nobody edited it); the
  // slider values stay.
  let updated = false;
  for (const effect of project.effects || []) {
    const preset = effect.cf_preset && presetOf(effect.cf_preset);
    if (preset && effect.source !== preset.source && !effect.queued) {
      effect.source = preset.source;
      extra.touchEffect(effect);
      updated = true;
    }
  }
  if (updated) {
    t().save();
    t().renderAll();
  }
  const ready = due(project.effects, extra.effectState, performance.now());
  if (!ready.length) return;
  for (const effect of ready) effect.queued = true;   // the editor's serveEffectRequests renders queued VFX clips
  t().save();
}

export function bind(toolsFn, extras) {
  tools = toolsFn;
  extra = extras;
  bindRow();
  if (!tiles()) setTimeout(tiles, 0);
  setInterval(keep, 1000);
}

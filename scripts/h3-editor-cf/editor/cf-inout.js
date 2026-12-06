// CreativeField: In and Out on the ruler for the export (user 2026-11-30: "add to the timeline timer row a clip in and
// clip out definer which adjusts automatically to the clip length but can be defined before export").
//   - Two brackets on the ruler. Untouched, In sits on frame 0 and Out on the cut's end, and they follow the cut as it
//     grows or shrinks (drawn dim). Dragging one sets it (it snaps to clip edges and the playhead); a double-click
//     gives it back to the cut.
//   - The export and the XML for Resolve / Premiere render only what lies between them (cf_api.export_range).
//   - Stored in the project as cf_export_range {in?, out?}: a missing end follows the cut.
// States of each mark: following the cut <-> set (dragged); a double-click goes back.

import { startDrag } from "./cf-util.js";

let tools = null;
const t = () => tools();
const S = () => t().state;

/** The marks as frames, and whether each follows the cut. Pure, for the tests. */
export function marks(range, end) {
  const set = range && typeof range === "object" ? range : {};
  const inSet = Number.isFinite(set.in), outSet = Number.isFinite(set.out);
  const safeEnd = Math.max(1, end || 1);
  let outVal = outSet ? Math.max(1, set.out) : safeEnd;
  let inVal = inSet ? Math.max(0, set.in) : 0;
  if (inVal >= outVal) {
    if (outSet && !inSet) inVal = 0;
    else if (!outSet) inVal = Math.max(0, Math.min(inVal, outVal - 1));
    else inVal = Math.max(0, outVal - 1);
  }
  return { in: inVal, out: outVal, inAuto: !inSet, outAuto: !outSet };
}

/** The frame a dragged mark lands on: the nearest edit point or playhead within reach, else where it was dropped. */
export function snapTo(frame, points, reach) {
  let best = frame, distance = reach;
  for (const p of points) if (Math.abs(p - frame) < distance) { distance = Math.abs(p - frame); best = p; }
  return Math.max(0, Math.round(best));
}

function els(content) {
  const make = (cls) => {
    let el = content.querySelector(":scope > ." + cls.split(" ").join("."));
    if (!el) {
      el = document.createElement("div");
      el.className = cls;
      content.append(el);
    }
    return el;
  };
  return { before: make("cf-io-shade before"), after: make("cf-io-shade after"), lineIn: make("cf-io-line in"),
    lineOut: make("cf-io-line out"), markIn: make("cf-io in"), markOut: make("cf-io out") };
}

function points() {
  const project = S().project;
  const out = [S().playhead, 0];
  for (const item of [...(project.timeline || []), ...(project.cf_view ? [] : project.cf_v2 || [])]) out.push(item.start, t().itemEnd(item));
  return out;
}

/** Draw the marks where they are (called with every timeline redraw). */
export function place() {
  const content = document.getElementById("tlContent");
  const project = S()?.project;
  if (!content || !project) return;
  const parts = els(content);
  if (project.cf_view) {   // a nest tab has no export of its own
    for (const el of Object.values(parts)) el.hidden = true;
    return;
  }
  const end = t().sceneEnd();
  const m = marks(project.cf_export_range, end);
  const px = (f) => f * S().zoom + "px";
  for (const el of Object.values(parts)) el.hidden = false;
  Object.assign(parts.before.style, { left: "0px", width: px(m.in) });
  Object.assign(parts.after.style, { left: px(m.out), right: "0px", width: "auto" });
  parts.lineIn.style.left = parts.markIn.style.left = px(m.in);
  parts.lineOut.style.left = parts.markOut.style.left = px(m.out);
  parts.markIn.classList.toggle("auto", m.inAuto);
  parts.markOut.classList.toggle("auto", m.outAuto);
  const time = (f) => (f / t().FPS).toFixed(2) + " s";
  parts.markIn.title = "Export In at " + time(m.in) + (m.inAuto ? ", the start of the cut" : "") + ". Drag to set it; double-click to follow the cut";
  parts.markOut.title = "Export Out at " + time(m.out) + (m.outAuto ? ", the end of the cut" : "") + ". Drag to set it; double-click to follow the cut";
  for (const [el, side] of [[parts.markIn, "in"], [parts.markOut, "out"]]) bindMark(el, side);
}

function bindMark(el, side) {
  if (el.dataset.bound) return;
  el.dataset.bound = "1";
  el.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const content = document.getElementById("tlContent");
    const box = content.getBoundingClientRect();
    const reach = 8 / S().zoom, snaps = points();
    let changed = false;
    startDrag(event, (ev) => {
      const project = S().project;
      const end = t().sceneEnd();
      const now = marks(project.cf_export_range, end);
      let frame = snapTo((ev.clientX - box.left) / S().zoom, snaps, reach);
      frame = side === "in" ? Math.min(frame, now.out - 1) : Math.max(frame, now.in + 1);
      if (!changed) t().checkpoint();
      changed = true;
      project.cf_export_range = { ...(project.cf_export_range || {}), [side]: frame };
      place();
    }, () => { if (changed) t().save(); });
  });
  el.addEventListener("dblclick", (event) => {
    event.stopPropagation();
    const project = S().project;
    if (!project.cf_export_range || !(side in project.cf_export_range)) return;
    t().checkpoint();
    const rest = { ...project.cf_export_range };
    delete rest[side];
    if (Object.keys(rest).length) project.cf_export_range = rest;
    else delete project.cf_export_range;
    t().save();
    place();
  });
}

export function bind(toolsFn) {
  tools = toolsFn;
}

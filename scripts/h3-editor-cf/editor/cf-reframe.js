// CreativeField: another part of a clip's picture (user 2026-11-30: "is there a way to crop a scene, another part of the
// frame?"). Each placed clip can show a closer, moved frame of its take, without changing the take:
//   - item.cf_frame = { zoom: 1..4, x: -1..1, y: -1..1 }: how far it is zoomed in, and where the frame sits (-1 left or
//     top edge, 0 centre, 1 right or bottom edge). Absent or zoom 1 is the whole picture. It belongs to the placement,
//     so the same clip can be framed differently in two places; splits copy it, nests carry it (written to the nest's
//     own item too).
//   - The Timeline tab of a clip has Frame: a zoom slider, Move in viewer (then dragging the picture moves the frame;
//     the pointer wheel there zooms) and Reset.
//   - The viewer shows the frame live (object-view-box on its video), V1 and V2; the export crops each clip the same
//     way before its output size (cf_studio.item_crop, cf_v2).
//   - A cut can be made in another shape (user 2026-11-30: "portrait and square export with the frames"):
//     project.cf_shape = "portrait" (9:16) or "square" (1:1), absent for the project's own. Then each clip shows the
//     largest window of that shape in its picture, made smaller by its zoom and placed by its x and y (at 100 % a
//     portrait window can still move sideways). Each shape keeps its own frame per placed clip (item.cf_frames.portrait,
//     .square), so framing the portrait cut leaves the landscape one as it is. The viewer's shape chip and the export dialog set it; the viewer, Move
//     in viewer and the export (cf_api.shape_size, cf_studio.item_crop) follow it. Takes stay as they are.
// States of a placed clip: whole picture -> framed (zoomed, moved) -> whole again (Reset).
// States of the cut's shape: the project's -> portrait or square -> the project's.

import { startDrag } from "./cf-util.js";

let tools = null;
const t = () => tools();
export const MAX_ZOOM = 4;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Number(v) : 0));

export const SHAPES = { portrait: [9, 16, "9:16"], square: [1, 1, "1:1"] };
/** The aspect a project's cut is shown and exported in when it is not its own, or null. Pure. */
export const shapeOf = (project) => (SHAPES[project?.cf_shape] ? SHAPES[project.cf_shape][0] / SHAPES[project.cf_shape][1] : null);
const projectOutAspect = (project) => shapeOf(project) || ((project?.width && project?.height) ? project.width / project.height : 16 / 9);

/** The visible part of the take for a frame, as fractions of the picture: left and top edge, width w and height h.
 *  out is the shape shown (null: the take's own), src the take's own aspect. Pure. */
export function view(frame, out = null, src = 16 / 9) {
  let bw = 1, bh = 1;   // the largest window of the shape in the picture
  if (out && src) {
    if (out < src) bw = out / src;
    else if (out > src) bh = src / out;
  }
  const zoom = clamp(frame?.zoom ?? 1, 1, MAX_ZOOM) || 1;
  const w = bw / zoom, h = bh / zoom;
  const x = clamp(frame?.x ?? 0, -1, 1), y = clamp(frame?.y ?? 0, -1, 1);
  return { w, h, left: ((1 - w) * (1 + x)) / 2, top: ((1 - h) * (1 + y)) / 2 };
}

/** The CSS object-view-box that shows that part, or "none" for the whole picture. Pure. */
export function viewBox(frame, out = null, src = 16 / 9) {
  const v = view(frame, out, src);
  if (v.w >= 0.9999 && v.h >= 0.9999) return "none";
  const pct = (n) => (Math.max(0, n) * 100).toFixed(3) + "%";
  return "inset(" + [v.top, 1 - v.left - v.w, 1 - v.top - v.h, v.left].map(pct).join(" ") + ")";   // top right bottom left
}

/** The frame after the picture is dragged by dx, dy (fractions of the shown width and height). Pure. */
export function dragged(frame, dx, dy, out = null, src = 16 / 9) {
  const v = view(frame, out, src);
  const step = (d, size) => (size >= 0.9999 ? 0 : (-2 * d * size) / (1 - size));
  return { zoom: frame?.zoom ?? 1, x: clamp((frame?.x || 0) + step(dx, v.w), -1, 1), y: clamp((frame?.y || 0) + step(dy, v.h), -1, 1) };
}

/** A frame worth keeping (zoomed, or moved: a portrait window moves at 100 % too), or null for the whole picture. Pure. */
export function kept(frame) {
  const zoom = clamp(frame?.zoom ?? 1, 1, MAX_ZOOM);
  const x = Math.round(clamp(frame?.x, -1, 1) * 1000) / 1000, y = Math.round(clamp(frame?.y, -1, 1) * 1000) / 1000;
  if (zoom <= 1.001 && !x && !y) return null;
  return { zoom: Math.round(zoom * 100) / 100, x, y };
}

/** The placed clip with this id as the project holds it now (V1 or V2): after a save the editor may hold a new copy. */
function live(id) {
  const project = t().state.project;
  return [...(project.timeline || []), ...(project.cf_v2 || [])].find((i) => i.id === id) || null;
}

/** A placed clip's frame in the cut's shape: cf_frame for the project's own, cf_frames[shape] for another. Pure. */
export function frameOf(item, project) {
  const shape = SHAPES[project?.cf_shape] ? project.cf_shape : "";
  return (shape ? item?.cf_frames?.[shape] : item?.cf_frame) || null;
}

/** Set a placed clip's frame in the cut's shape; a nest's piece writes its nest's own item too. */
function setFrame(id, frame) {
  const item = live(id);
  if (!item) return;
  const shape = SHAPES[t().state.project.cf_shape] ? t().state.project.cf_shape : "";
  const keep = kept(frame);
  const targets = [item];
  if (item.cf_nest) {
    const nest = (t().state.project.cf_nests || []).find((n) => n.id === item.cf_nest.nest);
    const inner = nest?.items?.find((i) => i.id === item.cf_nest.src);
    if (inner) targets.push(inner);
  }
  for (const target of targets) {
    if (!shape) {
      if (keep) target.cf_frame = keep;
      else delete target.cf_frame;
      continue;
    }
    const frames = { ...(target.cf_frames || {}) };
    if (keep) frames[shape] = keep;
    else delete frames[shape];
    if (Object.keys(frames).length) target.cf_frames = frames;
    else delete target.cf_frames;
  }
}

// ---- the viewer --------------------------------------------------------------------------------------------------

let placing = null;   // the id of the placed clip being moved in the viewer, or null

function itemAt(list, frame) {
  return (list || []).find((i) => frame >= i.start && frame < t().itemEnd(i)) || null;
}

const aspectOf = (video) => (video?.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9);

let showTimer = 0;
function show() {
  showTimer = 0;
  const s = tools?.()?.state;
  if (!s?.project) return;
  const screen = document.getElementById("screen");
  const isCut = screen?.classList.contains("cut");
  const out = isCut ? projectOutAspect(s.project) : null;
  const v1 = itemAt(s.project.timeline, s.playhead);
  for (const video of document.querySelectorAll("#screen video")) {
    if (video.id === "cfV2") continue;
    const box = video.classList.contains("show") ? viewBox(frameOf(v1, s.project), out, aspectOf(video)) : "none";
    if (video.style.objectViewBox !== box) video.style.objectViewBox = box;
  }
  const v2 = document.getElementById("cfV2");
  if (v2) {
    const box = viewBox(frameOf(itemAt(s.project.cf_v2, s.playhead), s.project), out, aspectOf(v2));
    if (v2.style.objectViewBox !== box) v2.style.objectViewBox = box;
  }
  chip();
  screen?.classList.toggle("cf-placing", Boolean(placing));
  if (s.playing || [...document.querySelectorAll("#screen video")].some((v) => !v.paused)) wakeShow();
}

function wakeShow() {
  if (!showTimer && typeof requestAnimationFrame === "function") showTimer = requestAnimationFrame(show);
}

function bindViewer() {
  const screen = document.getElementById("screen");
  if (!screen || screen.dataset.cfReframe) return;
  screen.dataset.cfReframe = "1";
  const fit = document.getElementById("cfViewChip");
  if (fit && typeof ResizeObserver !== "undefined") new ResizeObserver(() => chip()).observe(fit);
  new MutationObserver(() => wakeShow()).observe(screen, { attributes: true, attributeFilter: ["class"], childList: true, subtree: true });
  screen.addEventListener("play", wakeShow, true);
  window.addEventListener("pointerup", wakeShow, { passive: true });
  window.addEventListener("keydown", wakeShow, { passive: true });
  screen.addEventListener("pointerdown", (event) => {
    if (!placing || event.button !== 0) return;
    const isV2 = Boolean(t().state.project?.cf_v2?.some((i) => i.id === placing));
    const video = (isV2 && document.getElementById("cfV2")) || screen.querySelector("video.show") || screen.querySelector("video");
    const rect = video?.getBoundingClientRect();
    if (!rect?.width) return;
    event.stopPropagation();
    t().checkpoint();
    const start = { x: event.clientX, y: event.clientY, frame: { ...(frameOf(live(placing), t().state.project) || { zoom: 1, x: 0, y: 0 }) } };
    const out = projectOutAspect(t().state.project), src = aspectOf(video);
    startDrag(event, (ev) => {
      setFrame(placing, dragged(start.frame, (ev.clientX - start.x) / rect.width, (ev.clientY - start.y) / rect.height, out, src));
      wakeShow();
    }, () => {
      t().save();
      t().renderAll();
      wakeShow();
    });
  }, true);
  screen.addEventListener("wheel", (event) => {
    if (!placing) return;
    event.preventDefault();
    event.stopPropagation();
    const now = frameOf(live(placing), t().state.project) || { zoom: 1, x: 0, y: 0 };
    setFrame(placing, { ...now, zoom: clamp(now.zoom * (event.deltaY < 0 ? 1.06 : 1 / 1.06), 1, MAX_ZOOM) });
    wakeShow();
    clearTimeout(bindViewer.saving);
    bindViewer.saving = setTimeout(() => { t().save(); t().renderAll(); wakeShow(); }, 400);
  }, { capture: true, passive: false });
}

// ---- the control in the clip's Timeline tab ----------------------------------------------------------------------

/** Frame: zoom, Move in viewer and Reset, for one placed clip. */
export function controls(item) {
  const box = document.createElement("div");
  box.className = "cf-reframe";
  const label = document.createElement("span");
  label.className = "cf-reframe-label";
  const shape = SHAPES[t().state.project.cf_shape];
  label.textContent = shape ? "Frame in " + shape[2] : "Frame";   // which cut it frames
  const row = document.createElement("div");
  row.className = "cf-reframe-row";
  const zoom = document.createElement("input");
  zoom.type = "range";
  zoom.min = "1";
  zoom.max = String(MAX_ZOOM);
  zoom.step = "0.01";
  zoom.value = String(frameOf(item, t().state.project)?.zoom || 1);
  zoom.setAttribute("aria-label", "Frame zoom");
  const amount = document.createElement("span");
  amount.className = "cf-reframe-amount";
  const say = () => { amount.textContent = Math.round(Number(zoom.value) * 100) + "%"; };
  say();
  let started = false;
  zoom.addEventListener("input", () => {
    if (!started) { t().checkpoint(); started = true; }
    setFrame(item.id, { ...(frameOf(live(item.id), t().state.project) || { x: 0, y: 0 }), zoom: Number(zoom.value) });
    say();
    wakeShow();
  });
  zoom.addEventListener("change", () => { started = false; t().save(); t().renderAll(); wakeShow(); });
  const place = document.createElement("button");
  place.type = "button";
  place.className = "quiet";
  place.textContent = "Move in viewer";
  place.title = "Drag the picture in the viewer to move the frame; the wheel there zooms";
  place.setAttribute("aria-pressed", String(placing === item.id));
  place.addEventListener("click", () => {
    placing = placing === item.id ? null : item.id;
    place.setAttribute("aria-pressed", String(placing === item.id));
    const isV2 = Boolean(t().state.project?.cf_v2?.some((i) => i.id === item.id));
    const vid = (isV2 && document.getElementById("cfV2")) || document.querySelector("#screen video.show");
    const room = view(frameOf(live(item.id), t().state.project), projectOutAspect(t().state.project), aspectOf(vid));
    if (placing && room.w >= 0.999 && room.h >= 0.999) {   // moving needs room: start a little closer
      t().checkpoint();
      setFrame(item.id, { zoom: 1.25, x: 0, y: 0 });
      zoom.value = "1.25";
      say();
      t().save();
    }
    wakeShow();
  });
  row.append(zoom, amount, place);
  if (frameOf(item, t().state.project)) {
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "quiet";
    reset.textContent = "Reset";
    reset.title = "Show the whole picture again";
    reset.addEventListener("click", () => {
      t().checkpoint();
      setFrame(item.id, null);
      placing = null;
      t().save();
      t().renderAll();
    });
    row.append(reset);
  }
  box.append(label, row);
  return box;
}

// ---- the cut's shape ---------------------------------------------------------------------------------------------

/** Called by the editor's showPicture after it set the viewer to the project's format: the cut's own shape wins. */
export function screenShape(shape) {
  const out = shape && tools ? shapeOf(t().state.project) : null;
  if (out) document.getElementById("screen")?.style.setProperty("--frame", String(out));
  wakeShow();
}

/** Set the cut's shape ("portrait", "square" or "" for the project's), saved with the project. */
export function setShape(name) {
  const project = t().state.project;
  if ((project.cf_shape || "") === (name || "")) return;
  t().checkpoint();
  if (SHAPES[name]) project.cf_shape = name;
  else delete project.cf_shape;
  t().save();
  t().renderAll();
  wakeShow();
}

/** `right` that puts a chip 6 px left of the Fit chip, wherever that sits (the full-screen icon is right of it). */
function besideFit(screen, fit) {
  return fit.offsetWidth ? screen.clientWidth - fit.offsetLeft + 6 + "px" : "";
}

/** The shape chip beside the viewer's Fit chip: it says the cut's shape and steps through them. */
function chip() {
  const screen = document.getElementById("screen"), fit = document.getElementById("cfViewChip");
  if (!screen || !fit) return;
  let button = document.getElementById("cfShapeChip");
  if (!button) {
    button = document.createElement("button");
    button.id = "cfShapeChip";
    button.type = "button";
    button.className = "cf-view-chip cf-shape-chip";
    button.title = "The shape of the cut: the project's, portrait 9:16 or square 1:1. Each clip's Frame places it.";
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const order = ["", "portrait", "square"];
      setShape(order[(order.indexOf(t().state.project.cf_shape || "") + 1) % order.length]);
    });
    screen.append(button);
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        const right = besideFit(screen, fit);
        if (right) button.style.right = right;
      }).observe(fit);
    }
  }
  const name = t().state.project.cf_shape;
  const text = SHAPES[name] ? SHAPES[name][2] : "Project shape";
  if (button.textContent !== text) button.textContent = text;
  const right = besideFit(screen, fit);
  if (right && button.style.right !== right) button.style.right = right;
  button.hidden = !screen.classList.contains("cut");
}

/** Shape in the export dialog, under Size and Quality: the same setting as the viewer's chip. */
function exportShape() {
  const dialog = document.getElementById("exporter");
  const after = dialog?.querySelector(".exporter-body > .halves");
  if (!after || document.getElementById("cfExportShape")) return;
  const row = document.createElement("label");
  row.className = "choice cf-export-shape";
  const name = document.createElement("span");
  name.textContent = "Shape";
  const select = document.createElement("select");
  select.id = "cfExportShape";
  for (const [value, text] of [["", "As the project"], ["portrait", "Portrait 9:16, each clip as its Frame places it"], ["square", "Square 1:1, each clip as its Frame places it"]]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = text;
    select.append(option);
  }
  select.addEventListener("change", () => setShape(select.value));
  row.append(name, select);
  after.after(row);
  const sync = () => { select.value = t().state.project?.cf_shape || ""; };
  new MutationObserver(sync).observe(dialog, { attributes: true, attributeFilter: ["open"] });
  sync();
}

export function bind(toolsFn) {
  tools = toolsFn;
  const ready = () => (document.getElementById("screen") ? (bindViewer(), exportShape(), requestAnimationFrame(show)) : setTimeout(ready, 200));
  ready();
  // A click elsewhere in the panel or Escape ends moving in the viewer.
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") placing = null; });
}

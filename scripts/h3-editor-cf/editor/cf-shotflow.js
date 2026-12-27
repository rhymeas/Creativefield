// CreativeField: the timeline and new clips flow like an editor's (user 2026-11-26).
//
// - Dragging a clip or its trim handle to the edge of the timeline scrolls it, faster the closer the pointer is,
//   as in Premiere Pro: a clip whose start has scrolled out of view can still be trimmed left.
// - An empty clip asks what it is: selecting one with a click opens Write, every time, until it has text.
// - A gap before or after a clip that is not rendered yet offers "Add a shot" where a bridge cannot be made.
// - Ctrl+C / Ctrl+V and Alt-drag copy a clip on the timeline; Ctrl+V also pastes a clip copied in another project
//   (cf-clipboard.js), where the pointer is over the timeline.

import * as problem from "./cf-problem.js";
import * as board from "./cf-clipboard.js";

let tools = null;   // () => the editor's toolbox (cfTools), from editor.js
export const bind = (get) => { tools = get; };

const EDGE = 56;      // px from the timeline's edge where it starts to scroll
const FASTEST = 28;   // px per frame at the very edge

// How far to scroll for a pointer at x in a box from left to right: negative to the left, 0 away from the edges.
export function edgeSpeed(x, left, right) {
  if (x < left + EDGE) return -Math.ceil(FASTEST * Math.min(1, (left + EDGE - x) / EDGE));
  if (x > right - EDGE) return Math.ceil(FASTEST * Math.min(1, (x - right + EDGE) / EDGE));
  return 0;
}

// While a drag runs: scrolls the timeline at its edges and calls move again with the last pointer event, so the
// clip follows the scroll. Returns stop(). scrolled() is how far it has scrolled since the drag began.
export function follow(scroller, move) {
  let last = null, frame = 0;
  const start = scroller ? scroller.scrollLeft : 0;
  const tick = () => {
    frame = 0;
    if (!last || !scroller) return;
    const box = scroller.getBoundingClientRect();
    const step = edgeSpeed(last.clientX, box.left, box.right);
    if (!step) return;
    const before = scroller.scrollLeft;
    scroller.scrollLeft = before + step;
    if (scroller.scrollLeft !== before) move(last);
    frame = requestAnimationFrame(tick);
  };
  const seen = (event) => {
    last = event;
    if (!frame) frame = requestAnimationFrame(tick);
  };
  window.addEventListener("pointermove", seen);
  return {
    scrolled: () => (scroller ? scroller.scrollLeft - start : 0),
    stop: () => { window.removeEventListener("pointermove", seen); if (frame) cancelAnimationFrame(frame); frame = 0; },
  };
}

// A click (not a drag) on an empty clip in the timeline or the clip list opens Write for it. The editor redraws the
// list and the timeline as the pointer goes down, so the clip is read then and the click is judged on release.
const empty = (clip) => clip && clip.kind !== "footage" && !clip.link && !(clip.takes || []).length && !String(clip.action || "").trim();
let down = null;
export function watchEmpty() {
  document.addEventListener("pointerdown", (event) => {
    down = null;
    const t = tools?.();
    if (!t || event.button !== 0 || event.target.closest?.("input, textarea, .edge, button:not([data-clip])")) return;
    const block = event.target.closest?.(".block[data-item]");
    const row = event.target.closest?.("#clips [data-clip]");
    const item = block && (t.state.project.timeline || []).find((i) => i.id === block.dataset.item);
    const id = item ? item.clip : row?.dataset.clip;
    if (id) down = { x: event.clientX, y: event.clientY, id };
  }, true);
  document.addEventListener("pointerup", (event) => {
    const t = tools?.(), was = down;
    down = null;
    if (!t || !was || Math.hypot(event.clientX - was.x, event.clientY - was.y) > 4) return;
    const clip = t.clipOf(was.id);
    if (!empty(clip) || document.querySelector("dialog[open]")) return;
    setTimeout(() => t.rewrite(clip), 0);
  }, true);
}

// The gap's button: a bridge when both sides are rendered, else a new shot that fills the gap and asks what it is.
export function gapLabel(bridgeable) {
  return bridgeable ? "Generate a bridge" : "Add a shot";
}
// With `wanted` seconds (the + on a cut, cf-cutplus.js) the shot has that length and the clips after it make room
// (placeOnTimeline settles them); without, it fills the gap.
export function addShot(before, after, t, wanted = null) {
  const start = t.itemEnd(before);
  const seconds = wanted ?? Math.max(1, Math.min(10, Math.round((after.start - start) / t.FPS)));
  t.checkpoint();
  const clip = { id: t.uid("c"), name: "Clip " + (t.state.project.clips.length + 1), action: "", camera: "", speaker: "", dialogue: "",
    sound: "", music: "", seconds, takes: [], active: null, cast: t.refs.allRefIds(t.state.project) };
  const bin = t.selectedBin();
  if (bin) clip.bin = bin.id;
  t.state.project.clips.push(clip);
  const item = t.placeOnTimeline(clip, start);
  Object.assign(t.state, { clip: clip.id, item: item.id, person: null, tab: "shot" });
  t.save();
  t.renderAll();
  setTimeout(() => t.rewrite(clip), 0);
}

// Copy and duplicate on the timeline, as in Premiere Pro (user 2026-11-27): Ctrl+C on a selected clip and Ctrl+V puts
// a copy at the playhead; dragging a clip with Alt held leaves it where it was and drops a copy where the drag ends
// (Alt+Shift slips the picture instead). A copy goes in between clips, never on top of one: a point inside a clip
// moves to that clip's nearer edge, and the clips after it make room.
export function insertPoint(at, items, itemEnd) {
  const inside = items.find((i) => at > i.start && at < itemEnd(i));
  if (!inside) return Math.max(0, Math.round(at));
  return at - inside.start <= itemEnd(inside) - at ? inside.start : itemEnd(inside);
}
export function duplicate(item, at, t) {
  const clip = t.clipOf(item.clip);
  if (!clip) return problem.needs("Nothing was pasted", "The clip of that copy is gone.");
  if (t.state.project.cf_picture_lock) return t.toast("V1 is locked. Click V1 at the left to unlock it.");
  t.checkpoint();
  const timeline = t.state.project.timeline;
  const where = insertPoint(at, timeline, t.itemEnd);
  const copy = { ...JSON.parse(JSON.stringify(item)), id: t.uid("i"), start: t.sceneEnd() };
  delete copy.transition;
  timeline.push(copy);
  t.rippleMove(copy, where);
  Object.assign(t.state, { item: copy.id, clip: copy.clip });
  t.save();
  t.renderAll();
  t.toast("Copy of " + clip.name + " placed at " + (where / t.FPS).toFixed(1) + " s.", false, t.undoAction);
}
// A clip copied in another project: it joins this project's clips, with its cast (cf-clipboard.adopt), and is placed
// like a duplicate.
export function adoptPasted(data, at, t) {
  if (t.state.project.cf_picture_lock) return t.toast("V1 is locked. Click V1 at the left to unlock it.");
  if (data.item.cf_use) return problem.needs("Nothing was pasted", "A nest pastes only in its own project.");
  t.checkpoint();
  const project = t.state.project;
  const { clip, item, cast } = board.adopt(data, project, t.uid);
  if (cast.length) project.cast = [...(project.cast || []), ...cast];
  project.clips.push(clip);
  const bin = t.selectedBin?.();
  if (bin) clip.bin = bin.id;
  const timeline = project.timeline;
  const spot = insertPoint(at, timeline, t.itemEnd);
  item.start = t.sceneEnd();
  timeline.push(item);
  t.rippleMove(item, spot);
  Object.assign(t.state, { item: item.id, clip: clip.id });
  t.save();
  t.renderAll();
  const brought = cast.length ? ", with " + cast.map((c) => c.name).join(", ") : "";
  t.toast("Pasted " + clip.name + " at " + (spot / t.FPS).toFixed(1) + " s" + brought + ".", false, t.undoAction);
}

export function watchClipboard() {
  document.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    const key = event.key.toLowerCase();
    if (key !== "c" && key !== "v") return;
    if (event.target.closest?.("input, textarea, select, [contenteditable], dialog") || String(window.getSelection?.() || "")) return;
    const t = tools?.();
    if (!t) return;
    if (key === "c") {
      const item = (t.state.project.timeline || []).find((i) => i.id === t.state.item);
      if (!item) return;
      const clip = t.clipOf(item.clip);
      if (!clip) return;
      event.preventDefault();
      board.keep(board.pack(item, clip, t.state.project, t.state.folder));
      t.toast("Copied " + clip.name + ". Point at the timeline, here or in another project, and press Ctrl+V.");
    } else {
      const data = board.kept();
      if (!data || !t.state.project) return;
      event.preventDefault();
      const at = board.where(t);
      if (data.from === t.state.folder && t.clipOf(data.item.clip)) duplicate(data.item, at, t);
      else adoptPasted(data, at, t);
    }
  });
}

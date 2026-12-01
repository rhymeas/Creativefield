// CreativeField: a second picture track, V2 (user 2026-11-30: "can we add more tracks?" ... "yes, build V2").
// A V2 clip covers the picture below it (V1) for its length; Picture 2 has its own lock on its name (cf-soundlock.js): a cut-away or an insert while V1 runs on underneath.
// Both sounds play, unless a clip is set silent. In the export (cf_v2.py) V2 sits over V1 and under the VFX lane.
//
// Data: project.cf_v2 = [items], the same shape as timeline items ({id, clip, start, in, out, speed?, muted?}). The
// timeline itself stays V1 only, so the player, the server's ops, the cut checks and older projects see nothing new.
// V2 belongs to the main sequence: inside a nest tab it is not shown.
//
// Timeline: a "Picture 2" lane above Picture. Its clips are built by the editor's own block code (cf-timeline.js moves
// them into this lane), so they select, drag, trim and cut like V1 clips. A clip dragged up or down moves to the other
// picture line and covers what it lands on there. A clip from the Clips panel can be dropped on Picture 2.
// Preview: a third video over the viewer's two, shown while the playhead is inside a V2 clip.
//
// States of a V2 clip in the viewer: hidden (playhead outside) -> shown and still (scrub) -> shown and playing.

import * as inout from "./cf-inout.js";   // the export's In and Out on the ruler, drawn with the lanes

const LANE = "cfLaneV2";
// Every lane of clips has the same height, at most LANE_MAX (user 2026-11-30: "all should be the same scale, max
// height like picture 2 currently is"): Picture no longer stretches; spare room stays below the lanes. A row whose line
// was dragged keeps its own height (user 2026-11-30: "hover over the lines between the rows and drag"), kept per
// browser; a double-click on its line gives it back to the shared height.
const LANE_MIN = 40, LANE_MAX = 180;
const SIZED = "h3take.cf.rows";
const ROWS = ["vfx", "v2", "v1", "a"];   // the rows under the ruler, then one per extra sound lane: x0, x1, ...
const rowName = (index) => ROWS[index] || "x" + (index - ROWS.length);
let sized = {};
try { sized = JSON.parse(localStorage.getItem(SIZED) || "{}") || {}; } catch (_) { sized = {}; }
const keepSized = () => { try { localStorage.setItem(SIZED, JSON.stringify(sized)); } catch (_) { /* this visit only */ } };

/** The row heights: dragged rows as dragged, the VFX row 34 px, the other lanes sharing the room equally. Pure. */
export function heights(count, room, own = sized) {
  const names = Array.from({ length: ROWS.length + count }, (_, i) => rowName(i));
  const fixed = names.filter((n) => own[n]).reduce((sum, n) => sum + own[n], 0) + (own.vfx ? 0 : 34);
  const shared = names.filter((n) => n !== "vfx" && !own[n]).length;
  const lane = Math.max(LANE_MIN, Math.min(LANE_MAX, Math.floor((room - fixed) / Math.max(1, shared))));
  return names.map((n) => own[n] || (n === "vfx" ? 34 : lane));
}
const HEIGHT = 48;                  // what the timeline grows by for Picture 2, in pixels

let tools = null, extra = null;
const t = () => tools();
const S = () => t().state;

/** The V2 clips of the main sequence (none while a nest tab is open). */
export const list = (project) => (project && !project.cf_view ? project.cf_v2 || [] : []);
/** V1 and V2 clips together, for selection and moving. */
export const all = (project) => [...(project?.timeline || []), ...list(project)];
export const isV2 = (project, id) => list(project).some((i) => i.id === id);
export const find = (project, id) => all(project).find((i) => i.id === id) || null;

/** The timeline grid's rows: ruler, VFX, Picture 2, Picture, Sound, then the extra sound lanes. */
export function rows(count) {
  const scroll = document.getElementById("tlScroll");
  const room = scroll ? scroll.clientHeight - 28 : 34 + 3 * LANE_MAX;
  return "28px " + heights(count, room).map((h) => h + "px").join(" ");
}
/** What the timeline grows by: the extra sound lanes and Picture 2. */
export const extraHeight = (count) => count * 42 + HEIGHT + "px";

/** Which picture lane a pointer height is over: "v2", "v1" or null. */
export function laneAt(y) {
  for (const [id, name] of [[LANE, "v2"], ["laneV", "v1"]]) {
    const box = document.getElementById(id)?.getBoundingClientRect();
    if (box && y >= box.top && y <= box.bottom) return name;
  }
  return null;
}

/** Move a clip to the other picture line. Returns true when it moved. */
export function transfer(project, item, to) {
  const v2 = project.cf_v2 || [];
  const there = v2.includes(item);
  if ((to === "v2") === there || item.cf_nest || project.cf_view) return false;
  if (to === "v2") {
    project.timeline = project.timeline.filter((i) => i !== item);
    delete item.transition;   // a transition joins two clips of one line
    project.cf_v2 = [...v2, item];
  } else {
    project.cf_v2 = v2.filter((i) => i !== item);
    project.timeline = [...project.timeline, item];
  }
  return true;
}

/** The V2 clip a frame shows, if any: what a VFX clip is drawn over there (the editor's exactBelow). */
export const v1Hidden = () => Boolean(S()?.project?.cf_hide_v1);
export const v2Hidden = () => Boolean(S()?.project?.cf_hide_v2);

export function at(frame) {
  if (v2Hidden()) return null;   // a hidden Picture 2 lies under nothing
  return list(S().project).find((i) => frame >= i.start && frame < i.start + extra.itemLength(i)) || null;
}

/** The Picture 2 video while it shows a clip over the viewer: what a VFX clip's live preview is drawn over there. */
export function cover() {
  const video = document.getElementById("cfV2");
  return video && video.classList.contains("show") && video.readyState >= 2 && video.videoWidth ? video : null;
}

/** The Picture 2 video placed on `frame` and ready to read, when a V2 clip covers that frame; else null. The VFX
 *  preview reads the picture below in the same redraw that moves the playhead, so it waits for the seek here. */
export async function coverAt(frame) {
  if (!at(frame)) return null;
  preview();
  const video = document.getElementById("cfV2");
  if (!video) return null;
  if (video.seeking || video.readyState < 2) {
    await new Promise((resolve) => {
      const done = () => { video.removeEventListener("seeked", done); video.removeEventListener("canplay", done); resolve(); };
      video.addEventListener("seeked", done);
      video.addEventListener("canplay", done);
      setTimeout(done, 2000);
    });
  }
  return video.readyState >= 2 && video.videoWidth ? video : null;
}

/** The V2 rows of a VFX clip's stamp, made like cf_v2.below_rows on the server so both see the same staleness. */
export function below(effect) {
  const first = effect.start, last = effect.start + effect.frames;
  const hidden = v1Hidden() ? [["v1", null, 0, 0, 0, 1, "hidden", null]] : [];   // as cf_v2.below_rows on the server
  if (v2Hidden()) return hidden;
  return [...(S().project?.cf_v2 || [])].sort((a, b) => a.start - b.start)
    .filter((i) => i.start < last && first < i.start + extra.itemLength(i))
    .map((i) => {
      const take = t().activeTake(t().clipOf(i.clip));
      return [i.clip, take ? take.id : null, i.start, i.in, i.out, i.speed || 1, "v2", null];
    }).concat(hidden);
}

// ---- the editor side ---------------------------------------------------------------------------------------------

/** The Picture 2 name and lane, made once; the timeline grows by its height. */
export function layout() {
  const heads = document.querySelector(".tl-heads"), content = document.getElementById("tlContent");
  if (!heads || !content) return;
  if (!document.getElementById(LANE)) {
    const head = document.createElement("div");
    head.className = "tl-head cf-v2-head";
    head.textContent = "Picture 2";
    head.title = "Video track 2 (V2): its clips cover V1 below them. Drag a clip up here, or drop one from Clips";
    const picture = [...heads.querySelectorAll(".tl-head")].find((h) => h.dataset.cfTrack === "Picture" || h.textContent.trim() === "Picture");
    heads.insertBefore(head, picture || null);
    const lane = document.createElement("div");
    lane.className = "lane v cf-v2";
    lane.id = LANE;
    content.insertBefore(lane, document.getElementById("laneV"));
    bindLane(lane);
  }
  const count = Number(content.dataset.lanes || 0);
  heads.style.gridTemplateRows = content.style.gridTemplateRows = rows(count);
  document.documentElement.style.setProperty("--tl-extra", extraHeight(count));
  grips(heads, content, count);
  inout.place();
}

/** A grip on every line between two rows, in the track names and across the lanes. */
function grips(heads, content, count) {
  const names = [...heads.querySelectorAll(".tl-head")].slice(1);   // under the ruler's own head
  names.forEach((head, index) => {
    if (index >= ROWS.length + count) return;
    if (!head.querySelector(":scope > .cf-row-grip")) head.append(grip(rowName(index), head));
  });
  const lanes = [...content.children].filter((c) => c.classList.contains("lane"));
  const lines = [...content.querySelectorAll(":scope > .cf-row-grip")];
  lanes.slice(0, ROWS.length + count).forEach((lane, index) => {
    const line = lines[index] || content.appendChild(grip(rowName(index), lane));
    line.dataset.row = rowName(index);
    line.style.top = lane.offsetTop + lane.offsetHeight - 3 + "px";
  });
  for (const extra of lines.slice(ROWS.length + count)) extra.remove();
}

function grip(name, row) {
  const handle = document.createElement("div");
  handle.className = "cf-row-grip";
  handle.dataset.row = name;
  handle.title = "Drag to make this row taller or shorter. Double-click for the usual height";
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const key = handle.dataset.row;
    const head = [...document.querySelectorAll(".tl-heads .tl-head")].slice(1)[[...ROWS, ...Array(16).keys()].findIndex((_, i) => rowName(i) === key)];
    const start = { y: event.clientY, h: (head || row).getBoundingClientRect().height };
    handle.classList.add("on");
    const move = (ev) => {
      sized[key] = Math.max(20, Math.min(600, Math.round(start.h + ev.clientY - start.y)));
      layout();
    };
    const up = () => {
      handle.classList.remove("on");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      keepSized();
      extra.renderAll();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
  handle.addEventListener("dblclick", () => {
    delete sized[handle.dataset.row];
    keepSized();
    layout();
    extra.renderAll();
  });
  return handle;
}

/** The blocks the editor built: V2 clips go into Picture 2, the rest are returned for Picture. */
export function split(blocks) {
  const lane = document.getElementById(LANE);
  const ids = new Set(list(S().project).map((i) => i.id));
  const mine = blocks.filter((b) => ids.has(b.dataset?.item));
  lane?.replaceChildren(...mine);
  return blocks.filter((b) => !ids.has(b.dataset?.item));
}

/** The sound row shows V1's sound; a V2 clip's sound plays with it but is not drawn there. */
export const waves = (own) => own.filter((w) => !isV2(S().project, w.dataset?.item));

function bindLane(lane) {
  lane.addEventListener("pointerdown", (event) => {
    if (event.target !== lane) return;
    extra.lanePress(event, () => t().selectClip(null), "v2");
  });
  lane.addEventListener("dragover", (event) => {
    if (!event.dataTransfer.types.includes("text/h3clip")) return;
    event.preventDefault();
    lane.classList.add("drop");
  });
  lane.addEventListener("dragleave", () => lane.classList.remove("drop"));
  lane.addEventListener("drop", (event) => {
    lane.classList.remove("drop");
    const clip = t().clipOf(event.dataTransfer.getData("text/h3clip"));
    if (!clip) return;
    event.preventDefault();
    if (extra.guard("v2")) return;   // Picture 2 is locked
    const take = t().activeTake(clip);
    const frames = take ? take.frames : Math.max(6, Math.round((clip.seconds || 3) * t().FPS));
    const start = Math.max(0, Math.round((event.clientX - lane.getBoundingClientRect().left) / S().zoom));
    t().checkpoint();
    const project = S().project;
    const item = { id: t().uid("i"), clip: clip.id, start, in: 0, out: frames };
    project.cf_v2 = [...(project.cf_v2 || []), item];
    project.cf_v2 = extra.overwrite(project.cf_v2, new Set([item.id]), extra.itemLength, t().uid);
    S().item = item.id;
    S().clip = clip.id;
    t().save();
    extra.renderAll();
  });
}

/** The V2 clip under the playhead, over the viewer; called on every playback tick and every still frame. */
export function preview() {
  const project = S().project;
  const video = player();
  if (!video) return;
  document.getElementById("screen")?.classList.toggle("cf-hide-v1", v1Hidden());   // the eyes in the track names
  document.getElementById("screen")?.classList.toggle("cf-hide-v2", v2Hidden());
  const frame = S().playhead;
  const item = !S().source && !v2Hidden() ? list(project).find((i) => frame >= i.start && frame < i.start + extra.itemLength(i)) : null;
  const take = item && t().activeTake(t().clipOf(item.clip));
  if (!take) {
    if (!video.paused) video.pause();
    video.classList.remove("show");
    return;
  }
  const url = t().viewUrl(take.file, take.subfolder);
  if (video.dataset.src !== url) {
    video.dataset.src = url;
    video.src = url;
  }
  const rate = item.speed || 1;
  const seconds = (item.in + (frame - item.start) * rate) / t().FPS;
  if (video.playbackRate !== rate) video.playbackRate = rate;
  const front = document.querySelector("#screen video.show:not(#cfV2)");
  video.muted = Boolean(item.muted);
  video.volume = front ? front.volume : 1;
  if (S().playing) {
    if (video.paused) {
      video.currentTime = seconds;
      video.play().catch(() => {});
    } else if (Math.abs(video.currentTime - seconds) > 0.25) video.currentTime = seconds;
  } else {
    if (!video.paused) video.pause();
    if (Math.abs(video.currentTime - seconds) > 0.01) video.currentTime = seconds;
  }
  video.classList.add("show");
}

function player() {
  let video = document.getElementById("cfV2");
  if (video) return video;
  const screen = document.getElementById("screen");
  if (!screen) return null;
  video = document.createElement("video");
  video.id = "cfV2";
  video.playsInline = true;
  video.preload = "auto";
  screen.insertBefore(video, document.getElementById("vfx"));
  return video;
}

export function bind(toolsFn, extras) {
  tools = toolsFn;
  extra = extras;
  inout.bind(toolsFn);
}

// CreativeField: copy a clip in one project and paste it into another (user 2026-11-30: "copy a clip in one project, go
// into another project, paste it into the timeline and it auto adjusts and pastes it where my cursor is").
//   - Ctrl+C on a selected clip keeps a pack in localStorage: the timeline item, its clip, and the cast members the clip
//     uses. Other projects and other tabs of the editor read the same pack.
//   - Ctrl+V in the same project duplicates the clip as before (cf-shotflow.duplicate). In another project the clip is
//     adopted: new ids, its cast mapped onto the project's own members (same catalog entry, then same name) and the
//     rest brought along, links and bins of the other project left behind.
//   - It lands where the pointer is over the timeline, else at the playhead, in between clips; later clips make room.
// Take files stay where they are: every subfolder is under the shared output folder, so the takes play and export in
// the new project without copying.

const KEY = "h3take.cf.clipboard";
const clone = (value) => JSON.parse(JSON.stringify(value));
let memory = null;     // when localStorage is unavailable

/** What Ctrl+C keeps. Pure, for the tests. */
export function pack(item, clip, project, folder) {
  const used = new Set(clip.cast || []);
  return { v: 1, from: folder, item: clone(item), clip: clone(clip), cast: clone((project.cast || []).filter((c) => used.has(c.id))) };
}

/**
 * The clip and item a pack becomes in `project`, plus the cast members to add. Pure, for the tests.
 * A member the project already has (same catalog entry, else same name) is used as it is; the others come along,
 * with a new id when theirs is taken.
 */
export function adopt(data, project, uid) {
  const clip = clone(data.clip);
  const item = clone(data.item);
  const own = project.cast || [];
  const taken = new Set(own.map((c) => c.id));
  const added = [], map = new Map();
  for (const member of data.cast || []) {
    const same = own.find((c) => member.catalog?.id && c.catalog?.id === member.catalog.id)
      || own.find((c) => (c.name || "").trim().toLowerCase() === (member.name || "").trim().toLowerCase() && c.name);
    if (same) { map.set(member.id, same.id); continue; }
    const copy = clone(member);
    if (taken.has(copy.id)) copy.id = uid("p");
    taken.add(copy.id);
    added.push(copy);
    map.set(member.id, copy.id);
  }
  clip.id = uid("c");
  clip.cast = (clip.cast || []).map((id) => map.get(id)).filter(Boolean);
  for (const key of ["bin", "link", "cf_mid"]) delete clip[key];   // they name things of the other project
  Object.assign(item, { id: uid("i"), clip: clip.id });
  for (const key of ["transition", "cf_group", "cf_nest"]) delete item[key];
  return { clip, item, cast: added };
}

/** The frame under the pointer when it is over the timeline, else null. */
export function pointerFrame(pointer, state) {
  const timeline = document.getElementById("timeline");
  const lane = document.getElementById("laneV");
  if (!pointer || !timeline || !lane || !state.zoom) return null;
  const box = timeline.getBoundingClientRect();
  if (pointer.x < box.left || pointer.x > box.right || pointer.y < box.top || pointer.y > box.bottom) return null;
  const at = (pointer.x - lane.getBoundingClientRect().left) / state.zoom;
  return at >= 0 ? Math.round(at) : null;
}

export function keep(data) {
  memory = data;
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (_) { /* memory holds it */ }
}

export function kept() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) || "null");
    if (data?.v === 1 && data.clip && data.item) return data;
  } catch (_) { /* fall back to memory */ }
  return memory;
}

let pointer = null;
if (typeof document !== "undefined") {
  document.addEventListener("pointermove", (event) => { pointer = { x: event.clientX, y: event.clientY }; }, { passive: true });
}
export const where = (t) => pointerFrame(pointer, t.state) ?? (t.state.playhead || 0);

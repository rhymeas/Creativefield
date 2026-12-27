// CreativeField: a note on a take, rendered as a change, and its words at its mark (moved out of cf-refs.js).
import * as problem from "./cf-problem.js";

// Notes rendered as a change (IDEA-2616): a clip's open notes with a box, pin or drawing on its shown take are sent to
// the server, which renders the clip again holding that take and regenerating only the marked areas (cf_region.py).
// A note can be rendered when it marks a spot on the picture or covers a range of frames (I and O).
const renderable = (note) => note.status !== "resolved" && (note.shape || note.range);

// Render a clip again from its open notes: only what they mark changes, it arrives as a new take.
export async function renderNotes(clip, quality, t) {
  const folder = t.state.folder;
  try {
    await t.flush();
    const result = await t.postJson("/project/" + folder + "/render_notes", { clip: clip.id, quality, client_id: t.clientId });
    if (folder !== t.state.folder) return;   // queued there; nothing of it goes into this project's queue
    t.state.jobs.set(result.job.id, { ...result.job, step: 0, max: 0, progress: 0 });
    t.adopt(result.project);
    t.updateQueue();
    t.renderAll();
    t.toast(clip.name + " renders again with " + result.notes.length + (result.notes.length === 1 ? " note" : " notes")
      + ": only the marked areas change. It arrives as a new take; hold B to compare.");
  } catch (error) {
    if (folder !== t.state.folder) return problem.tellBehind(problem.behind(clip.name + " may not have rendered again"));
    problem.failed(clip.name + " did not render again", error, { retry: () => renderNotes(clip, quality, t) });
  }
}

// Right after a note is saved: render from it at once, without looking for the Notes section.
export function noteSaved(note, t) {
  const clip = t.clipOf(note.clip);
  if (!clip || !renderable(note)) return t.toast("Note saved.");
  t.toast("Note saved." + (note.range ? " It covers frames " + note.range.from + " to " + note.range.to + "." : ""), false,
    { label: "Render draft", run: () => renderNotes(clip, "draft", t) });
}

// One row per clip with notes to render: in the Notes section for all clips, in a clip's panel for that clip (only).
export function notesActions(notes, t, only = null) {
  const byClip = new Map();
  for (const note of notes) {
    if (!renderable(note)) continue;
    const clip = t.clipOf(note.clip);
    if (!clip || (only && clip.id !== only.id) || t.activeTake(clip)?.id !== note.take) continue;
    byClip.set(clip, [...(byClip.get(clip) || []), note]);
  }
  return [...byClip].map(([clip, rows]) => {
    const row = document.createElement("div");
    row.className = "cf-notes-render";
    const what = document.createElement("span");
    what.textContent = (only ? "" : clip.name + ": ") + rows.length + (rows.length === 1 ? " note to render" : " notes to render");
    const draft = document.createElement("button");
    draft.className = "quiet";
    draft.textContent = "Render draft";
    draft.title = "Hold this take and regenerate only what the notes mark";
    draft.addEventListener("click", () => renderNotes(clip, "draft", t));
    const final = document.createElement("button");
    final.className = "primary";
    final.textContent = "Render final";
    final.title = "The same at final size";
    final.addEventListener("click", () => renderNotes(clip, "final", t));
    row.append(what, draft, final);
    return row;
  });
}

// A note's words sit at its mark (user 2026-11-26): the saved note's line under the box, pin or drawing on the frame,
// and the writing box under the shape being drawn, or above it when there is no room below.
function boundsOf(shape) {
  if (!shape) return null;
  if (shape.type === "rect") return { x: shape.x, y: shape.y, w: shape.w, h: shape.h };
  const points = shape.type === "pin" ? [[shape.x, shape.y]] : (shape.paths || []).flat();
  if (!points.length) return null;
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
function placeAt(el, bounds, rect) {
  const host = el.offsetParent || el.parentElement;
  if (!bounds || !rect || !host || el.hidden) {
    el.style.left = el.style.top = el.style.right = "";
    return;
  }
  const gap = 8, w = el.offsetWidth, h = el.offsetHeight;
  const left = Math.max(gap, Math.min(host.clientWidth - w - gap, rect.left + bounds.x * rect.width));
  let top = rect.top + (bounds.y + bounds.h) * rect.height + gap;
  if (top + h > host.clientHeight - gap) top = Math.max(gap, rect.top + bounds.y * rect.height - h - gap);
  Object.assign(el.style, { left: left + "px", top: top + "px", right: "auto" });
}
export function placeNotes(tag, box, here, rect, writing) {
  placeAt(tag, boundsOf(here.find((n) => n.shape)?.shape), rect);
  if (box.classList.contains("moved")) return;   // the user dragged it somewhere: it stays there
  placeAt(box, writing && !writing.drawing ? boundsOf(writing.shape) : null, rect);
}

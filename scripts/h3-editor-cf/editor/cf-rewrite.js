// CreativeField: Rewrite in the right panel (user 2026-12-05: "I expect it takes my prompt that is in the right side
// panel. I click on Rewrite, then I can give an instruction and click on Rewrite, and it replaces the plot prompt
// automatically, with a temporary Undo button").
//   - Rewrite (beside What happens, and the clip menu's Rewrite with a language model) opens a small instruction box
//     right under What happens instead of a dialog. Empty instruction = tighten the text as it is.
//   - Rewrite in the box writes with the best local writer (cf-bridge), sees the cast pictures (a bridge also the frame it
//     starts on and the one it lands on), and replaces the shot's text at once, in the H3 template. No preview step.
//   - An Undo button then sits beside Rewrite for UNDO_SECONDS and brings the old text back; Ctrl+Z works as before.
// States, per open clip: closed -> open (typing) -> writing -> closed + undo offered -> closed (undo used or timed out).
// A failed write keeps the box open with the reason under it. The panel redraws often; the box and the Undo button
// are put back after each redraw, with what was typed.

import * as problem from "./cf-problem.js";
import { bridgeContext } from "./cf-bridge.js";  // a bridge is rewritten seeing the frames it joins

const UNDO_SECONDS = 30;
const DEFAULT_ASK = "Make it a stronger H3 shot. Keep what it is about, who is in it and what is said.";

let tools = null;
let box = null;      // { clipId, el, input, go, note, busy }
let undo = null;     // { clipId, before, button, timer }

const rewriteButton = () => document.querySelector('#inspBody button.label-tool[data-key="Rewrite"]');

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** Put the box and the Undo button back where the redrawn panel has its What happens field. */
function place() {
  if (!tools) return;
  const shown = tools.state.clip;
  const anchor = rewriteButton();
  if (box && !box.el.isConnected && box.clipId === shown && anchor) (anchor.closest("label") || anchor.parentElement).after(box.el);
  if (undo && !undo.button.isConnected && undo.clipId === shown && anchor) anchor.after(undo.button);
}

/** Puts the written shot into the clip; returns what it replaced, for Undo. */
export function replaceText(live, made, asked, t) {
  const before = Object.fromEntries([...t.writer.FIELDS, "cast"].map((key) => [key, structuredClone(live[key])]));
  for (const key of t.writer.FIELDS) live[key] = made[key];
  t.refs.cleanShot(live, t.state.project.cast || [], asked);  // quoted words stay quoted; no "Empty" lines, @names
  const placed = t.castIn(made.action).filter((id) => !(live.cast || []).includes(id));
  if (placed.length) live.cast = [...(live.cast || []), ...placed];
  return before;
}

/** The pictures the writer sees: a cast member's only when the shot or the instruction names them (@Name), and any
 *  picture the user added. Two real rewrites of a beach drone shot with every cast picture attached (2026-12-05) came
 *  back as a shot of the pictured person; a shot that names nobody is rewritten from its text. */
export function shotPictures(rows, text) {
  return rows.filter((row) => {
    const named = /^@([^,]+), a cast member/.exec(row.label || "");
    return !named || String(text).split("@" + named[1]).slice(1).some((rest) => !/^[\w-]/.test(rest));
  });
}

/** Undo: the clip's text and cast as they were before the rewrite. */
export function restoreText(live, before) {
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete live[key];
    else live[key] = value;
  }
}

function close() {
  box?.el.remove();
  box = null;
}

function dropUndo() {
  if (!undo) return;
  clearTimeout(undo.timer);
  undo.button.remove();
  undo = null;
}

function offerUndo(clipId, before) {
  dropUndo();
  const button = make("button", "label-tool cf-rewrite-undo", "Undo");
  button.type = "button";
  button.title = "Bring back the text from before the rewrite";
  button.addEventListener("click", (event) => {
    event.preventDefault();
    const live = tools.clipOf(clipId);
    dropUndo();
    if (!live) return;
    tools.checkpoint();
    restoreText(live, before);
    tools.save();
    tools.renderAll();
    tools.toast("The old text of " + live.name + " is back.");
  });
  undo = { clipId, before, button, timer: setTimeout(dropUndo, UNDO_SECONDS * 1000) };
  place();
}

async function write() {
  if (!box || box.busy) return;
  const clip = tools.clipOf(box.clipId);
  if (!clip) return close();
  const empty = !String(clip.action || "").trim();
  const asked = box.input.value.trim();
  if (empty && !asked) {
    box.note.textContent = "Say what this shot is first.";
    box.note.classList.add("bad");
    return;
  }
  box.busy = true;
  box.input.disabled = true;
  box.go.disabled = true;
  box.go.textContent = empty ? "Writing" : "Rewriting";
  box.note.classList.remove("bad");
  box.note.textContent = "A local model can take a minute.";
  const current = box;
  const folder = tools.state.folder;
  try {
    await tools.bestWriter();
    const bridge = await bridgeContext(clip, tools, asked);  // null unless the shot is a bridge
    const pictures = [...(bridge?.pictures || []), ...shotPictures(await tools.pictures(), [clip.action, clip.dialogue, asked].join(" "))];
    const made = await tools.refs.twice(() => tools.writer.rewrite({ project: tools.state.project, clip: bridge?.clip || clip, ...tools.neighbours(clip),
      directions: (asked || DEFAULT_ASK) + (bridge ? " " + bridge.directions : "") + " " + tools.craft, pictures }), tools.refs.proseShot);
    if (folder !== tools.state.folder) return problem.tellBehind(problem.behind("The text of " + clip.name + " was not written"));
    const live = tools.clipOf(current.clipId);
    if (!live || box !== current) return;
    tools.checkpoint();
    const before = replaceText(live, made, asked, tools);
    close();
    tools.save();
    tools.renderAll();
    offerUndo(live.id, before);
  } catch (error) {
    if (box !== current) return;
    current.busy = false;
    current.input.disabled = false;
    current.go.disabled = false;
    current.go.textContent = empty ? "Write" : "Rewrite";
    current.note.textContent = "";
    problem.failed("The text was not written", error, { at: current.note, retry: () => current.go.click() });
  }
}

/** Opens the instruction box under What happens. False when the panel cannot show it (the caller opens the dialog). */
export function open(clip, t) {
  tools = t;
  if (!t.ready()) {
    t.setup();
    return true;
  }
  if (t.state.clip !== clip.id || t.state.tab !== "shot") {
    const item = t.state.project.timeline.find((entry) => entry.clip === clip.id);
    t.selectClip(clip.id, item?.id || null);
    t.state.tab = "shot";
    t.renderAll();
  }
  if (!rewriteButton()) return false;
  if (box?.clipId === clip.id) {
    if (!box.busy) close();  // a second click on Rewrite closes the box
    return true;
  }
  close();
  const empty = !String(clip.action || "").trim();
  const el = make("div", "cf-rewrite field");  // .field: the editor's own text field look
  const input = make("textarea");
  input.rows = 2;
  input.placeholder = empty ? "What is this shot? A keeper climbs the lighthouse stairs at dusk." : "What should change? Leave empty to tighten it. Or: make it night, slow the camera.";
  const row = make("div", "actions");
  const cancel = make("button", "quiet small", "Cancel");
  cancel.type = "button";
  const go = make("button", "primary small", empty ? "Write" : "Rewrite");
  go.type = "button";
  const note = make("p", "hint");
  row.append(cancel, go);
  el.append(input, row, note);
  cancel.addEventListener("click", () => { if (!box?.busy) close(); });
  go.addEventListener("click", write);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); write(); }
    if (event.key === "Escape" && !box?.busy) { event.preventDefault(); event.stopPropagation(); close(); }
  });
  box = { clipId: clip.id, el, input, go, note, busy: false };
  place();
  el.scrollIntoView({ block: "center" });  // the sticky render footer can cover the bottom of a short panel
  input.focus({ preventScroll: true });
  return true;
}

if (typeof document !== "undefined" && !globalThis.__cfRewrite) {
  globalThis.__cfRewrite = true;
  const watch = () => {
    const body = document.getElementById("inspBody");
    if (!body) return setTimeout(watch, 200);
    new MutationObserver(place).observe(body, { childList: true, subtree: true });
  };
  watch();
}

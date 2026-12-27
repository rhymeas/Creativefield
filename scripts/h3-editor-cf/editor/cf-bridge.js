// CreativeField: a bridge writes its own middle (user 2026-11-26,). A bridge holds the end of one shot and
// lands on the start of the next; when its text names only one side, H3 dissolves between two places or melts what
// has to go. The editor's writer model looks at both frames (the last one held, the first one it lands on) and
// writes, in order, how the shot gets from one to the other: one continuous move, what leaves the frame, nothing
// morphs. A new bridge gets it at once; afterwards Rewrite does the same with both frames (bridgeContext), so there
// is one text helper, not a second "Write the middle" button (user 2026-12-06: "I don't understand why we need
// Rewrite and Write the middle"). Both write in the established H3 template (cf-craft WRITING: timed beats).

import * as problem from "./cf-problem.js";
import { WRITING } from "./cf-craft.js";

const DIRECTIONS = [
  "This shot is a bridge between two shots of the film.",
  "It starts exactly on picture 1, the last frame of the shot before, and must end exactly on picture 2, the first frame of the next shot.",
  "Write what happens in between, in order, as one continuous camera move with no cut, dissolve or fade:",
  "what moves, what leaves the frame and how, and how the camera travels from the first place to the second.",
  "People, animals and objects stay separate and whole; nothing morphs into anything else.",
  "Write it as the H3 template's timed beats (0–2s — A SHORT TITLE: the shot line, the action, the state it ends in), the last beat ending exactly on picture 2.",
].join(" ");

async function frameOf(t, side, last) {
  if (!side?.file) return null;
  const frame = last ? Math.max(0, Number(side.last || 1) - 1) : Number(side.first || 0);
  const asset = await t.postJson("/project/" + t.state.folder + "/grab", { file: side.file, subfolder: side.subfolder || "", frame });
  const reply = await fetch(t.viewUrl(asset.file, asset.subfolder));
  return reply.ok ? reply.blob() : null;
}

// The local writer models, best first (the same list cf-refs sorts pictures with). The editor's default names a file
// that is often not installed (qwen3.5_9b_w4a8_gptq), and Write and Rewrite then failed; the first one ComfyUI
// lists is used instead, and saved, so Rewrite works too.
const LOCAL = ["qwen3.5_9b_w4a8_gptq.safetensors", "qwen3.5_9b_prompt_upsampler_w4a8.safetensors", "qwen3.5_9b_flux3_prompt_upsampler_w4a8.safetensors"];

async function writerSettings(t) {
  const given = t.writer.settings();
  if (given.type !== "comfyui") return given;
  try {
    const info = await (await fetch("/object_info/CLIPLoader")).json();
    const installed = info.CLIPLoader.input.required.clip_name[0];
    // A model picked by hand stays. One of ours, saved here while a better one was missing, gives way to the best
    // installed: the upsamplers write prose, not the shots' form, so the instruct model goes first once it is there.
    if (given.model && installed.includes(given.model) && !LOCAL.includes(given.model)) return given;
    const found = LOCAL.find((name) => installed.includes(name));
    if (!found || found === given.model) return given;
    const next = { ...given, model: found };
    t.writer.saveSettings(next);
    return next;
  } catch (_) {
    return given;
  }
}

// The local 9B model sometimes answers "Action: ... Camera: ... Sound: ..." instead of the JSON asked for, and the
// writer then refuses it (seen 2026-11-26). Its answer is still in ComfyUI's history: the newest text output is read
// and its Action and Camera parts are used.
async function labelledAnswer() {
  try {
    const history = await (await fetch("/history?max_items=1")).json();
    const text = Object.values(history)[0]?.outputs?.["4"]?.text?.[0] || "";
    const part = (name) => (text.match(new RegExp(name + ":\\s*([\\s\\S]*?)(?=\\s+(?:Action|Camera|Speaker|Dialogue|Sound|Music):|$)")) || [])[1]?.trim() || "";
    // Labelled ("Action: ..."), or plain prose with no labels at all (also seen): then everything before a label.
    const action = part("Action") || text.split(/\s+(?:Camera|Speaker|Dialogue|Sound|Music):/)[0].trim();
    return action.length > 40 && !action.startsWith("{") ? { action, camera: part("Camera") } : null;
  } catch (_) {
    return null;
  }
}

/** What a bridge's writer sees besides its text: the frame it starts on and the one it lands on, and how to write the
 *  way between them. Null for any other clip. Rewrite uses it too (cf-rewrite.js). */
export async function bridgeContext(clip, t, asked = "") {
  const link = clip?.link;
  if (!link || link.mode !== "bridge") return null;
  const [from, to] = await Promise.all([frameOf(t, link.a, true), frameOf(t, link.b, false)]);
  const pictures = [];
  if (from) pictures.push({ blob: from, label: "The last frame of the shot before (where this shot starts)" });
  if (to) pictures.push({ blob: to, label: "The first frame of the next shot (where this shot must end)" });
  const said = String(clip.action || "").trim();
  const generic = /^One continuous shot that moves naturally from/.test(said);
  const keep = said && !generic && !asked ? " Keep what the shot's text already says: " + said : "";
  return { pictures, directions: DIRECTIONS + keep, clip: generic ? { ...clip, action: "" } : clip };
}

export async function write(clip, t, quiet = false) {
  const link = clip?.link;
  if (!link || link.mode !== "bridge") return;
  const folder = t.state.folder;
  const given = await writerSettings(t);
  if (folder !== t.state.folder) return;
  if (!t.writer.ready(given)) {
    if (!quiet) problem.needs("A writing model is needed", "Set up a language model under Writing first.");
    return;
  }
  t.toast("Writing how " + clip.name + " gets from one shot to the next...");
  try {
    const ask = await bridgeContext(clip, t);
    let made;
    try {
      made = await t.writer.rewrite({ project: t.state.project, clip: ask.clip, ...t.neighbours(clip), directions: ask.directions + " " + WRITING, pictures: ask.pictures }, given);
    } catch (error) {
      made = given.type === "comfyui" ? await labelledAnswer() : null;
      if (!made) throw error;
    }
    if (folder !== t.state.folder) return problem.tellBehind(problem.behind("The text of " + clip.name + " was not written"));
    const live = t.clipOf(clip.id);
    if (!live) return;
    t.checkpoint();
    live.action = made.action;
    if (made.camera && !String(live.camera || "").trim()) live.camera = made.camera;
    t.save();
    t.renderAll();
    t.toast("Wrote how " + live.name + " gets from one shot to the next. Read it in What happens; Ctrl+Z brings the old text back.", false, t.undoAction);
  } catch (error) {
    problem.failed("The way into " + clip.name + " was not written", error, { retry: () => write(clip, t) });
  }
}

// Write shots and Rewrite call this first, so they also write with the best local model installed.
export const bestWriter = writerSettings;

// CreativeField: a bridge writes its own middle (user 2026-11-26,). A bridge holds the end of one shot and
// lands on the start of the next; when its text names only one side, H3 dissolves between two places or melts what
// has to go. The editor's writer model looks at both frames (the last one held, the first one it lands on) and
// writes, in order, how the shot gets from one to the other: one continuous move, what leaves the frame, nothing
// morphs. It goes into What happens before anything renders; Ctrl+Z brings the old text back. New bridges get it
// at once, any bridge from the button beside Rewrite.

const DIRECTIONS = [
  "This shot is a bridge between two shots of the film.",
  "It starts exactly on picture 1, the last frame of the shot before, and must end exactly on picture 2, the first frame of the next shot.",
  "Write what happens in between, in order, as one continuous camera move with no cut, dissolve or fade:",
  "what moves, what leaves the frame and how, and how the camera travels from the first place to the second.",
  "People, animals and objects stay separate and whole; nothing morphs into anything else. Two or three short sentences.",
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

export async function write(clip, t, quiet = false) {
  const link = clip?.link;
  if (!link || link.mode !== "bridge") return;
  const given = await writerSettings(t);
  if (!t.writer.ready(given)) {
    if (!quiet) t.toast("Set up a language model under Writing first.", true);
    return;
  }
  t.toast("Writing how " + clip.name + " gets from one shot to the next...");
  try {
    const [from, to] = await Promise.all([frameOf(t, link.a, true), frameOf(t, link.b, false)]);
    const pictures = [];
    if (from) pictures.push({ blob: from, label: "The last frame of the shot before (where this shot starts)" });
    if (to) pictures.push({ blob: to, label: "The first frame of the next shot (where this shot must end)" });
    const said = String(clip.action || "").trim();
    const generic = /^One continuous shot that moves naturally from/.test(said);
    const directions = DIRECTIONS + (said && !generic ? " Keep what the shot's text already says: " + said : "");
    let made;
    try {
      made = await t.writer.rewrite({ project: t.state.project, clip: { ...clip, action: generic ? "" : clip.action }, ...t.neighbours(clip), directions, pictures }, given);
    } catch (error) {
      made = given.type === "comfyui" ? await labelledAnswer() : null;
      if (!made) throw error;
    }
    const live = t.clipOf(clip.id);
    if (!live) return;
    t.checkpoint();
    live.action = made.action;
    if (made.camera && !String(live.camera || "").trim()) live.camera = made.camera;
    t.save();
    t.renderAll();
    t.toast("Wrote the middle of " + live.name + ". Read it in What happens; Ctrl+Z brings the old text back.", false, t.undoAction);
  } catch (error) {
    t.toast("Could not write the middle: " + error.message, true);
  }
}

// The button beside Rewrite on a bridge's What happens.
export function button(clip, t) {
  if (clip?.link?.mode !== "bridge") return null;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "label-tool";
  b.textContent = "Write the middle";
  b.title = "The language model looks at the frame this bridge starts on and the one it lands on, and writes how it gets there";
  b.addEventListener("click", (event) => { event.preventDefault(); write(clip, t); });
  return b;
}

// Write shots and Rewrite call this first, so they also write with the best local model installed.
export const bestWriter = writerSettings;

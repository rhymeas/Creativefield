// CreativeField: generate a shot's first or last frame without leaving the editor (user 2026-11-26).
//
// A small bubble pops up at the frame slot in the side panel, or from Generate > Frame picture on the timeline:
// what the picture shows (prefilled from the shot), a model, Generate. It shows the steps as they run, and the
// picture plops into the slot when it is done (undo takes it out again). The graphs are the app's own image
// workflows (native-workflows/minimax-h3-image-t2i, flux2-klein-t2i, qwen-image-21-t2i), run on this ComfyUI.
// H3 Image crushes its blacks; its pictures get the app's toe curve (server/still-tone.ts) when they need it.

import * as problem from "./cf-problem.js";
import { writeSheet, pictureWords } from "./cf-sheet.js";
import { refPicker, acceptPictures } from "./cf-imagebox.js";
import * as cfColour from "./cf-colour.js";
import * as genRecord from "./cf-genrecord.js";
export { pictureWords };
import { checkStill, withAvoid, small } from "./cf-check.js";
import * as workflows from "./cf-workflows.js";
import { keepFrame } from "./cf-owner.js";

const SIZE = { "16:9": [1920, 1088], "9:16": [1088, 1920], "1:1": [1440, 1440] };

// The chips in the frame bubble. Every one runs the app's own workflow for it (cf-workflows.js IMAGE), with the
// clip's references when they are on (user 2026-11-26: H3 takes the references too).
const MODELS = {
  h3: { title: "H3 Image", hint: "Matches the video model's look" },
  klein: { title: "FLUX 3 Klein", hint: "The fastest" },
  qwen: { title: "Qwen Image 2.1", hint: "Strong at text and layout" },
};
const STORE = "cf.frame.model";

// The app's toe curve (server/still-tone.ts STILL_TONE_FILTER), on RGB only: black stays dark, shadows open, mid-tones
// and highlights as made. Its toe slope is under 1, so 8 bits are enough and nothing posterises.
const CURVE = [[0, 0.035], [0.08, 0.11], [0.25, 0.265], [0.5, 0.5], [0.75, 0.75], [1, 1]];
let _toneTable = null;
export function toneTable() {
  if (_toneTable) return _toneTable;
  const table = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    const k = CURVE.findIndex(([a], n) => n > 0 && x <= a);
    const [[x0, y0], [x1, y1]] = [CURVE[k - 1], CURVE[k]];
    table[i] = Math.round((y0 + (y1 - y0) * (x - x0) / (x1 - x0)) * 255);
  }
  return (_toneTable = table);
}

// Colour kept natural (user 2026-11-27: "colors are waaaay too crazy", an oversaturated stock look). Measured as chroma,
// the mean of (max - min) / 255 over the picture, which follows what the eye sees where HSV saturation overrates dark
// areas. The still the user approved (Window N) sits at 0.125; the ones called too vibrant at 0.17 to 0.20. A picture
// above CALM is pulled toward its own grey until it reaches it, by at most a half; a quiet picture is left as it is.
export const CALM = 0.125;
export function calm(px) {
  let sum = 0, n = 0;
  for (let i = 0; i < px.length; i += 16) {   // every 4th pixel is enough to measure
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const hi = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const lo = r < g ? (r < b ? r : b) : (g < b ? g : b);
    sum += (hi - lo) / 255;
    n++;
  }
  const mean = n ? sum / n : 0;
  const keep = mean > CALM ? Math.max(0.5, CALM / mean) : 1;
  if (keep < 1) {
    const comp = 1 - keep;
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      const grey = (0.299 * r + 0.587 * g + 0.114 * b) * comp;
      px[i] = Math.round(grey + r * keep);
      px[i + 1] = Math.round(grey + g * keep);
      px[i + 2] = Math.round(grey + b * keep);
    }
  }
  return { mean, keep };
}

// The picture as it goes into a frame slot: H3 Image's crushed blacks opened with the app's toe curve (tone, only when
// crushed), then its colour calmed. The blob comes back unchanged when neither was needed.
async function opened(blob, tone = true) {
  const image = await createImageBitmap(blob);
  const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
  const g = canvas.getContext("2d");
  g.drawImage(image, 0, 0);
  const data = g.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  let black = 0;
  for (let i = 0; i < px.length; i += 4) if ((77 * px[i] + 150 * px[i + 1] + 29 * px[i + 2]) <= 15 * 256) black++;
  const crushed = tone && black / (px.length / 4) >= 0.015;   // the app's threshold: only crushed pictures are opened
  if (crushed) {
    const table = toneTable();
    for (let i = 0; i < px.length; i += 4) { px[i] = table[px[i]]; px[i + 1] = table[px[i + 1]]; px[i + 2] = table[px[i + 2]]; }
  }
  const { keep } = calm(px);
  if (!crushed && keep === 1) return blob;
  g.putImageData(data, 0, 0);
  return new Promise((done) => canvas.toBlob(done, "image/png"));
}

// Runs a graph with its own client id, reporting each sampling step; returns the picture node "9" saved.
async function run(graph, step) {
  const client = "cf-frame-" + Math.random().toString(36).slice(2, 10);
  const socket = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws?clientId=" + client);
  await new Promise((done) => { socket.onopen = done; socket.onerror = done; setTimeout(done, 1500); });
  const sent = await fetch("/prompt", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: graph, client_id: client }) }).then((r) => r.json()).catch(() => ({}));
  if (!sent.prompt_id) {
    socket.close();
    console.warn("ComfyUI refused the picture", sent.node_errors || sent.error || sent);
    throw new Error("ComfyUI could not start this picture.");
  }
  socket.onmessage = (event) => {
    try {
      const message = JSON.parse(event.data);
      if (message.data?.prompt_id !== sent.prompt_id) return;
      if (message.type === "progress") step(message.data.value, message.data.max);
      if (message.type === "executing" && message.data.node) step(null, null, message.data.node);
    } catch (_) {}
  };
  try {
    for (;;) {
      await new Promise((done) => setTimeout(done, 800));
      const entry = (await fetch("/history/" + sent.prompt_id).then((r) => r.json()).catch(() => ({})))[sent.prompt_id];
      if (!entry) continue;
      if (entry.status?.status_str === "error") {
        const last = (entry.status.messages || []).find((row) => row[0] === "execution_error")?.[1];
        throw new Error(String(last?.exception_message || "The picture model stopped.").slice(0, 200));
      }
      const image = entry.outputs?.[workflows.saveNode(graph)]?.images?.[0];
      if (image) {
        const reply = await fetch("/view?" + new URLSearchParams({ filename: image.filename, subfolder: image.subfolder || "", type: image.type || "output" }));
        return reply.blob();
      }
    }
  } finally {
    socket.close();
  }
}

let bubble = null;
const close = () => { bubble?.remove(); bubble = null; document.removeEventListener("pointerdown", outside, true); };
function outside(event) { if (bubble && !bubble.contains(event.target) && !bubble.dataset.busy) close(); }

// Beside its anchor on the left when there is room, the arrow on its right edge (user 2026-11-26: more room for the
// words than a bubble squeezed under a slot in the side panel); else under or over it as before.
function place(element, anchor) {
  const r = anchor.getBoundingClientRect(), width = 440;
  const beside = r.left - width - 20 > 8;
  element.classList.toggle("beside", beside);
  if (beside) {
    const height = element.offsetHeight || 320;
    const top = Math.max(8, Math.min(window.innerHeight - height - 8, r.top + r.height / 2 - height / 2));
    Object.assign(element.style, { left: r.left - width - 14 + "px", width: width + "px", top: top + "px", bottom: "" });
    element.classList.remove("above");
    element.style.setProperty("--arrow-y", Math.max(18, Math.min(height - 18, r.top + r.height / 2 - top)) + "px");
    return;
  }
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, r.left + r.width / 2 - width / 2));
  const below = r.bottom + 10 + 300 < window.innerHeight;
  Object.assign(element.style, { left: left + "px", width: width + "px", top: below ? r.bottom + 12 + "px" : "", bottom: below ? "" : window.innerHeight - r.top + 12 + "px" });
  element.classList.toggle("above", !below);
  element.style.setProperty("--arrow-x", Math.max(18, Math.min(width - 18, r.left + r.width / 2 - left)) + "px");   // the arrow points at its anchor
}

// One bubble at a time at anchor, closed by a click outside it unless it is busy. The frame bubble and the light
// helper (cf-describe.js) both open through here.
export function openBubble(anchor, parts) {
  close();
  bubble = document.createElement("div");
  bubble.className = "cf-frame-bubble";
  bubble.append(...parts);
  document.body.append(bubble);
  place(bubble, anchor);
  setTimeout(() => document.addEventListener("pointerdown", outside, true));
  return { element: bubble, close };
}

// Opens the bubble for a shot's first or last frame, at anchor (the slot, or the Generate button).
export function open(clip, side, anchor, t) {
  close();
  const label = LABELS[side] || "First frame";
  const refs = referencesOf(clip, t);
  const head = document.createElement("b");
  head.textContent = label + " of " + clip.name;
  const text = document.createElement("textarea");
  text.rows = 4;
  text.placeholder = "What the picture shows";
  text.value = promptFor(clip, refs, t);
  // The model as a row of small chips (user 2026-11-26: the select did not work with references on and looked
  // out of place). Every model draws with the clip's references when they are on, through its own edit workflow.
  const chips = document.createElement("div");
  chips.className = "cf-frame-models";
  let modelId = "h3";
  try { modelId = localStorage.getItem(STORE) || "h3"; } catch (_) {}
  const buttons = Object.entries(MODELS).map(([id, m]) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "quiet";
    chip.textContent = m.title;
    chip.title = m.hint;
    chip.addEventListener("click", () => pick(id, true));
    chips.append(chip);
    return [id, chip];
  });
  const pick = (id, chosen = false) => {
    modelId = id;
    if (chosen) {
      try { localStorage.setItem(STORE, id); } catch (_) {}
    }
    for (const [key, chip] of buttons) chip.setAttribute("aria-pressed", String(key === modelId));
  };
  pick(modelId);
  const go = document.createElement("button");
  go.className = "primary";
  go.textContent = "Generate";
  const row = document.createElement("div");
  row.className = "cf-frame-row";
  row.append(go);
  // The references (user 2026-11-27): the clip's own are on, every project reference and ref pack can be switched in,
  // and pictures pasted or dropped on the box go along first (cf-imagebox.js, shared with Generate reference).
  const picker = refPicker(t, { chosen: refs.map((m) => m.id) });
  const status = document.createElement("div");
  status.className = "cf-frame-status";
  const bar = document.createElement("i");
  status.append(bar, document.createElement("span"));
  openBubble(anchor, [head, text, picker, chips, row, status]);
  acceptPictures(bubble, picker);
  text.focus();
  text.setSelectionRange(text.value.length, text.value.length);
  text.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) go.click();
    if (event.key === "Escape" && !bubble?.dataset.busy) close();
  });

  const say = (words, share = null) => {
    status.lastChild.textContent = words;
    bubble.classList.add("working");
    bar.style.width = share === null ? "" : Math.round(share * 100) + "%";
    bar.classList.toggle("unknown", share === null);
  };
  go.addEventListener("click", async () => {
    const prompt = text.value.trim();
    if (!prompt) return text.focus();
    bubble.dataset.busy = "1";
    const lock = (on) => { text.disabled = go.disabled = on; picker.lock(on); for (const [, chip] of buttons) chip.disabled = on; };
    lock(true);
    try {
      const made = await make(clip, side, prompt, modelId, picker.selected(), t, say);
      close();
      if (!made) return;
      t.toast(label + " of " + made.clip.name + " is ready (" + made.seconds + " s, " + made.title + ").", false, t.undoAction);
    } catch (error) {
      delete bubble?.dataset.busy;
      if (bubble) {
        lock(false);
        bubble.classList.remove("working");
        status.lastChild.textContent = "";
      }
      problem.failed("The picture was not made", error, { at: status, retry: () => go.click() });
    }
  });
}

// What the picture shows, from the shot's text: with references, each pictured @name points at its picture
// ("the person in reference 1"); the others become words.
// The words keep their @names, as every field does (pictureWords turns them into the picture model's terms).
function promptFor(clip, refs, t) {
  const words = String(clip.action || "").replace(/\s+/g, " ").trim();
  return [words, ...scaleLines(String(clip.action || ""), refs.map((m) => ({ ...m, description: "@" + m.name })), refs)].join(" ");
}

// A pictured object's size goes along in words: a reference picture shows Kip filling the frame, and without
// "the size of a golf ball" the picture drew him head-sized (2026-11-26, train window view), as the server's
// cf_craft does for the video's text.
export function sizeOf(description) {
  const d = String(description || "");
  const m = d.match(/\b(?:exactly |about )?the size of (?:an? )?[\w-]+(?: [\w-]+)?/i) || d.match(/\b[\w-]+-sized\b/i)
    || d.match(/\b\d+(?:[.,]\d+)?\s?(?:mm|cm|m|inch(?:es)?|in)\b(?: (?:tall|wide|long|across|high))?/i);
  return m ? m[0].replace(/^(exactly |about )/i, "") : null;
}
function scaleLines(action, pointed, refs) {
  return pointed.flatMap((m, i) => {
    const size = !PEOPLE.has(refs[i].kind || "person") && action.includes("@" + refs[i].name) ? sizeOf(refs[i].description) : null;
    if (!size) return [];
    const said = /^the size of/i.test(size) ? "exactly " + size : size;
    return [m.description[0].toUpperCase() + m.description.slice(1) + " is " + said + ", small next to people and hands."];
  });
}

// One picture from a prompt at about w x h: the chosen model's own CreativeField workflow (cf-workflows.js), its edit
// workflow when references go along (they reach it as Picture 1 to 4), else its text-to-image one. The project's
// look is added to plain words; a shot sheet has its LOOK line and is not rewritten by a prompt helper. Returns the
// PNG blob (opened when the workflow's still tone asks for it, as H3 Image's does) and the model's title.
export async function picture(prompt, modelId, refs, w, h, t, say = () => {}, seed = null) {
  let key = modelId === "h3refs" ? "h3" : modelId;
  // Nobody chose this model (its chip was never pressed): without its files, one that is installed draws the picture.
  let chosen = null;
  try { chosen = localStorage.getItem(STORE); } catch (_) {}
  if (chosen !== key) key = (await workflows.installedModel(key, refs.length)) || key;
  const family = workflows.IMAGE[key] || workflows.IMAGE.h3;
  const shown = refs.length >= family.least ? refs.slice(0, 4) : [];
  const title = family.title + (shown.length ? " with " + shown.length + (shown.length === 1 ? " reference" : " references") : "");
  const sheet = /\nLOOK: /.test(prompt);
  const style = cfColour.style(t.state.project);   // the style with the colour card
  const said = pictureWords(prompt, shown, t.state.project.cast || []);   // @names to the picture model's terms
  const words = style && !sheet ? said.replace(/(\nREFERENCES:)/, ". " + style + ".$1") + (/\nREFERENCES:/.test(said) ? "" : ". " + style + ".") : said;
  let sampled = false;
  say("Starting " + title);
  const workflow = await workflows.load(family.ids[shown.length ? 1 : 0]);
  if ((await workflows.missingModels(workflow.template)).length) {
    throw new Error(family === workflows.IMAGE.h3 ? "The picture model is not on this computer yet."
      : "The files for " + family.title + " are not on this computer yet.");
  }
  const names = await Promise.all(shown.map((member, i) => uploadRef(member.url || t.assetUrl(member), i)));   // url: a pasted picture
  const drawn = Number.isInteger(seed) ? seed : Math.floor(Math.random() * 2 ** 31);
  const megapixels = Math.round((w * h) / 1e5) / 10;
  const graph = workflows.fill(workflow, { prompt: words, seed: drawn, aspect_ratio: workflows.aspectName(w, h),
    megapixels, ...(sheet ? { improve_prompt: false } : {}) }, names);
  // What this picture was made from, kept with the picture (cf-genrecord.js): the exact words, model, workflow, seed,
  // size, references, and the project's style and colour card at that moment.
  const record = { creativefield_generation: 1, time: new Date().toISOString(), model: title, workflow: family.ids[shown.length ? 1 : 0],
    prompt: words, written: prompt, seed: drawn, megapixels, size: [w, h], style, colour_card: t.state.project.cf_colour || null,
    references: shown.map((m, i) => ({ name: m.name || null, kind: m.kind || null, file: m.file || m.url || null, uploaded: names[i] })), graph };
  let blob = await run(graph, (value, max) => {
    if (max) { sampled = true; say("Step " + value + " of " + max, value / max); }
    else say(sampled ? "Finishing" : "Loading " + family.title);
  });
  say("Saving");
  blob = await opened(blob, Boolean(workflow.manifest.stillTone));
  blob = await genRecord.stamp(blob, record);
  return { blob, title, record };
}

// A picture of the project's shape at about this many megapixels, both sides a multiple of 32 (as the app's
// ResolutionSelector makes them). Shot frames are drawn at 6 MP for drafts and 8 MP for finals (user 2026-11-26/27:
// MiniMax at 4 MP was fast and good, and could take more resolution; 8 MP stills were visibly better for the short films).
export function sizeAt(format, megapixels) {
  const [wide, tall] = String(format || "16:9").split(":").map(Number);
  const ratio = wide > 0 && tall > 0 ? wide / tall : 16 / 9;
  const h = Math.sqrt((megapixels * 1e6) / ratio);
  return [Math.round((h * ratio) / 32) * 32, Math.round(h / 32) * 32];
}

async function make(clip, side, prompt, modelId, refs, t, say = () => {}, megapixels = 0, seed = null) {
  const [w, h] = megapixels ? sizeAt(t.state.project.format, megapixels) : SIZE[t.state.project.format || "16:9"] || SIZE["16:9"];
  const was = clip[side]?.file || "", name = "The " + (side === "last" ? "end" : "start") + " picture of " + clip.name;
  const started = Date.now();
  const { blob, title, record } = await picture(prompt, modelId, refs, w, h, t, say, seed);
  const m = { title };
  let asset;
  try {
    asset = await t.upload(new File([blob], clip.id + "_" + side + ".png", { type: "image/png" }), name);
  } catch (error) {
    if (!error.asset) throw error;
    throw await keepFrame(t, error, clip.id, side, was, name);   // another project is open: the picture goes to its own shot
  }
  const live = t.clipOf(clip.id);
  if (!live) return null;
  t.checkpoint();
  const { graph, ...kept } = record;   // the graph stays in the PNG; the slot keeps everything else
  live[side] = { ...asset, gen: kept };
  t.save();
  t.renderAll();
  // The new picture pops into its slot.
  requestAnimationFrame(() => {
    const image = document.querySelector('#inspector .slot img[alt="' + (LABELS[side] || "First frame") + '"]');
    image?.closest(".slot")?.classList.add("cf-plop");
  });
  return { clip: live, title: m.title, seconds: Math.round((Date.now() - started) / 1000) };
}

// The right-click menus and the panel: "Generate image" for a clip that is not rendered yet.
// ---- what a shot starts from (user 2026-11-30: "a toggle to say: generate me a video only from the In this shot
// references and my prompt, or first and/or last frame") -------------------------------------------------------------
// clip.cf_start: absent = automatic; "refs" = no pictures drawn and none used (cf_studio.frame_wanted on the server);
// "first" = a start picture only; "both" = a start and an end picture. The Frames slots of an unused side are dimmed.
export const START_MODES = [
  ["auto", "Automatic: a first frame, an end frame for reveals"],
  ["refs", "References and prompt only"],
  ["first", "First frame"],
  ["both", "First and last frame"],
];

export function startChoice(clip, t) {
  const row = document.createElement("label");
  row.className = "choice cf-start";
  const mode = START_MODES.some(([v]) => v === clip.cf_start) ? clip.cf_start : "auto";
  row.dataset.mode = mode;
  const name = document.createElement("span");
  name.textContent = "Start from";
  const select = document.createElement("select");
  select.setAttribute("aria-label", "What this shot starts from");
  for (const [value, label] of START_MODES) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    option.selected = value === mode;
    select.append(option);
  }
  select.addEventListener("change", () => {
    const live = t.clipOf(clip.id);
    if (!live) return;
    t.checkpoint();
    if (select.value === "auto") delete live.cf_start;
    else live.cf_start = select.value;
    t.save();
    t.renderAll();
  });
  row.append(name, select);
  return row;
}

export function menuRow(clip, t, act) {
  if (!clip || t.activeTake(clip) || clip.kind === "footage") return [];
  const side = sideFor(clip);
  return [act(clip[side] ? "Regenerate image" : "Generate image", () => {
    const item = (t.state.project.timeline || []).find((i) => i.clip === clip.id);
    const anchor = (item && document.querySelector('.block[data-item="' + CSS.escape(item.id) + '"]')) || document.getElementById("screen");
    open(clip, side, anchor, t);
  })];
}

export function panelButton(clip, t) {
  if (!clip || t.activeTake(clip) || clip.kind === "footage") return [];
  const side = sideFor(clip);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "quiet cf-make-picture";
  button.textContent = clip[side] ? "Regenerate image" : "Generate image";
  button.title = "Generate the " + LABELS[side].toLowerCase() + " of this shot, with its references";
  button.addEventListener("click", () => open(clip, side, button, t));
  return [button];
}

// Render draft / final of a placeholder without a picture makes the picture first, with the clip's references
// when it has any (user 2026-11-26), then renders from it (renderFrom).
async function autoPicture(clip, t) {
  const side = sideFor(clip);
  if (clip[side] || !String(clip.action || "").trim()) return true;
  const refs = referencesOf(clip, t);
  let model = "h3";
  try { model = localStorage.getItem(STORE) || "h3"; } catch (_) {}
  let told = false;
  const say = () => { if (!told) { told = true; t.toast("Generating the image for " + clip.name + (refs.length ? " from its references" : "") + " first..."); } };
  try {
    const made = await make(clip, side, promptFor(clip, refs, t), model, refs, t, say);
    if (made) t.toast("Image for " + clip.name + " is ready (" + made.seconds + " s, " + made.title + "). Rendering the clip now.");
    return Boolean(made);
  } catch (error) {
    problem.failed(clip.name + " renders without its picture", error, { retry: () => autoPicture(clip, t) });
    return true;
  }
}

// A camera move that shows what the opening picture does not: crane, rise, aerial, pull back, reveal. Without a
// picture of where it ends, H3 slides the unseen part into whatever is likeliest: on The Last Train a crane over
// the platform became a street in both runs, with or without the camera LoRA (Pad,).
// Returns { start, end, way } (start and end as words for the two views, either may be ""; way is up, down or wide),
// or null for any other camera.
const REVEAL = /\b(crane|jib|booms?|booming|rise|rises|rising|ascend\w*|descend\w*|aerial|drone|bird'?s[- ]eye|pull(s|ing)? (back|out|away)|reveal\w*)\b/i;
const VIEW = /^(a|an|the|high|low|eye|wide|overhead|top|above|below|looking)\b/i;
const UP = /\b(rise|rises|rising|ascend\w*|up|high|above|overhead|aerial|drone|bird'?s[- ]eye)\b/i;
const DOWN = /\b(descend\w*|(crane|boom|jib)s? down|down to|lowers?|lowering|low angle|ground|street level)\b/i;
export function revealMove(camera) {
  const text = String(camera || "").replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");
  if (!REVEAL.test(text)) return null;
  const from = text.match(/\bfrom (.+?)(?= (?:up|down|over|across|past|and|to)\b|,|$)/i);
  const to = text.match(/.*\bto (?:(?:reveal|show|see)\s+)?(.+)$/i);
  const end = to && VIEW.test(to[1]) ? to[1] : to && /\bto (reveal|show|see)\s/i.test(text) ? to[1] : "";
  // Where the move ends decides; a descent that ends low is down even when it starts "from high above".
  const ending = end || text;
  const way = /\bpull(s|ing)? (back|out|away)\b/i.test(text) ? "wide" : /\b(aerial|drone|bird'?s[- ]eye)\b/i.test(text) ? "up"
    : DOWN.test(ending) && !UP.test(end) ? "down" : UP.test(ending) ? "up" : DOWN.test(text) ? "down" : "wide";
  return { start: from ? from[1] : "", end, way };
}

// The end view, spelled out in space: an image model given the opening picture as a reference keeps its viewpoint
// unless the words say plainly where the camera is now (2026-11-26: "the camera has only moved" gave the same
// angle; "seen from far above, looking steeply down" gave a real high angle with the same train, sign and light).
const WAYS = {
  same: "The same camera as reference 1, at the moment the action has ended",   // First and last frame, no camera move
  up: "Seen from far above, the camera looking steeply down",
  down: "Seen from low down near the ground, the camera looking up",
  wide: "A much wider view from much further back, everything in reference 1 now smaller in the frame",
};

// The words for the end picture: the view first, then the shot. Reference 1 is the opening picture.
export function endView(move, words) {
  return WAYS[move.way] + (move.end ? ", " + move.end : "")
    + ". A clearly different viewpoint from reference 1, with the same place, people, objects and light. " + words;
}

// A camera position the references do not show: straight down, from the ground looking up, through glass, as a
// reflection, over a shoulder (user 2026-11-26: clear words and pictures, interesting perspectives).
const UNUSUAL = /\b(top[- ]down|overhead|bird'?s[- ]eye|straight down|vertically down|from (?:high |far )?above|low[- ]angle|worm'?s[- ]eye|from below|looking (?:steeply )?up|ground level|floor level|track (?:bed|level)|through (?:the |a |an |its |her |his )?(?:[\w-]+ ){0,3}(?:window|glass|windscreen|windshield|doorway|door|gap|fence|bars|leaves|crowd)|reflect\w*|mirror\w*|over (?:the|her|his|their|@?\w+(?:'s|’s)) (?:right |left )?shoulder|behind (?:@?\w+(?:'s|’s) |her |his |their |the )?(?:right |left )?shoulder|seen from behind|from behind (?:@\w+|her\b|him\b|them\b)|back to (?:the )?(?:camera|lens)|dutch angle|tilted horizon)/i;
export const unusualView = (camera) => UNUSUAL.test(String(camera || ""));

// Each unusual view spelled out in space, as the end views are (WAYS): with only "Top-down shot straight down onto the
// platform" Qwen drew a side view in one of two runs; "Seen from straight above, the camera looking vertically down"
// gave the top-down view (2026-11-26). The first that matches leads the picture's words.
const SPACES = [
  [/\b(top[- ]down|overhead|bird'?s[- ]eye|straight down|vertically down|from (?:high |far )?above)/i,
    "Seen from straight above, the camera looking vertically down"],
  [/\b(low[- ]angle|worm'?s[- ]eye|from below|looking (?:steeply )?up|ground level|floor level|track (?:bed|level))/i,
    "Seen from very low, close to the ground, the camera looking steeply up"],
  [/\b(reflect\w*|mirror\w*)/i, "Seen from just above the water: the reflection lies in the puddle, glass or mirror in the foreground, upside down only inside it; the picture itself, the floor and the walls stay upright and level"],
  // Before "through": a shot from behind someone looking out of a window is about them (user 2026-11-30, SH020: "seen
  // from behind @Ingrid: over the shoulder look" came out side-on, her shoulder small in the middle of the frame).
  [/\b(over (?:the|her|his|their|@?\w+(?:'s|’s)) (?:right |left )?shoulder|behind (?:@?\w+(?:'s|’s) |her |his |their |the )?(?:right |left )?shoulder|seen from behind|from behind (?:@\w+|her\b|him\b|them\b)|back to (?:the )?(?:camera|lens))/i,
    "Seen from behind and over the shoulder: the person's back, shoulder and the back of the head fill one side of the near foreground, large, soft and close, turned away from the camera toward what they look at; the face is not seen"],
  [/\bthrough\b/i, "Seen through the glass or opening, its frame dark and close in the foreground"],
  [/\b(dutch angle|tilted horizon)/i, "The camera tilted, the horizon at a clear angle"],
];
// The Camera words first; when they name no such view, What happens (user 2026-11-30: the view was written there).
export function spaceOf(camera, action = "") {
  for (const words of [camera, action]) {
    const hit = SPACES.find(([pattern]) => pattern.test(String(words || "")));
    if (hit) return hit[1];
  }
  return "";
}

// People are drawn from their words, not their pictures: given a person's reference photo, the picture models copy
// its front-facing pose whatever the words say (2026-11-26, Qwen and Klein, track-level and puddle views). Their
// likeness in the video comes from the cast pack H3 renders with. Places and objects go in as pictures.
const PEOPLE = new Set(["person", "outfit"]);
export const thingsOf = (refs) => refs.filter((m) => !PEOPLE.has(m.kind || "person"));

// Before a shot renders, its first instant is drawn as a picture and pinned as the first frame: the standard of the
// Theo and Maya story (user 2026-11-26), where every shot started from a checked still and HyperFlow only moved it.
// Without it the editor rendered from short text and references alone: sizes jumped, things appeared, the robot faced
// away. The words are the app's shot sheet (cf-sheet.js); the picture is MiniMax H3 Image with every reference, for
// drafts and finals alike (user 2026-11-26: MiniMax, not Qwen; trials: natural, real perspectives on two seeds where
// Qwen went flat). A crane or reveal also gets its end, drawn from the opening frame. Made once per shot text
// (cf_views), so a picture the user took out stays out until the shot changes. Bridges, extensions and footage hold
// real frames and are left alone. Returns "busy" while it is making them, true when it made one, else false.
// What a shot's picture shows: its places, and the people and objects its text names. A reference that is only ticked
// for the clip stays out (2026-11-26: Kip appeared on the empty platform of the crane shot).
export const pictured = (refs, action) => refs.filter((m) => m.kind === "location" || String(action || "").includes("@" + m.name));
const making = new Set();
const shotKey = (clip) => String(clip.camera || "").trim() + "\n" + String(clip.action || "").trim();
/** True while a shot's start or end picture is drawn before its render: the render buttons say so. */
export const drawing = (id) => making.has(id);

export async function viewPictures(clip, quality, t) {
  const folder = t.state?.folder;   // the project this shot is in
  const camera = String(clip?.camera || "").trim();
  if (!clip || quality === "upscale" || clip.kind === "footage" || clip.link || !String(clip.action || "").trim()) return false;
  const was = clip.cf_views && typeof clip.cf_views === "object" ? clip.cf_views : null;
  const chosen = START_MODES.some(([v]) => v === clip.cf_start) ? clip.cf_start : "auto";
  if (was && was.key === shotKey(clip) && (was.mode || "auto") === chosen) return false;   // a new Start from draws again
  if (typeof clip.cf_views === "string" && clip.cf_views === camera) return false;   // made by the earlier version
  const move = revealMove(camera);
  // What the shot starts from (user 2026-11-30, startChoice): automatic, references and words only, a first frame,
  // or a first and a last frame.
  const mode = chosen;
  if (mode === "refs") return false;
  const needStart = !(clip.first || clip.cf_mid);
  const needEnd = mode === "first" ? false : mode === "both" ? !clip.last : Boolean(move) && !clip.last;
  if (!needStart && !needEnd) return false;
  if (making.has(clip.id)) return "busy";
  making.add(clip.id);
  t.renderAll();   // the render buttons show that the start picture is being drawn
  const refs = referencesOf(clip, t);
  const shown = pictured(refs, clip.action);
  let model = "h3refs";
  const megapixels = quality === "final" ? 8 : 6;   // user 2026-11-27: the quality is nice without overwhelming the GPU, more resolution
  const sizes = {};
  for (const m of thingsOf(refs)) {
    const size = String(clip.action || "").includes("@" + m.name) ? sizeOf(m.description) : null;
    if (size) sizes[m.name] = size;
  }
  // The writer writes each sheet (the Theo and Maya standard, cf-sheet.js writeSheet); the template stands in when it cannot.
  const place = refs.find((m) => m.kind === "location");
  const placePicture = place ? await small(t.assetUrl(place)).catch(() => null) : null;
  const ask = typeof t.writer?.ask === "function" ? (system, user) => t.writer.ask(t.writer.settings(), system, user, placePicture ? [placePicture] : [])
    : () => Promise.reject(new Error("no writer"));
  const sheet = async (view, pictured, end) => (await writeSheet(ask, { view, camera, action: clip.action, end, sizes, placePicture: Boolean(placePicture),
    style: cfColour.style(t.state.project, clip),   // the colour card with this shot's beat
    refs: pictured.map((m) => ({ name: m.name, kind: m.kind === "frame" ? "frame" : m.kind || "person", description: m.description || "" })) })).sheet;
  const what = needStart && needEnd ? "start and end pictures" : needEnd ? "end picture" : "first frame";
  // Plain words (2026-12-11): the model's name in this line was cut off mid-sentence in the editor and meant nothing to
  // most people; the picture's generation record still names it.
  // Each still is looked at before it is used (cf-check.js): with a problem it is drawn once more, told what to avoid.
  const look = (system, user, pictures) => t.writer.ask(t.writer.settings(), system, user, pictures);
  const blind = () => Boolean(t.writer.lastSeen?.().blind);
  const named = shown.filter((m) => m.kind !== "location").map((m) => ({ name: m.name, kind: m.kind === "item" ? "object" : m.kind || "person" }));
  const still = { action: clip.action, camera, cast: named, sizes };
  const left = [], checks = [];
  const stillHere = () => {   // after every wait: nothing of this shot is looked up or written in another project
    if (folder !== t.state.folder) throw problem.behind("The " + what + " of " + clip.name + " was not added");
  };
  const draw = async (side, words, pictured) => {
    stillHere();   // the words took a while: a shot of the same id in another project is not drawn
    // The film's kept seed (project.cf_seed, set by its first render) draws its keyframes too; a redraw takes the next one.
    const kept = Number.isInteger(t.state.project.cf_seed) ? t.state.project.cf_seed : null;
    await make(t.clipOf(clip.id) || clip, side, words, model, pictured, t, undefined, megapixels, kept);
    stillHere();
    if (typeof t.writer?.ask !== "function") return;
    const seen = await checkStill(look, blind, t.assetUrl(t.clipOf(clip.id)[side]), still);
    stillHere();
    checks.push({ side, checked: seen.checked, problems: seen.problems });
    if (seen.ok) return;
    t.toast("The " + (side === "last" ? "end" : "first") + " picture of " + clip.name + " came out wrong (" + seen.problems.join("; ").toLowerCase() + "). Drawing it once more...");
    await make(t.clipOf(clip.id) || clip, side, withAvoid(words, seen.problems), model, pictured, t, undefined, megapixels, kept === null ? null : kept + 1);
    stillHere();
    const again = await checkStill(look, blind, t.assetUrl(t.clipOf(clip.id)[side]), still);
    checks.push({ side, redrawn: true, checked: again.checked, problems: again.problems });
    if (!again.ok) left.push(...again.problems);
  };
  try {
    // Without the picture model the shot renders from its words and references; the app offers Install where it can.
    model = await workflows.installedModel("h3", shown.length);
    if (!model) return false;
    t.toast("Drawing the " + what + " of " + clip.name + " from its references first...");
    const started = Date.now();
    let live = t.clipOf(clip.id) || clip;
    if (needStart) {
      const view = move ? (move.start ? "seen from " + move.start : "") : spaceOf(camera, clip.action);
      await draw("first", await sheet(view, shown.slice(0, 4), false), shown.slice(0, 4));
      live = t.clipOf(clip.id) || live;
    }
    if (needEnd) {
      const opening = { ...(live.first || live.cf_mid), name: "the opening frame", kind: "frame" };
      const pointed = [opening, ...shown].slice(0, 4);
      const view = move ? WAYS[move.way] + (move.end ? ", " + move.end : "") : WAYS.same;
      await draw("last", await sheet(view, pointed, true), pointed);
    }
    stillHere();
    live = t.clipOf(clip.id);
    if (!live) return false;
    live.cf_views = { key: shotKey(live), mode, checks, ...(left.length ? { problems: [...new Set(left)] } : {}) };
    t.save();
    t.toast(what[0].toUpperCase() + what.slice(1) + " of " + clip.name + " ready (" + Math.round((Date.now() - started) / 1000) + " s)"
      + ". Rendering the clip now.", false, t.undoAction);
    if (left.length) problem.needs("Check the pictures of " + clip.name, "Still off after a second try. Regenerate them under Frames.", { details: [...new Set(left)].join("\n") });
    return true;
  } catch (error) {
    problem.failed(clip.name + " renders without its " + what, error, { retry: () => viewPictures(clip, quality, t) });
    return false;
  } finally {
    making.delete(clip.id);
    t.renderAll();
  }
}

// The selected clip on the timeline, for Generate > Frame picture.
export function fromTimeline(t, anchor) {
  const item = (t.state.project.timeline || []).find((i) => i.id === t.state.item);
  const clip = item ? t.clipOf(item.clip) : t.clipOf(t.state.clip);
  if (!clip) return problem.needs("No clip selected", "Select a clip on the timeline first.");
  if (clip.kind === "footage") return problem.needs("This clip is footage", clip.name + " is footage: its first frame is its own. Use Edit as a shot first.");
  open(clip, sideFor(clip), anchor, t);
}

const LABELS = { first: "First frame", last: "Last frame", cf_mid: "Middle frame" };

// A bridge holds its first frame from the shot before and lands on the next one's, so its picture is a middle
// frame; an extension holds its first frame, so it gets its last; anything else its first.
export function sideFor(clip) {
  const mode = clip.link?.mode;
  return mode === "bridge" ? "cf_mid" : mode === "extend_after" ? "last" : "first";
}

// The pictured references the clip uses (its cast list), up to four, people first.
const ORDER = { person: 0, outfit: 1, item: 2, location: 3, style: 4 };
function referencesOf(clip, t) {
  const chosen = new Set(clip.cast || []);
  return (t.state.project.cast || []).filter((m) => chosen.has(m.id) && m.file)
    .sort((a, b) => (ORDER[a.kind || "person"] ?? 5) - (ORDER[b.kind || "person"] ?? 5)).slice(0, 4);
}

async function uploadRef(url, index) {
  const blob = await (await fetch(url)).blob();
  const form = new FormData();
  form.append("image", blob, "cf_frame_ref_" + index + ".png");
  form.append("subfolder", "cf_frame");
  form.append("overwrite", "true");
  const reply = await fetch("/upload/image", { method: "POST", body: form });
  if (!reply.ok) throw new Error("ComfyUI would not take a reference picture.");
  const made = await reply.json();
  return (made.subfolder ? made.subfolder + "/" : "") + made.name;
}

// No /free before an H3 Image still (it was here from 2026-11-26): the still and the video share the 32B text encoder,
// and a full /free threw it out only for the still to load it again, and the next clip to reload H3. ComfyUI frees
// what the picture model needs by itself (, DOC-2796).

// Render draft / final from the timeline's right-click menu on a placeholder (user 2026-11-26). A placeholder with
// a picture is rendered from what is around it: a bridge already holds the end of the clip before and lands on the
// first frame of the next one, and its middle picture guides it (cf_link.add_mid). A plain shot starts on the last
// frame of the clip before it on the timeline, and its picture moves to the middle as the guide it passes through.
// Anything else renders as before.
export async function renderFrom(item, clip, quality, t) {
  const folder = t.state.folder;
  const left = () => problem.tellBehind(problem.behind(clip.name + " did not render"));
  if (!t.activeTake(clip) && clip.kind !== "footage" && !(clip.first || clip.cf_mid || clip.last)) {
    await autoPicture(clip, t);
    if (folder !== t.state.folder) return left();
    clip = t.clipOf(clip.id) || clip;
  }
  const picture = clip.first || clip.cf_mid || clip.last;
  if (t.activeTake(clip) || !picture || clip.link) return t.renderClip(clip, quality);
  if (!String(clip.action || "").trim()) {
    return problem.needs("Nothing to render yet", "Write what happens in " + clip.name + " first, then render it.");
  }
  const before = (t.state.project.timeline || [])
    .filter((other) => other.id !== item.id && other.start + (other.out - other.in) <= item.start + 1 && t.activeTake(t.clipOf(other.clip)))
    .sort((a, b) => (b.start + b.out - b.in) - (a.start + a.out - a.in))[0];
  if (before && clip.first && !clip.cf_mid) {
    const take = t.activeTake(t.clipOf(before.clip));
    try {
      const start = await t.postJson("/project/" + folder + "/grab", { file: take.file, subfolder: take.subfolder, frame: Math.max(0, before.out - 1) });
      if (folder !== t.state.folder) return left();
      t.checkpoint();
      clip.cf_mid = clip.first;   // the picture becomes the guide in the middle
      clip.first = start;         // the shot starts where the clip before ends
      t.save();
      t.renderAll();
      t.toast(clip.name + " starts on the last frame of " + t.clipOf(before.clip).name + " and passes through its image.");
    } catch (error) {
      return problem.failed("The shot was not started", error, { retry: () => renderFrom(item, clip, quality, t) });
    }
  }
  await t.flush();
  if (folder !== t.state.folder) return left();
  return t.renderClip(clip, quality);
}

// The viewer shows an unrendered clip's frame picture, with a small note, instead of only "not rendered yet"
// (user 2026-11-26). Without a picture it shows the editor's words as before.
export function slate(element, clip, url, words) {
  const asset = clip && (clip.first || clip.cf_mid || clip.last || clip.cf_board);   // a storyboard sketch until there is a frame (cf-board.js)
  if (!asset) {
    element.textContent = words;
    return;
  }
  const image = document.createElement("img");
  image.className = "cf-slate-picture";
  image.alt = "";
  image.src = url(asset);
  const note = document.createElement("span");
  note.className = "cf-slate-note";
  note.textContent = (clip.first ? "First frame" : clip.cf_mid ? "Middle frame" : clip.last ? "Last frame" : "Storyboard") + " · not rendered yet";
  element.replaceChildren(image, note);
}

// An unrendered clip on the timeline shows its picture, so the placeholder already looks like the shot.
export function placeholder(film, clip, url) {
  const asset = clip.first || clip.cf_mid || clip.last || clip.cf_board;
  if (!asset) return;
  film.classList.add("still", "cf-placeholder");
  film.style.backgroundImage = "url(" + url(asset) + ")";
}

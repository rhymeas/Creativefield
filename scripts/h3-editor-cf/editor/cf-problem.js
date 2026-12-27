// CreativeField: the Film Studio's one calm problem card (the app's rule 36), in plain JavaScript. A failure is shown
// here, never as a toast: a title naming what failed, one sentence, one action, Details and close. Tones: failed, needs,
// working. It stands where the person pressed (`at`: the card goes directly above that element; else inside the open
// dialog), and otherwise at the lower right above the timeline, so Export and the play controls stay free.
import { plainProblem, shortPaths } from "./cf-words.js";

/** The cards standing now, oldest first. */
export const shown = [];
const shots = new Map();
const page = () => (typeof document === "undefined" ? null : document);
const BADGE = { failed: "!", needs: "i", working: "" };

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** The card as an element. `close` adds the X. */
function draw(card, close) {
  const node = make("div", "cf-problem cf-problem--" + card.tone);
  node.setAttribute("role", card.tone === "failed" ? "alert" : "status");
  const badge = make("span", "cf-problem-badge", BADGE[card.tone]);
  badge.setAttribute("aria-hidden", "true");
  const body = make("div", "cf-problem-body");
  body.append(make("b", "", card.title), make("p", "", card.text));
  const actions = make("div", "cf-problem-actions");
  // `other` is the quieter, deliberate second way (leave without saving); it never stands first.
  for (const [action, className] of [[card.action, "cf-problem-act"], [card.other, "cf-problem-more"]]) {
    if (!action) continue;
    const button = make("button", className, action.label);
    button.type = "button";
    button.addEventListener("click", () => { card.close(); action.run(); });
    actions.append(button);
  }
  if (card.details) {
    const raw = make("pre", "", card.details), more = make("button", "cf-problem-more", "Details");
    raw.hidden = true;
    more.type = "button";
    more.setAttribute("aria-expanded", "false");
    more.addEventListener("click", () => {
      raw.hidden = !raw.hidden;
      more.textContent = raw.hidden ? "Details" : "Hide details";
      more.setAttribute("aria-expanded", String(!raw.hidden));
      place();
    });
    actions.append(more);
    body.append(actions, raw);
  } else body.append(actions);
  node.append(badge, body);
  if (close) {
    const x = make("button", "cf-problem-close", "\u00d7");
    x.type = "button";
    x.setAttribute("aria-label", "Close");
    x.addEventListener("click", card.close);
    node.append(x);
  }
  return node;
}

/** How far above the bottom of the screen a floating card of `height` stands: the lowest place where it covers none of
 *  `obstacles` (the timeline, the panel's buttons, the play controls), else at the top of the screen. */
export function freeBottom(height, left, right, viewport, obstacles) {
  const inWay = obstacles.filter((box) => box.height > 0 && box.left < right && box.right > left);
  for (const edge of [viewport, ...inWay.map((box) => box.top)].sort((a, b) => b - a)) {
    const bottom = edge - 8, top = bottom - height;
    if (top >= 8 && !inWay.some((box) => box.top < bottom && box.bottom > top)) return viewport - bottom;
  }
  return Math.max(8, viewport - 8 - height);
}

/** The tallest stretch of screen over `left` to `right` that none of `obstacles` takes. */
function largestRoom(left, right, viewport, obstacles) {
  const inWay = obstacles.filter((box) => box.height > 0 && box.left < right && box.right > left);
  return Math.max(0, ...[viewport, ...inWay.map((box) => box.top)].map((edge) =>
    edge - 8 - Math.max(8, ...inWay.filter((box) => box.top < edge - 8).map((box) => box.bottom))));
}

/** Where the floating card goes. Taller than every free stretch (open Details, a low window), it gets that stretch's
 *  height as `max` and scrolls; with next to no room at all it stays whole (`max` 0). */
export function spot(height, left, right, viewport, obstacles) {
  const room = largestRoom(left, right, viewport, obstacles);
  const max = height > room && room >= 96 ? room : 0;
  return { bottom: freeBottom(max || height, left, right, viewport, obstacles), max };
}

// The top bar (Export), the timeline, the panel's buttons, the play controls and the selected shot's own Try again.
export const KEEP_FREE = ["header.bar", ".timeline", ".inspector-foot", ".transport", "#inspector .cf-problem-actions"];
function position(layer) {
  const boxes = KEEP_FREE.flatMap((part) => [...page().querySelectorAll(part)]).map((node) => node.getBoundingClientRect());
  layer.style.maxHeight = layer.style.overflowY = "";
  const own = layer.getBoundingClientRect();
  const { bottom, max } = spot(own.height, own.left, own.right, window.innerHeight, boxes);
  if (max) { layer.style.maxHeight = max + "px"; layer.style.overflowY = "auto"; }
  layer.style.bottom = bottom + "px";
}

let placing = 0;
/** Places the floating card again: the editor was drawn again, the window changed size or the page scrolled. */
export function place() {
  if (placing || !page()?.getElementById("cfProblems")) return;
  placing = requestAnimationFrame(() => {
    placing = 0;
    const layer = page().getElementById("cfProblems");
    if (layer) position(layer);
  });
}
if (typeof window !== "undefined" && window.addEventListener) {
  window.addEventListener("resize", place);
  window.addEventListener("scroll", place, true);
}

// The floating card: one at a time, the newest; the others wait behind "+1 more".
function float() {
  const doc = page();
  if (!doc) return;
  let layer = doc.getElementById("cfProblems");
  const waiting = shown.filter((card) => card.floating);
  if (!waiting.length) return layer?.remove();
  if (!layer) {
    layer = make("div", "cf-problems");
    layer.id = "cfProblems";
    doc.body.append(layer);
  }
  const nodes = [waiting.at(-1).node];
  if (waiting.length > 1) {
    const more = make("button", "cf-problem-next", "+" + (waiting.length - 1) + " more");
    more.type = "button";
    more.addEventListener("click", () => {
      const [first] = shown.splice(shown.indexOf(waiting[0]), 1);
      shown.push(first);
      float();
    });
    nodes.push(more);
  }
  layer.replaceChildren(...nodes);
  position(layer);
}

/** Raises a card; one with the same key takes the place of the one standing. */
export function show({ title, text, tone = "failed", action = null, other = null, details = "", at = null, key = title }) {
  clear(key);
  const card = { title, text, tone, action, other, details, key, node: null, floating: false, dialog: null };
  card.close = () => {
    const i = shown.indexOf(card);
    if (i >= 0) shown.splice(i, 1);
    card.node?.remove();
    float();
  };
  shown.push(card);
  const doc = page();
  if (!doc) return card;
  card.node = draw(card, true);
  const dialog = [...doc.querySelectorAll("dialog[open]")].at(-1);
  if (at?.isConnected) at.before(card.node);
  else if (dialog) {
    const foot = dialog.querySelector(":scope > .exporter-foot");
    if (foot) foot.before(card.node);
    else dialog.append(card.node);
  } else card.floating = true;
  if (card.floating) float();
  else {
    card.dialog = card.node.closest("dialog");
    card.dialog?.addEventListener("close", () => leave(card), { once: true });
    card.node.scrollIntoView({ block: "nearest" });
  }
  return card;
}

// A card belongs to the dialog it stands in and goes with it (a dialog is shared: RefPacks and the cast catalog). The
// unsaved change and the project that did not open stay, floating.
function leave(card) {
  if (!shown.includes(card)) return;
  if (card.key !== "save" && card.key !== "open") return card.close();
  card.floating = true;
  card.dialog = null;
  card.node?.remove();
  float();
}

/** A dialog opens with other content: what failed in its last content goes. */
export function clearIn(dialog) {
  for (const card of shown.filter((card) => card.dialog === dialog)) leave(card);
}

/** Another project opens: nothing about the last one stays, so no button can act on the wrong project. */
export function reset() {
  for (const card of [...shown]) card.close();
  shots.clear();
}

/** A change could not be saved, and another project was asked for: stay, or leave on purpose. */
export const unsaved = (again, leaveAnyway) => show({ key: "save", title: "Your last change was not saved",
  text: "Try again before you open another project. Leaving now loses everything you changed since the last save.",
  action: { label: "Try again", run: again }, other: { label: "Leave without saving", run: leaveAnyway } });

export function clear(key) {
  for (const card of shown.filter((card) => card.key === key)) card.close();
}

const messageOf = (error) => String(error?.message ?? error ?? "");
// The server refuses in short sentences with no capital or full stop ("... takes up to 240 at a time"), which
// plainProblem takes for raw text. Such a sentence is finished here; one that names fields, code or ids stays raw.
const TECHNICAL = /[{}<>_$\\=\/\n]|\b(?:null|true|JSON|GET|object|ids?|op|operation|unknown|expected|shape|device|tensor|dtype|CUDA|NoneType|undefined|traceback|errno|\w+Error|Exception)\b|\bmust be (?:one of|a |an )|\bis a list\b|^no (?:sound|VFX clip|clip|timeline item|cast member|bin|note|take|pack) |Cannot read|is not a function|is not defined|Unexpected token/i;

// A batch names the operation before the server's sentence; the person pressed one button and never saw the batch.
const OPERATION = /^operation \d+ \([\w.-]+\): /;
const QUOTED = /"[^"]*"|\u201c[^\u201d]*\u201d|(?<!\w)'[^']*'(?!\w)/g;
let clipNames = () => [];
/** Where the clips' names come from: a name may hold any word or sign and says nothing about the sentence. */
export const names = (from) => { clipNames = from; };
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The sentence as it is judged: every quoted or known clip name is replaced by a plain word. */
function judged(text) {
  const known = clipNames().filter((name) => name?.length > 1).sort((a, b) => b.length - a.length);
  const bare = text.replace(QUOTED, "Clip");
  return known.length ? bare.replace(new RegExp("(?<!\\w)(?:" + known.map(literal).join("|") + ")(?!\\w)", "g"), "Clip") : bare;
}

const finished = (text) => text[0].toUpperCase() + text.slice(1).replace(/[^.!?]$/, "$&.");

function plain(raw) {
  const text = raw.trim().replace(OPERATION, ""), bare = judged(text);
  let known = plainProblem(bare);
  if (known.title === "Something went wrong" && bare && !TECHNICAL.test(bare)) {
    const said = plainProblem(finished(bare));
    if (!said.title) return { ...said, text: shortPaths(finished(text)) };
  }
  // A plain sentence is said as the server wrote it, names included; anything else keeps the whole raw text in Details.
  if (!known.title) return { ...known, text: shortPaths(text) };
  return { ...known, details: shortPaths(raw.trim()) || known.details };
}

// ComfyUI's own word for a render somebody stopped: nothing is wrong.
const stopped = (raw) => /^The render was interrupted\.?$/i.test(raw.trim()) || plainProblem(raw).calm;

// What the person started and another project's opening cut short: one sentence, and never a button, which would act on
// the project now open. `what` starts the sentence.
export function behind(what) {
  const error = new Error(what[0].toUpperCase() + what.slice(1) + ", because you opened another project.");
  error.behind = true;
  return error;
}
/** The files that did not arrive: `did` is "added" or "imported". */
export const behindFiles = (files, did) => behind(files.length === 1 ? 'The file "' + files[0].name + '" was not ' + did
  : files.length + " files were not " + did);
export const tellBehind = (error) => { needs("Left in the other project", error.message, { key: error.message }); };

/** Something the person pressed failed. `title` names what; `retry` repeats exactly that. */
export function failed(title, error, { retry, action, at, key } = {}) {
  if (error?.behind) return tellBehind(error);
  const raw = messageOf(error);
  if (stopped(raw)) { clear(key || title); return null; }
  const words = plain(raw);
  return show({ title, text: words.text, details: words.details, at, key,
    tone: ["start-comfy", "connect-comfy"].includes(words.fix) ? "needs" : "failed",
    action: action || (retry ? { label: "Try again", run: retry } : null) });
}

/** Something is missing or has to happen first: not broken. */
export const needs = (title, text, options = {}) => show({ ...options, title, text, tone: "needs" });

/** The editor's own `toast(message, true)`: a failure or a refusal that no step above gave a title of its own. */
export function fromToast(message, action = null) {
  const raw = messageOf(message);
  if (stopped(raw)) return null;
  const words = plain(raw);
  return show({ title: words.title || "Not done", text: words.text, details: words.details, action,
    tone: words.title ? "failed" : "needs", key: raw });
}

// A shot whose render did not start keeps the reason until it is rendered again. (A render that started and failed is
// kept in the project as clip.error, with its settings in clip.cf_failed.)
export function shotFailed(id, error, job = {}) { if (!stopped(messageOf(error))) shots.set(id, { reason: messageOf(error), job }); }
/** The key of a shot's own floating card. */
export const shotKey = (id) => "shot:" + id;
export const shotClear = (id) => { shots.delete(id); clear(shotKey(id)); };
export const shotHas = (id) => shots.has(id);
export const shotReason = (clip) => shots.get(clip.id)?.reason || clip.error || "";

/** The settings that repeat a render job. An upscale's job says "final" and names the take it enlarges. */
export function again(job = {}) {
  if (!job.upscaled) return { quality: job.quality || "draft", detail: job.detail, upscaler: job.upscaler };
  return { quality: "upscale", detail: job.detail, upscaler: job.upscaler };
}

/** The editor takes the server's project: a shot with a render of its own (queued or done) has no old failure left. */
export function adopted(before, project) {
  const queued = new Set((before?.pending || []).map((job) => job.id));
  const old = new Map((before?.clips || []).map((clip) => [clip.id, clip]));
  for (const job of project.pending || []) if (!queued.has(job.id)) shotClear(job.clip);
  for (const clip of project.clips || []) {
    const was = old.get(clip.id);
    if (!was) continue;
    const takes = new Set((was.takes || []).map((take) => take.id));
    if ((clip.takes || []).some((take) => !takes.has(take.id))) shotClear(clip.id);
    else if (clip.error && clip.error !== was.error) shots.delete(clip.id);   // the newer failure and its settings win
  }
}

/** The card in the shot's own panel, or null when nothing failed. `render(settings)` renders it again. */
export function shotCard(clip, render) {
  const raw = shotReason(clip);
  if (!raw || !page()) return null;
  return draw({ title: "This shot did not render", ...shotWords(raw), close: () => {},
    action: { label: "Try again", run: () => render(shots.get(clip.id)?.job || clip.cf_failed || { quality: "draft" }) } }, false);
}

/** What a failed shot says. An interrupted render is not an error, but the shot still has no picture: say so. */
export function shotWords(raw) {
  if (stopped(raw)) return { tone: "needs", text: "The render was interrupted before it finished.", details: "" };
  const words = plain(raw);
  return { tone: "failed", text: words.text, details: words.details };
}

if (typeof window !== "undefined") window.cfProblem = { show, failed, needs, clear };

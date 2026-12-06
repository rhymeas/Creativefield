// CreativeField: the Film Studio's references panel (user 2026-11-25, Pad).
//
// The editor keeps every reference as a cast member with a kind (cf_refs.py): person, item, location, style
// (look and light) or outfit. This module shows them in one section per kind, takes one or many pictures dropped
// on the panel or on a clip, and sorts each new picture into its kind with a local text model that sees pictures,
// run by this ComfyUI with its own Generate Text node. The kind it proposes stays editable under "Used as".
//
// A dropped picture is: uploading -> sorting -> sorted. Sorting that fails leaves it a person and says so, so the
// user picks the kind. Only the sorting state lives here; everything else is the project's cast.

import { askPicture } from "./cf-vision.js";
import * as vt from "./cf-viewertools.js";
import { isPicture } from "./cf-paste.js";   // PNG, JPEG or WebP, and not empty

export const KINDS = [
  ["person", "People", "Person"],
  ["location", "Places", "Place"],
  ["item", "Props", "Prop"],
  ["style", "Look", "Look"],   // look and light; the short word keeps the group heading on one line
  ["outfit", "Outfits", "Outfit"],
];
const WORD = { person: "person", item: "item", location: "location", look: "style", style: "style", outfit: "outfit" };

const SYSTEM = "You sort reference pictures for a film. Answer with exactly one word from this list: "
  + "person, item, location, look, outfit. person = a character or creature the shot shows. "
  + "item = an object or prop, a robot or a vehicle. location = a place, room or landscape. "
  + "look = a picture used only for its light, colours or mood. outfit = clothes shown without a person.";

let tools = null;             // () => the editor's toolbox, from editor.js (bind)
export const bind = (get) => { tools = get; };

const sorting = new Set();   // ids of cast members whose kind is still being worked out

export const kindOf = (person) => (KINDS.some(([k]) => k === person.kind) ? person.kind : "person");

// The next free name for a kind: Place 1, Place 2, ... so @Place 2 can be written in a shot at once.
export function nextName(cast, kind) {
  const base = (KINDS.find(([k]) => k === kind) || KINDS[0])[2];
  const taken = new Set(cast.map((p) => p.name));
  let n = 1;
  while (taken.has(base + " " + n)) n += 1;
  return base + " " + n;
}

// The kind a picture shows, from the local model: one of KINDS' ids, or null when it cannot tell.
export async function sortPicture(asset) {
  const text = await askPicture(asset, SYSTEM, "Which one word fits this reference picture?", 8);
  return typeof text === "string" ? WORD[(text.toLowerCase().match(/[a-z]+/) || [""])[0]] || null : null;
}

// Pictures dropped or picked: each becomes a reference at once (named for now as a person), then is sorted.
// ed is the editor's toolbox: { project(), upload(file), save(), render(), toast(text, bad), select(id), clipOf(id), uid }
// clip, when given, takes every new reference into its cast.
export async function addPictures(files, ed, clip = null) {
  const pictures = [...files].filter(isPicture);
  if (!pictures.length) return ed.toast("Drop pictures: PNG, JPEG or WebP files.", true);
  const added = [];
  for (const file of pictures) {
    try {
      const asset = await ed.upload(file);
      const cast = (ed.project().cast = ed.project().cast || []);
      const person = { id: ed.uid("p"), name: nextName(cast, "person"), description: "", kind: "person", ...asset };
      cast.push(person);
      const live = clip && ed.clipOf(clip.id);   // the live clip: the project may have been read again
      if (live) live.cast = [...(live.cast || []), person.id];
      // A project reference is selected in every shot that is not rendered yet; the user unselects instead.
      if (!clip) for (const other of ed.project().clips || []) {
        if (other.kind !== "footage" && !(other.takes || []).length && !(other.cast || []).includes(person.id)) other.cast = [...(other.cast || []), person.id];
      }
      sorting.add(person.id);
      added.push([person, asset]);
    } catch (error) {
      ed.toast(file.name + ": " + error.message, true);
    }
  }
  if (!added.length) return;
  if (!clip && added.length === 1) ed.select(added[0][0].id);
  ed.save();
  ed.render();
  let unsure = 0;
  for (const [person, asset] of added) {
    const kind = await sortPicture(asset);
    sorting.delete(person.id);
    const live = (ed.project().cast || []).find((p) => p.id === person.id);
    if (!live) continue;   // removed while it was being sorted
    if (!kind) unsure += 1;
    else if (kind !== live.kind) {
      const wasAuto = /^Person \d+$/.test(live.name);
      live.kind = kind;
      if (wasAuto) live.name = nextName(ed.project().cast.filter((p) => p.id !== live.id), kind);
    }
    ed.save();
    ed.render();
  }
  ed.pack?.();   // the project's references are kept as its RefPack
  const where = clip ? " and in " + clip.name : "";
  ed.toast(added.length + (added.length === 1 ? " reference" : " references") + " added" + where + "."
    + (unsure ? " " + unsure + " could not be sorted: pick its kind under Used as." : ""), Boolean(unsure));
}

// A picture pasted into a shot's What happens (user 2026-11-30: "click into the prompt field and paste it and it auto
// applies and i can reference it"): it becomes a reference of this shot only, and the caller puts its @Name at the
// caret. The local model then sorts it like a dropped picture; when that renames it (Person 3 -> Location 1), every
// @Person 3 in the shots' text follows. rename(old, new) lets the caller keep its caret. Returns the reference.
export async function pasteReference(file, ed, clip, rename = () => {}) {
  if (!isPicture(file)) throw new Error("Paste a PNG, JPEG or WebP picture.");
  const asset = await ed.upload(file);
  ed.checkpoint();
  const cast = (ed.project().cast = ed.project().cast || []);
  const person = { id: ed.uid("p"), name: nextName(cast, "person"), description: "", kind: "person", ...asset };
  cast.push(person);
  const live = ed.clipOf(clip.id);
  if (live && !(live.cast || []).includes(person.id)) live.cast = [...(live.cast || []), person.id];
  sorting.add(person.id);
  sortPicture(asset).then((kind) => {
    sorting.delete(person.id);
    const now = (ed.project().cast || []).find((p) => p.id === person.id);
    if (!now || !kind || kind === now.kind) return;
    const old = now.name;
    now.kind = kind;
    if (/^Person \d+$/.test(old)) now.name = nextName(ed.project().cast.filter((p) => p.id !== now.id), kind);
    if (now.name !== old) {
      const mention = new RegExp("@" + escape(old) + "(?![\\w-])", "g");
      for (const shot of ed.project().clips || []) if (shot.action) shot.action = shot.action.replace(mention, "@" + now.name);
    }
    ed.save();
    rename(old, now.name);
  }).catch(() => sorting.delete(person.id));
  ed.pack?.();
  return person;
}

// A generated picture becomes a reference of the given kind (cf-refgen.js): named (or the next free name of its
// kind), described, selected in every shot not rendered yet, and packed with the project's references.
export function addReference(asset, { name = "", kind = "person", description = "" }, ed) {
  ed.checkpoint();
  const cast = (ed.project().cast = ed.project().cast || []);
  const taken = new Set(cast.map((p) => p.name));
  const person = { id: ed.uid("p"), name: name && !taken.has(name) ? name : nextName(cast, kind), description, kind, ...asset };
  cast.push(person);
  for (const other of ed.project().clips || []) {
    if (other.kind !== "footage" && !(other.takes || []).length) other.cast = [...(other.cast || []), person.id];
  }
  ed.save();
  ed.render();
  ed.pack?.();
  return person;
}

// A shot the language model wrote, made fit to render (found writing "The Last Train", 2026-11-26): the local
// model fills fields it leaves empty with "Empty" or "None", which H3 would then say or play; it calls references
// "the woman from the first image", a numbering the video model never sees; and it names them without the @ that
// ties a name to its reference. Changes the shot in place and returns it.
const NOTHING = /^\s*(empty|none|n\/?a|null|nothing|no speech|no dialogue|no music|silence|-|—)\s*\.?\s*$/i;
const ORDINAL = "(?:first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|\\d+)";
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// asked: the brief or directions the shot was written from. Words quoted there (a sign that reads "LAST STOP") stay
// quoted in What happens, as the user spelled them: the writer often drops the quotes (2026-11-26), and the render
// asks for exact lettering only where words are quoted (cf_craft).
export function cleanShot(shot, cast, asked = "") {
  for (const key of ["action", "camera", "speaker", "dialogue", "sound", "music"]) {
    if (typeof shot[key] === "string" && NOTHING.test(shot[key])) shot[key] = "";
  }
  let text = String(shot.action || "");
  // Labelled parts the model wrote into What happens ("Speaker: empty. Sound: rain. Music: empty.") go to their own
  // fields, where those are empty; parts that say nothing are dropped.
  const LABELS = { camera: "camera", speaker: "speaker", "who speaks": "speaker", dialogue: "dialogue", "what they say": "dialogue", sound: "sound", music: "music" };
  const parts = text.split(/\s+(?=(?:Camera|Speaker|Who speaks|Dialogue|What they say|Sound|Music):\s)/i);
  text = (parts.shift() || "").replace(/^\s*(?:Action|What happens)\s*:\s*/i, "");
  for (const part of parts) {
    const [, label, value] = part.match(/^([^:]+):\s*([\s\S]*)$/) || [];
    const key = LABELS[String(label || "").toLowerCase()];
    const said = String(value || "").trim().replace(/\.$/, "");
    if (!key || NOTHING.test(said) || /says nothing|no one speaks|nobody speaks|no dialogue/i.test(said)) continue;
    if (!String(shot[key] || "").trim()) shot[key] = said;
  }
  text = text.replace(new RegExp(",?\\s*(?:from|in|of|shown in|as in|like in) the " + ORDINAL + " (?:image|picture|reference|photo)", "gi"), "");
  text = text.replace(new RegExp("the " + ORDINAL + " (?:image|picture|reference|photo)(?:'s)?", "gi"), "the reference");
  text = text.replace(/\s+(?:image|picture)(?=\s*[,.;:])/gi, "");   // "the young woman image," left over from "from the first image"
  for (const member of [...cast].filter((m) => m.name).sort((a, b) => b.name.length - a.name.length)) {
    if (text.includes("@" + member.name)) continue;
    // The first plain mention becomes @Name, so the name is tied to its reference.
    text = text.replace(new RegExp("(^|[^@\\w])(" + escape(member.name) + ")(?!\\w)"), "$1@$2");
  }
  for (const [, words] of String(asked || "").matchAll(/["“]([^"“”]{1,60})["”]/g)) {
    text = text.replace(new RegExp("([\"“]?)\\b" + escape(words) + "\\b([\"”]?)", "i"), (all, open, close) => (open && close ? all : '"' + words + '"'));
  }
  shot.action = text.replace(/\s{2,}/g, " ").replace(/\s+([,.])/g, "$1").trim();
  return shot;
}

// The local writer model now and then answers outside the form asked for (2026-11-26, Write shots and Write the
// middle); asking once more almost always works, so a writer call gets one quiet second try before it fails.
const OUT_OF_FORM = /form asked for|left What happens empty|not in the form|Unexpected token|JSON/i;
export async function twice(ask, fromProse = null) {
  try {
    return await ask();
  } catch (error) {
    if (!OUT_OF_FORM.test(String(error?.message || error))) throw error;
  }
  try {
    return await ask();
  } catch (error) {
    // The installed local models are prompt upsamplers: they write a good shot as plain prose and no JSON. For one
    // shot that prose is the answer: it is taken as What happens (cleanShot then moves labelled parts to their fields).
    if (!fromProse || !OUT_OF_FORM.test(String(error?.message || error))) throw error;
    const history = await (await fetch("/history?max_items=1")).json().catch(() => ({}));
    const text = String(Object.values(history)[0]?.outputs?.["4"]?.text?.[0] || "").trim();
    if (text.length < 40 || text.startsWith("{")) throw error;
    return fromProse(text);
  }
}

// A shot from plain prose, for twice's fromProse.
export const proseShot = (text) => ({ action: text, camera: "", speaker: "", dialogue: "", sound: "", music: "" });

// Every pictured reference of the project, for a new shot: they start selected, the user unselects.
export function allRefIds(project) {
  return (project.cast || []).filter((p) => p.file || p.refmod).map((p) => p.id);
}

// The file picker, letting the user choose several pictures at once.
export function pickMany(input) {
  return new Promise((resolve) => {
    input.multiple = true;
    input.value = "";
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}

// A place one or many picture files can be dropped on; it lights up while files are dragged over it.
// Cast tiles dragged inside the editor are left to the editor's own handlers.
export function dropMany(element, take) {
  if (element.dataset.cfDrop) return;
  element.dataset.cfDrop = "1";
  const files = (event) => [...(event.dataTransfer?.items || [])].some((row) => row.kind === "file");
  let depth = 0;
  element.addEventListener("dragenter", (event) => {
    if (!files(event)) return;
    event.preventDefault();
    depth += 1;
    element.classList.add("drop-hot");
  });
  element.addEventListener("dragover", (event) => {
    if (!files(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  });
  element.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (!depth) element.classList.remove("drop-hot");
  });
  element.addEventListener("drop", (event) => {
    if (!files(event)) return;
    event.preventDefault();
    event.stopPropagation();
    depth = 0;
    element.classList.remove("drop-hot");
    take([...event.dataTransfer.files]);
  });
}

// The cast panel's tiles grouped under one heading per kind, in KINDS' order; empty kinds are left out.
export function group(list, cast, tiles) {
  const byId = new Map(tiles.map((tile) => [tile.dataset.person, tile]));
  const groups = [];
  const placed = new Set();
  const block = (title, members) => {
    // A group is as wide as its tiles, up to the panel's three columns, so small groups share a row.
    const box = document.createElement("div");
    box.className = "cf-ref-group";
    box.style.setProperty("--n", String(Math.min(3, members.length)));
    const head = document.createElement("h3");
    head.className = "cf-ref-head";
    head.textContent = title;
    box.append(head, ...members);
    groups.push(box);
  };
  for (const [kind, title] of KINDS) {
    const members = cast.filter((p) => p.file && kindOf(p) === kind && byId.has(p.id));
    if (!members.length) continue;
    block(title, members.map((p) => {
      placed.add(p.id);
      const tile = byId.get(p.id);
      if (sorting.has(p.id)) {
        tile.classList.add("cf-sorting");
        tile.title = "Sorting this picture";
      }
      if (tools) dress(tile, p);
      return tile;
    }));
  }
  // Voices and RefMods without a picture.
  const rest = cast.filter((p) => !placed.has(p.id) && byId.has(p.id)).map((p) => {
    const tile = byId.get(p.id);
    if (tools) dress(tile, p);
    return tile;
  });
  if (rest.length) block("Voices and RefMods", rest);
  list.replaceChildren(...groups);
}

// A clip's reference picks grouped by kind; small groups sit side by side.
// A shot's references (user 2026-11-26): one compact row of the project's references, in the order of the
// References panel on the left (people, places, props...), each a small square that is on (in the shot) or dimmed
// (left out). Kind headings stay on the left only, so the two places do not look like two libraries.
export function groupPicks(picks, cast) {
  const tiles = [...picks.children];
  const pictured = cast.filter((p) => p.file || p.refmod);
  const order = (p) => KINDS.findIndex(([kind]) => kind === kindOf(p));
  const rows = pictured.map((p, i) => [p, tiles[i]]).filter(([, tile]) => tile).sort((x, y) => order(x[0]) - order(y[0]));
  for (const [p, tile] of rows) tile.title = p.name + (tile.classList.contains("on") ? ": in this shot, click to leave it out" : ": left out, click to put it in");
  const row = document.createElement("div");
  row.className = "cf-pick-row cf-pick-flat";
  row.append(...rows.map(([, tile]) => tile));
  picks.replaceChildren(row);
}

// A grey plus tile after the references of "In this shot" (user 2026-12-05: "add a gray plus box next to it"): it picks
// pictures from disk and adds them like a drop on the row does: each becomes a reference, in this shot.
export function addTile(clip, ed) {
  const tile = document.createElement("button");
  tile.type = "button";
  tile.className = "pick cf-pick-add";
  tile.title = "Add pictures to this shot: people, places, props, a look or an outfit";
  const box = document.createElement("i");
  box.textContent = "+";
  const words = document.createElement("span");
  words.textContent = "Add";
  tile.append(box, words);
  tile.addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp";
    input.multiple = true;
    input.addEventListener("change", () => {
      if (!input.files?.length) return;
      ed.checkpoint();
      addPictures(input.files, ed, clip);
    });
    input.click();
  });
  return tile;
}

// Menus show only their titles; each one's description becomes its hover text (user 2026-11-25).
function tidyMenus(root = document) {
  for (const button of root.querySelectorAll(".menu button")) {
    const words = button.querySelector(":scope > b + span");
    if (words && !button.title) button.title = words.textContent.trim();
  }
}
if (typeof document !== "undefined") {
  const start = () => {
    tidyMenus();
    const watch = new MutationObserver(() => tidyMenus());   // menus whose items are drawn later
    for (const menu of document.querySelectorAll(".menu")) watch.observe(menu, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}

// A tile's own ways: x removes the reference (with undo), a picture dropped on it replaces its picture.
function dress(tile, person) {
  const x = document.createElement("span");
  x.className = "picture-remove cf-tile-x";
  x.setAttribute("role", "button");
  x.setAttribute("aria-label", "Remove " + person.name);
  x.title = "Remove " + person.name;
  x.textContent = "×";
  x.addEventListener("click", (event) => {
    event.stopPropagation();
    tools().remove(person);
  });
  tile.append(x);
  if (person.file) {
    const open = document.createElement("span");
    open.className = "picture-remove cf-tile-open";
    open.setAttribute("role", "button");
    open.setAttribute("aria-label", "Open " + person.name + " in full view");
    open.title = "Open in full view: zoom, upscale, annotate";
    open.textContent = "\u2922";
    open.addEventListener("click", (event) => {
      event.stopPropagation();
      view(person);
    });
    tile.append(open);
    tile.addEventListener("dblclick", () => view(person));
    if (!tile.title) tile.title = "Drop a picture here to replace the picture of " + person.name;
    dropMany(tile, (files) => replacePicture(person, files));
  }
}

// The main picture of a reference swapped for another; its name, kind, clips and other pictures stay.
export async function replacePicture(person, files) {
  const file = [...files].find(isPicture);
  if (!file) return tools().toast("Drop a picture: a PNG, JPEG or WebP file.", true);
  const t = tools();
  try {
    const asset = await t.upload(file);
    const live = (t.project().cast || []).find((p) => p.id === person.id);
    if (!live) return;
    t.checkpoint();
    Object.assign(live, asset);
    t.save();
    t.render();
    t.toast("Replaced the picture of " + live.name + ".", false, t.undoAction);
    return live;
  } catch (error) {
    t.toast(error.message, true);
    return null;
  }
}

// The reference's panel: its picture opens the viewer and takes a dropped picture, and Replace sits under the words.
export function dressPortrait(card, person) {
  const image = card.querySelector("img");
  const words = card.querySelector(".person-words");
  if (image) {
    image.classList.add("cf-portrait");
    image.title = "Open " + person.name + " (drop a picture here to replace it)";
    image.addEventListener("click", () => view(person));
    dropMany(image, (files) => replacePicture(person, files));
  }
  const column = document.createElement("div");
  column.className = "cf-portrait-text";
  words?.replaceWith(column);
  column.append(...(words ? [words] : []), replaceButton(person));
}

export function replaceButton(person) {
  const b = document.createElement("button");
  b.className = "quiet cf-replace";
  b.textContent = "Replace";
  b.title = "Choose or drop another picture; the name, kind and clips stay";
  b.addEventListener("click", async () => {
    const files = await pickMany(document.getElementById("castFile"));
    if (files.length) replacePicture(person, files.slice(0, 1));
  });
  dropMany(b, (files) => replacePicture(person, files));
  return b;
}

// What the viewer holds: a reference's picture, or a clip's first, middle or last frame (user 2026-11-26: a frame
// opens and edits like every reference, the same viewer, upscale and annotate). current() is the picture with its
// name, replace(files) saves another and returns it, button() is the Replace button.
const castHolder = (person) => ({
  current: () => (tools().project().cast || []).find((p) => p.id === person.id) || person,
  replace: (files) => replacePicture(person, files),
  button: () => replaceButton(person),
});
export function frameHolder(clip, side, label) {
  const live = () => tools().clipOf(clip.id) || clip;
  const replace = async (files) => {
    const file = [...files].find(isPicture);
    const t = tools();
    if (!file) return t.toast("Drop a picture: a PNG, JPEG or WebP file.", true);
    try {
      const asset = await t.upload(file);
      const now = t.clipOf(clip.id);
      if (!now) return null;
      t.checkpoint();
      now[side] = asset;
      t.save();
      t.render();
      t.toast("Replaced the " + label.toLowerCase() + " of " + now.name + ".", false, t.undoAction);
      return { ...asset, name: label + " of " + now.name };
    } catch (error) {
      t.toast(error.message, true);
      return null;
    }
  };
  const button = () => {
    const b = document.createElement("button");
    b.className = "quiet cf-replace";
    b.textContent = "Replace";
    b.title = "Choose or drop another picture";
    b.addEventListener("click", async () => {
      const files = await pickMany(document.getElementById("castFile"));
      if (files.length) replace(files.slice(0, 1));
    });
    dropMany(b, replace);
    return b;
  };
  return { current: () => ({ ...(live()[side] || {}), name: label + " of " + live().name }), replace, button };
}

// A picture viewer: the wheel zooms where the pointer is, dragging pans, a double click fits it again.
// Upscale and Annotate edit the picture here and save it back into the reference (cf-quickedit.js); a prompt edits
// it or draws a new one, and Crop cuts it (cf-viewertools.js).
// Modes: view -> annotate (draw boxes, say what changes) -> working -> view with the new picture; a failure
// says why and goes back to where it was, boxes kept.
export function view(person, holder = castHolder(person)) {
  const t = tools();
  let dialog = document.getElementById("cfViewer");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "cfViewer";
    dialog.className = "cf-viewer";
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
    document.body.append(dialog);
  }
  const live = () => holder.current();
  let mode = "view", busy = "", boxes = [];
  const stage = document.createElement("div");
  stage.className = "cf-viewer-stage";
  const image = document.createElement("img");
  image.alt = live().name;
  image.src = t.assetUrl(live());
  image.draggable = false;
  const layer = document.createElement("div");
  layer.className = "cf-annot-layer";
  stage.append(image, layer);
  let zoom = 1, x = 0, y = 0;
  const place = () => { image.style.transform = "translate(" + x + "px, " + y + "px) scale(" + zoom + ")"; };
  const fit = () => { zoom = 1; x = y = 0; place(); };
  stage.addEventListener("wheel", (event) => {
    if (mode !== "view") return;
    event.preventDefault();
    const box = stage.getBoundingClientRect();
    const px = event.clientX - box.left - box.width / 2 - x, py = event.clientY - box.top - box.height / 2 - y;
    const next = Math.min(8, Math.max(1, zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
    x -= px * (next / zoom - 1);
    y -= py * (next / zoom - 1);
    zoom = next;
    if (zoom === 1) x = y = 0;
    place();
  }, { passive: false });
  // The layer lies exactly over the picture as shown, so boxes are kept in the picture's own fractions.
  const cover = () => {
    const s = stage.getBoundingClientRect(), r = image.getBoundingClientRect();
    Object.assign(layer.style, { left: r.left - s.left + "px", top: r.top - s.top + "px", width: r.width + "px", height: r.height + "px" });
  };
  const fitToStage = () => {
    const s = stage.getBoundingClientRect(), w = image.naturalWidth, h = image.naturalHeight;
    if (!w || !h || !s.width || !s.height) return;
    const scale = Math.min(s.width / w, s.height / h);
    image.style.width = Math.round(w * scale) + "px";
    image.style.height = Math.round(h * scale) + "px";
    if (mode !== "view") cover();
  };
  image.addEventListener("load", fitToStage);
  const watch = new ResizeObserver(fitToStage);
  watch.observe(stage);
  dialog.addEventListener("close", () => watch.disconnect(), { once: true });
  let drag = null, drawing = null;
  stage.addEventListener("pointerdown", (event) => {
    if (busy) return;
    try { stage.setPointerCapture(event.pointerId); } catch (_) {}
    if (mode === "annotate" || mode === "crop") {
      if (mode === "annotate" && boxes.length >= 8) return t.toast("Up to 8 boxes at once.", true);
      const r = layer.getBoundingClientRect();
      const fx = (event.clientX - r.left) / r.width, fy = (event.clientY - r.top) / r.height;
      if (fx < 0 || fy < 0 || fx > 1 || fy > 1) return;
      drawing = { sx: fx, sy: fy, x: fx, y: fy, w: 0, h: 0 };
    } else if (mode === "view") drag = [event.clientX - x, event.clientY - y];
  });
  stage.addEventListener("pointermove", (event) => {
    if (drawing) {
      const r = layer.getBoundingClientRect();
      const fx = Math.min(1, Math.max(0, (event.clientX - r.left) / r.width)), fy = Math.min(1, Math.max(0, (event.clientY - r.top) / r.height));
      Object.assign(drawing, { x: Math.min(drawing.sx, fx), y: Math.min(drawing.sy, fy), w: Math.abs(fx - drawing.sx), h: Math.abs(fy - drawing.sy) });
      drawBoxes(drawing);
    } else if (drag && zoom > 1) { x = event.clientX - drag[0]; y = event.clientY - drag[1]; place(); }
  });
  stage.addEventListener("pointerup", () => {
    drag = null;
    if (!drawing) return;
    const done = drawing;
    drawing = null;
    if (done.w > 0.02 && done.h > 0.02) {
      if (mode === "crop") boxes = [];   // one frame to keep
      boxes.push({ x: done.x, y: done.y, w: done.w, h: done.h, instruction: "" });
      draw();
      layer.querySelectorAll(".cf-annot-note input")[boxes.length - 1]?.focus();
    } else drawBoxes();
  });
  stage.addEventListener("dblclick", () => { if (mode === "view") fit(); });
  function drawBoxes(extra = null) {
    const parts = [];
    [...boxes, ...(extra ? [extra] : [])].forEach((b, i) => {
      const el = document.createElement("div");
      el.className = "cf-annot-box";
      Object.assign(el.style, { left: b.x * 100 + "%", top: b.y * 100 + "%", width: b.w * 100 + "%", height: b.h * 100 + "%" });
      parts.push(el);
      if (i >= boxes.length || mode === "crop") return;
      el.dataset.n = String(i + 1);
      // The note sits under the box, or over it when the box reaches the picture's bottom.
      const note = document.createElement("div");
      note.className = "cf-annot-note";
      note.style.left = Math.min(b.x, 0.62) * 100 + "%";
      el.classList.toggle("note-above", b.y + b.h > 0.86);
      if (b.y + b.h > 0.86) note.style.bottom = (1 - b.y) * 100 + "%";
      else note.style.top = (b.y + b.h) * 100 + "%";
      note.addEventListener("pointerdown", (event) => event.stopPropagation());
      const input = document.createElement("input");
      input.placeholder = "What should change here";
      input.value = b.instruction;
      input.disabled = Boolean(busy);
      input.addEventListener("input", () => {
        b.instruction = input.value;
        const apply = [...dialog.querySelectorAll(".cf-viewer-bar button")].find((el) => el.textContent === "Apply");
        if (apply) apply.disabled = Boolean(busy) || !boxes.every((one) => one.instruction.trim());
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") [...dialog.querySelectorAll(".cf-viewer-bar button")].find((el) => el.textContent === "Apply" && !el.disabled)?.click();
      });
      const remove = document.createElement("button");
      remove.className = "quiet cf-annot-remove";
      remove.textContent = "\u00d7";
      remove.title = "Remove this box";
      remove.disabled = Boolean(busy);
      remove.addEventListener("click", () => { boxes.splice(i, 1); draw(); });
      note.append(input, remove);
      parts.push(note);
    });
    layer.replaceChildren(...parts);
  }
  const button = (text, click, primary = false, title = "") => {
    const b = document.createElement("button");
    b.className = primary ? "primary" : "quiet";
    b.textContent = text;
    if (title) b.title = title;
    b.disabled = Boolean(busy);
    b.addEventListener("click", click);
    return b;
  };
  // The progress of a long job in the bar's title.
  const say = (words) => {
    busy = words;
    const title = dialog.querySelector(".cf-viewer-bar b");
    if (title) title.textContent = words + "...";
  };
  async function work(what, job, looks = "") {
    busy = what;
    draw();
    try {
      const blob = await job();
      const done = await holder.replace([new File([blob], "edited.png", { type: "image/png" })]);
      // A reference drawn anew from words is described by them from now on.
      const member = looks && (t.project().cast || []).find((p) => p.id === live().id);
      if (done && member) { member.description = looks; t.save(); }
      if (done) {
        image.src = t.assetUrl(done);
        boxes = [];
        mode = "view";
        fit();
      }
    } catch (error) {
      t.toast(error.message || String(error), true);
    } finally {
      busy = "";
      draw();
    }
  }
  function draw() {
    stage.classList.toggle("annotating", mode !== "view");
    layer.hidden = mode === "view";
    if (mode !== "view") drawBoxes();
    const bar = document.createElement("div");
    bar.className = "cf-viewer-bar";
    const title = document.createElement("b");
    title.textContent = busy ? busy + "..." : live().name;
    const parts = [title];
    if (mode === "view") {
      parts.push(
        vt.promptRow(busy, (change) => work("Editing", () => vt.quickEdit(t, t.assetUrl(live()), image, change, say)),
          (looks) => work("Drawing", () => vt.redraw(t, live().kind, looks, image, say), looks)),
        button("Upscale", () => work("Upscaling", () => t.quick.upscale(t.assetUrl(live()))), false, "Enlarge the picture 2x with RealESRGAN and keep it here"),
        button("Annotate", () => { mode = "annotate"; fit(); draw(); }, false, "Draw boxes on the picture and say what should change in each"),
        button("Crop", () => { mode = "crop"; boxes = []; fit(); draw(); }, false, "Drag a frame over the part to keep"),
      );
      const replace = holder.button();
      replace.disabled = Boolean(busy);
      replace.addEventListener("click", () => dialog.close());
      parts.push(replace);
    } else if (mode === "crop") {
      const apply = button("Apply", () => work("Cropping", () => vt.cropBlob(image, boxes[0])), true, "Keep only the part inside the frame");
      apply.disabled = Boolean(busy) || !boxes.length;
      parts.push(apply, button("Cancel", () => { mode = "view"; boxes = []; draw(); }));
    } else {
      const apply = button("Apply", () => work("Editing", () => t.quick.annotate(t.assetUrl(live()), boxes,
        (i, n) => { busy = "Editing " + i + " of " + n; title.textContent = busy + "..."; })), true, "Edit every box and save the picture");
      apply.disabled = Boolean(busy) || !boxes.length || !boxes.every((b) => b.instruction.trim());
      parts.push(apply, button("Cancel", () => { mode = "view"; boxes = []; draw(); }));
    }
    bar.append(...parts);
    const list = document.createElement("div");
    list.className = "cf-annot-list";
    if (mode !== "view" && !boxes.length) {
      const hint = document.createElement("p");
      hint.className = "hint";
      hint.textContent = mode === "crop" ? "Drag a frame over the part to keep." : "Drag a box over what should change, then say what it should become.";
      list.append(hint);
    }
    const close = document.createElement("button");
    close.className = "quiet cf-viewer-close";
    close.textContent = "\u00d7";
    close.title = "Close";
    close.setAttribute("aria-label", "Close");
    close.addEventListener("click", () => dialog.close());
    dialog.replaceChildren(stage, list, bar, close);
    if (mode !== "view") requestAnimationFrame(cover);
  }
  draw();
  if (!dialog.open) dialog.showModal();
}

// Notes rendered as a change (IDEA-2616): a clip's open notes with a box, pin or drawing on its shown take are sent to
// the server, which renders the clip again holding that take and regenerating only the marked areas (cf_region.py).
// A note can be rendered when it marks a spot on the picture or covers a range of frames (I and O).
const renderable = (note) => note.status !== "resolved" && (note.shape || note.range);

// Render a clip again from its open notes: only what they mark changes, it arrives as a new take.
export async function renderNotes(clip, quality, t) {
  try {
    await t.flush();
    const result = await t.postJson("/project/" + t.state.folder + "/render_notes", { clip: clip.id, quality, client_id: t.clientId });
    t.state.jobs.set(result.job.id, { ...result.job, step: 0, max: 0, progress: 0 });
    t.adopt(result.project);
    t.updateQueue();
    t.renderAll();
    t.toast(clip.name + " renders again with " + result.notes.length + (result.notes.length === 1 ? " note" : " notes")
      + ": only the marked areas change. It arrives as a new take; hold B to compare.");
  } catch (error) {
    t.toast(error.message, true);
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

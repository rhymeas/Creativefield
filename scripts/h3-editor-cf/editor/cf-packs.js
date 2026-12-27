// CreativeField: reference packs in the Film Studio (user 2026-11-25, Pad).
//
// A pack is a named set of references kept once per install beside the cast catalog (cf_packs.py), for example
// "Pier at golden hour": Maya, Kip, the pier and the light. Saving stores each reference in the catalog with the
// editor's own catalog operations, then writes the pack's list of catalog entries. Using a pack brings each entry
// into the project (or brings a copy up to date when the catalog is newer) and, for a clip, makes the pack's
// references the clip's references. Everything is saved on the server, so it survives a reload.
//
// What is saved: the selected clip's references, or every reference of the project when no clip is selected.

import * as problem from "./cf-problem.js";

let tools = null;            // () => the editor's toolbox, from editor.js
let packs = null;            // the packs as the server lists them; null until the dialog first loads them
let busy = "";               // what is running, shown in the dialog; the dialog's buttons wait for it
let name = "";               // the name typed for a new pack

export const bind = (get) => { tools = get; watch(); };

// The project's RefPack follows its references (user 2026-11-26): a reference added, removed, replaced, renamed or
// sorted into another kind changes what is packed, so the pack is saved again once the references have been still
// for a moment. Opening a project only notes what it has; nothing is packed until something changes.
let seen = { folder: null, mark: null };
function mark(cast) {
  return JSON.stringify(cast.filter(pictured).map((p) => [p.id, p.file || p.refmod?.file || "", p.name, p.kind || ""]));
}
function watch() {
  if (watch.on) return;
  watch.on = true;
  setInterval(() => {
    const t = tools?.();
    if (!t?.state?.project || busy) return;
    const now = mark(t.state.project.cast || []);
    if (seen.folder !== t.state.folder) { seen = { folder: t.state.folder, mark: now }; return; }
    if (now === seen.mark) return;
    seen.mark = now;
    autoPack();
  }, 2000);
}

const pictured = (p) => Boolean(p.file || p.refmod);

// The references a save takes, and where they come from.
function scope() {
  const t = tools();
  const cast = t.state.project.cast || [];
  const clip = t.state.clip ? t.clipOf(t.state.clip) : null;
  if (clip) return { clip, members: cast.filter((p) => pictured(p) && (clip.cast || []).includes(p.id)) };
  return { clip: null, members: cast.filter(pictured) };
}

async function load() {
  packs = (await tools().api("/ref-packs")).packs || [];
  return packs;
}

function redraw() {
  if ($("panelDialog")?.open) tools().drawPanelDialog();
}
const $ = (id) => document.getElementById(id);

let confirming = "", loadFailed = false;
async function run(what, work, failure = "The reference pack was not saved") {
  if (busy) return;
  busy = what;
  redraw();
  try {
    await work();
  } catch (error) {
    problem.failed(failure, error, { retry: () => run(what, work, failure) });
  } finally {
    busy = "";
    redraw();
  }
}

// Every reference of the scope in the catalog; returns their catalog ids in order, or null when that failed.
// said: the one line shown when it is done.
async function storeInCatalog(members, said = () => members.length + (members.length === 1 ? " reference" : " references") + " kept in the catalog.") {
  const t = tools();
  const results = await t.catalogOps(members.map((p) => ({ op: "save_cast_to_catalog", cast: p.id })), said);
  return results ? results.map((r) => r.catalog) : null;
}

async function savePack(body, done) {
  const { members } = scope();
  if (!members.length && body.mode !== "rename") throw new Error("Add references first: there is nothing to save.");
  const ids = body.mode === "rename" ? null : await storeInCatalog(members);
  if (body.mode !== "rename" && !ids) return;
  const reply = await tools().postJson("/ref-packs/save", { ...body, members: ids });
  packs = reply.packs || packs;
  tools().toast(done);
}

// The project's references are packed on their own (user 2026-11-26): after references are added, every pictured
// reference of the project is saved as a RefPack named after the project, overwriting that pack when it exists.
// Quiet: one plain line when it is done, never the pack's internal name (2026-12-11: "References packed as the RefPack
// Project cd5df0" followed "4 references kept in the catalog" after every drop). Debounced, so a drop of several
// pictures packs once.
let packTimer = 0;
export const AUTO_SAVED = "Saved to your reference library.";
export function autoPack() {
  clearTimeout(packTimer);
  packTimer = setTimeout(async () => {
    const t = tools();
    if (!t) return;
    const members = (t.state.project.cast || []).filter(pictured);
    if (!members.length) return;
    try {
      const name = String(t.state.project.name || t.state.folder || "Project").replace(/^cf-[0-9a-f-]{8,}$/, "Project " + String(t.state.folder).slice(3, 9));
      const existing = (await load()).find((p) => p.name === name);
      const ids = await storeInCatalog(members, () => AUTO_SAVED);
      if (!ids) return;
      const reply = await t.postJson("/ref-packs/save", existing ? { id: existing.id, name, members: ids, mode: "overwrite" } : { name, members: ids, mode: "new" });
      packs = reply.packs || packs;
    } catch (error) {
      problem.failed("The references were not saved to your library", error, { retry: autoPack });
    }
  }, 2500);
}

// Bring a pack into the project; for a clip its references become exactly the pack's.
async function usePack(pack, clipId) {
  const t = tools();
  const cast = () => t.state.project.cast || [];
  const ops = [];
  for (const m of pack.members) {
    const here = cast().find((p) => p.catalog?.id === m.catalog);
    if (!here) ops.push({ op: "add_cast_from_catalog", catalog: m.catalog });
    else if (t.catalogState(here) === "newer") ops.push({ op: "update_cast_from_catalog", cast: here.id });
  }
  const folder = t.state.folder;
  if (ops.length && !(await t.catalogOps(ops, () => pack.name + ": " + ops.length + (ops.length === 1 ? " reference" : " references") + " brought in."))) return;
  const ids = pack.members.map((m) => cast().find((p) => p.catalog?.id === m.catalog)?.id).filter(Boolean);
  if (!clipId) {
    if (!ops.length) t.toast("Every reference of " + pack.name + " is already in this project.");
    return;
  }
  if (folder !== t.state.folder) return;   // the references arrived there; this project's shots are not touched
  const clip = t.clipOf(clipId);   // after the operations the project was read again: take the live clip
  if (!clip) return;
  t.checkpoint();
  clip.cast = ids;
  t.save();
  t.renderAll();
  t.toast(clip.name + " now uses " + pack.name + ": " + ids.length + (ids.length === 1 ? " reference." : " references.")
    + (pack.missing ? " " + pack.missing + " left the catalog and stay out." : ""), false, t.undoAction);
}

// The packs in the panel (user 2026-12-06: "show packs in the panel"). Under In this shot, a row of the saved packs:
// one click makes a pack's references exactly this shot's references (Ctrl+Z / Undo brings the old ones back). The
// project's own pack (its references, packed on their own) is left out: it is already what In this shot shows. Shown
// only when there are other packs; saving, overwriting and deleting stay in Add > RefPacks.
const ownPack = (t) => String(t.state.project.name || t.state.folder || "Project").replace(/^cf-[0-9a-f-]{8,}$/, "Project " + String(t.state.folder).slice(3, 9));
let loading = null;

export function panelRow(clip) {
  const t = tools?.();
  if (!t || !clip) return null;
  if (packs === null && !loadFailed) {
    loading ||= load().then(() => t.renderAll()).catch(() => {}).finally(() => { loading = null; });
    return null;
  }
  const own = ownPack(t);
  const shown = packs.filter((p) => p.name !== own && p.members.length);
  if (!shown.length) return null;
  const row = document.createElement("div");
  row.className = "cf-pack-row";
  const label = document.createElement("span");
  label.className = "cf-pack-row-label";
  label.textContent = "Packs";
  row.append(label);
  const ids = [...(clip.cast || [])].sort().join(",");
  for (const pack of shown) {
    const here = pack.members.map((m) => (t.state.project.cast || []).find((p) => p.catalog?.id === m.catalog)?.id).filter(Boolean).sort().join(",");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "quiet small cf-pack-chip" + (here && here === ids ? " on" : "");
    b.textContent = pack.name;
    b.title = "Use " + pack.name + " in " + clip.name + ": " + pack.members.map((m) => m.name).join(", ");
    b.disabled = Boolean(busy);
    b.addEventListener("click", () => run("Using " + pack.name, () => usePack(pack, clip.id)));
    row.append(b);
  }
  return row;
}

function button(text, click, primary = false, title = "") {
  const b = document.createElement("button");
  b.className = (primary ? "primary" : "quiet") + " small";
  b.textContent = text;
  if (title) b.title = title;
  b.disabled = Boolean(busy);
  b.addEventListener("click", click);
  return b;
}

function strip(pack) {
  const box = document.createElement("div");
  box.className = "cf-pack-strip";
  for (const m of pack.members) {
    const figure = document.createElement("figure");
    const img = document.createElement("img");
    img.alt = m.name;
    if (m.file) img.src = tools().assetUrl(m);
    const caption = document.createElement("figcaption");
    caption.textContent = m.name;
    figure.title = m.name + " (" + m.kind + ")";
    figure.append(img, caption);
    box.append(figure);
  }
  return box;
}

function card(pack, scoped) {
  const t = tools();
  const row = document.createElement("div");
  row.className = "cf-pack-card";
  const text = document.createElement("div");
  text.className = "cf-pack-text";
  const title = document.createElement("input");
  title.className = "name-input cf-pack-name";
  title.value = pack.name;
  title.setAttribute("aria-label", "Name of the pack");
  title.addEventListener("change", () => {
    const next = title.value.trim();
    if (!next || next === pack.name) { title.value = pack.name; return; }
    run("Renaming", () => savePack({ id: pack.id, mode: "rename", name: next }, "Renamed to " + next + "."));
  });
  const facts = document.createElement("span");
  facts.className = "catalog-facts";
  const kinds = [...new Set(pack.members.map((m) => m.kind))].length;
  facts.textContent = pack.members.length + (pack.members.length === 1 ? " reference" : " references")
    + (kinds > 1 ? " of " + kinds + " kinds" : "") + (pack.version > 1 ? ". Version " + pack.version : "")
    + (pack.missing ? ". " + pack.missing + " left the catalog" : "");
  text.append(title, facts, strip(pack));
  const ways = document.createElement("div");
  ways.className = "cf-pack-tools";
  const what = scoped.clip ? "the references of " + scoped.clip.name : "every reference of this project";
  if (scoped.clip) {
    ways.append(button("Use in " + scoped.clip.name, () => run("Using " + pack.name, () => usePack(pack, scoped.clip.id)), true,
      "Bring the pack in and make its references exactly the references of " + scoped.clip.name));
  }
  ways.append(
    button("Add to project", () => run("Bringing in " + pack.name, () => usePack(pack, null), pack.name + " was not added"), !scoped.clip,
      "Bring every reference of the pack into this project, or bring copies up to date"),
    button("Overwrite", () => run("Overwriting", () => savePack({ id: pack.id, mode: "overwrite" }, pack.name + " now holds " + what + ".")), false,
      "Replace the pack's references with " + what),
    button("Add these", () => run("Adding", () => savePack({ id: pack.id, mode: "extend" }, "Added " + what + " to " + pack.name + ".")), false,
      "Add " + what + " to the pack, keeping what it holds"),
  );
  // Asked on the card itself. Delete turns into Cancel in the same place, and the question covers the pictures above, so
  // nothing moves and a double click only opens and closes it.
  const asking = confirming === pack.id;
  const last = button(asking ? "Cancel" : "Delete", () => { confirming = asking ? "" : pack.id; redraw(); });
  last.classList.add("cf-pack-last");
  ways.append(last);
  if (asking) {
    const sure = document.createElement("div");
    sure.className = "cf-pack-sure";
    sure.setAttribute("role", "alert");
    const said = document.createElement("p");
    said.textContent = "Delete the pack " + pack.name + "? Only the pack is lost. Its references stay in the catalog and in every project.";
    const remove = button("Delete for good", (event) => {
      if (event?.detail > 1) return;   // the second click of a double click never deletes
      confirming = "";
      run("Deleting", async () => {
        packs = (await t.postJson("/ref-packs/remove", { id: pack.id })).packs || [];
        t.toast("Deleted the pack " + pack.name + ".");
      }, pack.name + " was not deleted");
    });
    sure.append(said, remove);
    text.append(sure);
  }
  row.append(text, ways);
  return row;
}

function draw() {
  const scoped = scope();
  const parts = [];
  const intro = document.createElement("p");
  intro.className = "hint";
  intro.textContent = (scoped.clip
    ? "Saving takes the " + scoped.members.length + " references of " + scoped.clip.name + "."
    : "Saving takes all " + scoped.members.length + " references of this project. Select a clip to save or replace only its references.")
    + " Packs are kept for every project on this ComfyUI.";
  const make = document.createElement("div");
  make.className = "cf-pack-new field";
  const input = document.createElement("input");
  input.placeholder = "Name of the new pack";
  input.value = name;
  input.addEventListener("input", () => { name = input.value; });
  const go = button("Save as new pack", () => {
    const n = input.value.trim();
    if (!n) return problem.needs("The pack has no name", "Give the pack a name.", { at: make });
    run("Saving " + n, async () => { await savePack({ mode: "new", name: n }, "Saved the pack " + n + "."); name = ""; });
  }, true);
  go.disabled = Boolean(busy) || !scoped.members.length;
  make.append(input, go);
  parts.push(intro, make);
  if (busy) {
    const doing = document.createElement("p");
    doing.className = "hint";
    doing.textContent = busy + "...";
    parts.push(doing);
  }
  if (packs === null && !loadFailed) {
    const wait = document.createElement("p");
    wait.className = "hint";
    wait.textContent = "Loading the packs...";
    parts.push(wait);
  } else if (packs && !packs.length) {
    const none = document.createElement("p");
    none.className = "hint";
    none.textContent = "No packs yet. Name one above to keep these references together for any project.";
    parts.push(none);
  } else if (packs) {
    const grid = document.createElement("div");
    grid.className = "catalog-grid";
    grid.append(...packs.map((p) => card(p, scoped)));
    parts.push(grid);
  }
  return parts;
}

export function open() {
  tools().openPanelDialog("RefPacks", draw);
  loadFailed = false;
  confirming = "";
  load().then(redraw).catch((error) => {
    loadFailed = true;
    redraw();
    problem.failed("The packs did not load", error, { retry: open });
  });
}

// An answer that arrives after another project opened, on functions of the patched editor.js with a server that holds
// every answer until the test lets it go. Both projects have the same revision and, like a copy, the same clip ids.
// node test_cf_switch_editor.mjs <patched editor.js> <folder with cf-problem.js, cf-words.js, cf-owner.js>
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [editorFile, modules] = process.argv.slice(2);
const source = readFileSync(editorFile, "utf8");
const module_ = (name) => import(pathToFileURL(modules + "/" + name));
const cfProblem = await module_("cf-problem.js"), cfOwner = await module_("cf-owner.js");
const block = (start, end = "\n}\n") => {
  const at = source.indexOf(start);
  assert.ok(at >= 0, start);
  return source.slice(at, source.indexOf(end, at) + end.length);
};
const settle = () => new Promise((done) => setTimeout(done));
const project = (name) => ({ name, revision: 7, pending: [], cast: [], sounds: [], timeline: [{ id: "i1", clip: "c1", start: 0, in: 0, out: 24 }],
  clips: [{ id: "c1", name: "Clip 1", action: "walk in " + name, takes: [{ id: "t1", quality: "draft" }] }] });

function editor() {
  cfProblem.reset();
  const state = { folder: "a", edits: 0, savedEdits: 0, saving: null, jobs: new Map(), project: project("A"), tab: "" };
  const asked = [], toasts = [], handlers = {}, selected = [];
  const fetch = (url, options) => new Promise((answer) => asked.push({ url: url.replace("/h3take/api", ""), options,
    ok: (body) => answer({ ok: true, json: async () => body }),
    refuse: (error) => answer({ ok: false, text: async () => JSON.stringify({ error }) }) }));
  const nothing = () => {};
  const world = { state, asked, toasts, handlers, selected, cfProblem, cfOwner, fetch, h3base: "", clientId: "me", FPS: 24,
    cfTimeline: { nest: { incoming: (next) => next }, jobs: { gone: () => false } }, itemLength: nothing, cfGpu: { afterRender: nothing },
    cfFrame: { viewPictures: async () => null }, cfTools: () => ({}), undo: [], redo: [],
    flush: async () => {}, unsaved: () => false, syncJobs: nothing, renderAll: nothing, ensureStrips: nothing, updateQueue: nothing,
    checkpoint: nothing, save: () => { state.edits++; }, uid: (p) => p + "1", selectedBin: () => null, refreshProjects: async () => [],
    toast: (message, bad) => bad ? cfProblem.fromToast(message) : toasts.push(message),
    selectClip: (id) => selected.push(id), clipOf: (id) => state.project.clips.find((c) => c.id === id),
    jobFor: (id) => [...state.jobs.values()].find((job) => job.clip === id) || null, binOf: () => null, effectOf: () => null,
    $: (id) => ({ addEventListener: (_, run) => { handlers[id] = run; } }),
  };
  /** The person opens B, which has the same revision as A. */
  world.open = () => { state.folder = "b"; state.project = world.b = project("B"); state.jobs = new Map(); cfProblem.reset(); };
  return world;
}
const run = (world, code, names) => new Function("w", "with (w) {" + code + "; return {" + names + "}; }")(world);
const base = () => block("async function api(") + block("const postJson = ", ";\n") + block("function adopt(");
const untouched = (world) => {
  assert.deepEqual(world.state.project, project("B"));
  assert.equal(world.state.project, world.b);
  assert.equal(world.state.jobs.size, 0);
  assert.deepEqual(world.selected, []);
  assert.deepEqual(cfProblem.shown.filter((card) => card.action), [], "no button that would act on B");
};
const said = () => cfProblem.shown.map((card) => card.text).join(" | ");

/** Starts `act` in A, opens B while the server works, then lets the answer go. */
async function late(code, names, act, answer) {
  const world = editor(), fns = run(world, base() + code, names + (names ? ", " : "") + "adopt, api, postJson");
  const done = act(world, fns);
  await settle();
  assert.equal(world.asked.length, 1);
  world.open();
  answer(world.asked[0]);
  await done;
  await settle();
  return world;
}

// The one place: any caller that adopts another project's answer changes nothing; the open project's own is taken.
{
  const world = await late("", "", async (w, { adopt, api }) => adopt(await api("/project/" + w.state.folder)), (q) => q.ok(project("A, later")));
  untouched(world);
  const { adopt, api } = run(world, base(), "adopt, api");
  const done = api("/project/b");
  world.asked.at(-1).ok({ ...project("B, later"), revision: 8 });
  adopt(await done);
  assert.equal(world.state.project.name, "B, later");
}
// Render, answered and refused late: nothing in B's queue, one sentence, no Try again.
{
  const code = block("async function renderClip(");
  for (const answer of [(q) => q.ok({ job: { id: "j1", clip: "c1" }, project: project("A") }), (q) => q.refuse("No room.")]) {
    const world = editor(), { renderClip } = run(world, base() + code, "renderClip");
    world.refreshProject = async () => {};
    const done = renderClip(world.clipOf("c1"), "final");
    await settle();
    assert.equal(world.asked[0].url, "/project/a/render");
    world.open();
    answer(world.asked[0]);
    await done;
    untouched(world);
    assert.equal(cfProblem.shotHas("c1"), false, "B's shot of the same id is not called failed");
  }
  // Switched before it was sent (its pictures were being drawn): nothing is sent at all.
  const world = editor();
  world.cfFrame = { viewPictures: async () => { world.open(); return null; } };
  await run(world, base() + code, "renderClip").renderClip(world.clipOf("c1"), "final");
  assert.equal(world.asked.length, 0);
  assert.match(said(), /Clip 1 did not render, because you opened another project/);
}
// Cancel, both ways.
{
  const job = { id: "j1", clip: "c1" };
  let world = await late(block("async function cancelJob("), "cancelJob", (w, f) => f.cancelJob(job), (q) => q.ok({ project: project("A") }));
  assert.equal(world.asked[0].url, "/project/a/cancel");
  untouched(world);
  world = await late(block("async function cancelJob("), "cancelJob", (w, f) => f.cancelJob(job), (q) => q.refuse("Busy."));
  untouched(world);
  assert.match(said(), /The render was not stopped/);
}
// Rename, both ways.
{
  const rename = block('$("projectRename").addEventListener', "\n});\n");
  const act = (w) => { w.ask = async () => "New name"; w.projectTitle = () => "A"; run(w, base() + rename, "adopt"); return w.handlers.projectRename(); };
  for (const [answer, words] of [[(q) => q.ok({ project: project("New name") }), /^$/], [(q) => q.refuse("Taken."), /"A" was not renamed/]]) {
    const world = editor(), done = act(world);
    await settle();
    assert.equal(world.asked[0].url, "/project/a/rename");
    world.open();
    answer(world.asked[0]);
    await done;
    untouched(world);
    assert.deepEqual(world.toasts, []);
    assert.match(said(), words);
  }
}
// Import: it arrived in A, so nothing is selected or announced in B; a refusal is said once.
{
  const code = block("async function importFootage(");
  for (const [answer, words] of [[(q) => q.ok({ project: project("A"), clip: "c2", item: "i2" }), /^$/], [(q) => q.refuse("Bad file."), /"a.mp4" was not imported/]]) {
    const world = editor();
    world.pickFile = async () => ({ name: "a.mp4" });
    world.FormData = class { append() {} };
    const done = run(world, base() + code, "importFootage").importFootage();
    await settle();
    assert.equal(world.asked[0].url, "/project/a/import");
    world.open();
    answer(world.asked[0]);
    await done;
    untouched(world);
    assert.deepEqual(world.toasts.filter((t) => /timeline/.test(t)), []);
    assert.match(said(), words);
  }
}
// Add voice: A's narrator never lands in B, and the person hears that it did not arrive.
{
  const code = block("async function uploadPicture(") + block("async function addVoiceMember(");
  const world = editor();
  world.pickFile = async () => ({ name: "me.wav" });
  world.FormData = class { append() {} };
  const done = run(world, base() + code, "addVoiceMember").addVoiceMember();
  await settle();
  assert.equal(world.asked[0].url, "/project/a/asset");
  world.open();
  world.asked[0].ok({ file: "me.wav" });
  await done;
  untouched(world);
  assert.equal(world.state.edits, 0);
  assert.equal(said(), 'The file "me.wav" was not added, because you opened another project.');
}
// A picture drawn while the person switched is uploaded to the project it was drawn for, and said as not added.
{
  const world = editor(), { uploadPicture } = run(world, base() + block("async function uploadPicture("), "uploadPicture");
  world.FormData = class { append() {} };
  world.open();
  const done = uploadPicture({ name: "c1_first.png" }, "a", "The start picture of Clip 1");
  assert.equal(world.asked[0].url, "/project/a/asset");
  world.asked[0].ok({ file: "p.png" });
  await assert.rejects(done, /^Error: The start picture of Clip 1 was not added, because you opened another project\.$/);
}
// A frame and a voice grabbed late never land in B.
for (const [code, name, act, words] of [
  ["async function grabFrame(", "grabFrame", (w, f) => f.grabFrame(w.state.project.clips[0], "first"), /The frame was not added/],
  ["async function grabVoice(", "grabVoice", (w, f) => f.grabVoice(w.state.project.cast[0]), /The voice was not added/],
]) {
  const world = editor();
  let set = 0;
  Object.assign(world, { viewing: () => null, itemAt: () => world.state.project.timeline[0], speedOf: () => 1,
    activeTake: (c) => ({ ...c.takes[0], frames: 24 }), setClipFrame: () => set++, setVoice: () => set++ });
  world.state.playhead = 0;
  world.state.project.cast = [{ id: "p1", name: "Person 1" }];
  const done = act(world, run(world, base() + block(code), name));
  await settle();
  assert.match(world.asked[0].url, /^\/project\/a\/grab/);
  world.open();
  world.asked[0].ok({ file: "g.png" });
  await done;
  assert.equal(set, 0, name);
  untouched(world);
  assert.match(said(), words);
}
// An element that only remembers what was put on it and what listens.
const element = () => ({ children: [], handlers: {}, dataset: {}, style: { setProperty() {} }, value: "",
  setAttribute() {}, append(...all) { this.children.push(...all); }, prepend(...all) { this.children.unshift(...all); },
  replaceChildren(...all) { this.children = all; }, addEventListener(type, run) { this.handlers[type] = run; },
  querySelector: () => null, showModal() { this.open = true; }, close() {}, hidePopover() {}, insertBefore() {}, remove() {}, click() {} });
const walk = (node) => [node, ...(node.children || []).filter((child) => typeof child === "object").flatMap(walk)];

// A VFX take started over A's footage draws over A's footage to the last frame, although B opens while it works.
{
  const world = editor(), drawn = [];
  const video = { dataset: {}, videoWidth: 4, videoHeight: 4, listeners: {},
    addEventListener(type, run) { this.listeners[type] = run; },
    set src(url) { setTimeout(() => this.listeners.loadeddata()); },
    set currentTime(value) { setTimeout(() => this.listeners.seeked()); }, get currentTime() { return -1; } };
  const canvas = () => ({ getContext: () => ({ canvas: { toBlob: (done) => done({ size: 1 }) }, drawImage: (from) => { if (from === video) drawn.push(video.dataset.url); } }) });
  let loaded;
  Object.assign(world, {
    fx: { rendering: null }, document: { title: "t", createElement: (tag) => (tag === "video" ? video : canvas()) },
    cfTimeline: { v2: { at: () => null, v1Hidden: () => false } }, leading: () => world.state.project.timeline[0], itemEnd: (i) => i.start + 24,
    sourceOf: () => "footage of " + world.state.project.name, sourceSeconds: (_, frame) => frame / 24, renderSize: () => [4, 4],
    effectOf: () => ({ id: "fx1", name: "Vignette", start: 0, frames: 3, source: "" }), effectInputs: async () => ({}), showEffectProgress() {},
    createImageBitmap: async () => ({ close() {} }), Blob: class {},
    VfxRuntime: class { load() { return new Promise((done) => { loaded = done; }); } frame = async () => ({ close() {} }); dispose() {} },
  });
  const sent = [];
  world.fetch = async (url) => { sent.push(url); return { ok: true }; };
  world.postJson = async () => ({ project: project("A") });
  const code = base().replace(block("const postJson = ", ";\n"), "")
    + source.slice(source.indexOf("const fxSource = document"), source.indexOf("// An agent asks for a VFX render"));
  const done = run(world, code, "renderEffectTake").renderEffectTake("fx1");
  await settle();
  assert.equal(sent.length, 1, "the server hears of the render before anything is drawn");
  assert.match(sent[0], /^\/h3take\/api\/project\/a\/effect\/fx1\/frames\?job=/);
  world.open();
  loaded();
  await done;
  assert.deepEqual(drawn, Array(3).fill("footage of A"), "every frame is drawn over the project the take belongs to");
}
// A picture or sound that arrives after its project was read again (renamed, saved elsewhere, opened anew) is not lost.
{
  const live = (source.match(/^const cfLive = .*$/m)?.[0] || "") + "\n";
  const code = base() + block("async function uploadPicture(") + live + block("function setVoice(") + block("function setClipFrame(")
    + block("async function uploadFrame(") + block("function trackSection(") + block("function morePictures(");
  const make = () => {
    const world = editor();
    Object.assign(world, { FormData: class { append() {} }, pickFile: async () => ({ name: "x" }), renderInspector() {}, thumbUrl: () => "", CAST_PICTURES: 5,
      document: { createElement: element }, assetUrl: () => "", field: element });
    world.state.project.cast = [{ id: "p1", name: "Person 1", file: "p.png" }];
    return world;
  };
  const press = (tree, words) => walk(tree).find((node) => node.textContent === words).handlers.click();
  for (const [name, act, read] of [
    ["frame", (w, f) => f.uploadFrame(w.clipOf("c1"), "first"), (p) => p.clips[0].first?.file],
    ["voice", async (w, f) => { const person = w.state.project.cast[0]; f.setVoice(person, await f.uploadPicture({ name: "x" })); }, (p) => p.cast[0].voice?.file],
    ["sound of a shot", (w, f) => press(f.trackSection(w.clipOf("c1"))[0], "Use a sound file"), (p) => p.clips[0].track?.file],
    ["further picture", (w, f) => press(f.morePictures(w.state.project.cast[0]), "Add more pictures"), (p) => p.cast[0].pictures?.[0].file],
  ]) {
    const world = make(), done = act(world, run(world, code, "uploadPicture, setVoice, uploadFrame, trackSection, morePictures"));
    await settle();
    world.state.project = structuredClone(world.state.project);   // the same project, read again
    world.asked[0].ok({ file: "n.png" });
    await done;
    await settle();
    assert.equal(read(world.state.project), "n.png", name);
  }
}
// A shot's picture drawn for A that arrives while B is open goes on A's shot, at the revision read just before.
{
  const world = editor(), { uploadPicture } = run(world, base() + block("async function uploadPicture("), "uploadPicture");
  world.FormData = class { append() {} };
  world.open();
  const upload = uploadPicture({ name: "c1_first.png" }, "a", "The start picture of Clip 1");
  world.asked[0].ok({ file: "p.png", subfolder: "h3/a/assets" });
  const left = await upload.catch((error) => error);
  assert.deepEqual([left.folder, left.asset.file], ["a", "p.png"]);
  const posted = [];
  const server = (first, refusals = 0) => ({ api: async () => ({ revision: 9, clips: [{ id: "c1", first }] }),
    postJson: async (path, body) => { if (refusals-- > 0) throw new Error("409"); posted.push([path, body]); } });
  const kept = await cfOwner.keepFrame(server(undefined, 1), left, "c1", "first", "", "The start picture of Clip 1");
  assert.deepEqual(posted, [["/project/a/ops", { revision: 9, ops: [{ op: "update_clip", clip: "c1", fields: { first: { file: "p.png", subfolder: "h3/a/assets" } } }] }]]);
  assert.equal(kept.message, "The start picture of Clip 1 is now on that shot in the other project.");
  // A picture chosen meanwhile stays, and the sentence says where the drawn one is.
  const not = await cfOwner.keepFrame(server({ file: "mine.png" }), left, "c1", "first", "", "The start picture of Clip 1");
  assert.equal(posted.length, 1);
  assert.match(not.message, /is not on its shot.*h3\/a\/assets\/p\.png/);
  assert.equal(kept.behind && not.behind, true);
  // The change arrived and only its answer was lost: the picture is on the shot, and the card says so.
  let onShot, lost = 0;
  const dropping = { api: async () => ({ revision: 9, clips: [{ id: "c1", first: onShot }] }),
    postJson: async (path, body) => { onShot = body.ops[0].fields.first; lost++; throw new Error("Failed to fetch"); } };
  assert.equal((await cfOwner.keepFrame(dropping, left, "c1", "first", "", "The start picture of Clip 1")).message, "The start picture of Clip 1 is now on that shot in the other project.");
  assert.equal(lost, 1);
  assert.match(readFileSync(editorFile.replace(/editor\.js$/, "cf-frame.js"), "utf8"), /throw await keepFrame\(t, error, clip\.id, side, was, name\)/, "the drawing uses it");
}
// Finish pressed in A grades A, although B opens before A's project has been read.
{
  const asked = [], cards = [], menu = element(), location = { search: "?project=a", pathname: "/" };
  const document = { readyState: "complete", body: element(), createElement: element, querySelector: () => null, getElementById: (id) => (id === "projectMenu" ? menu : null) };
  const fetch = (url) => new Promise((answer) => asked.push({ url, ok: (body) => answer({ ok: true, json: async () => body }) }));
  const window = { cfProblem: { clear() {}, needs: (title, text) => cards.push(text), failed: (title, error) => cards.push(title + ": " + error.message) } };
  new Function("document", "location", "localStorage", "window", "fetch", readFileSync(new URL("../h3-editor-grade.js", import.meta.url), "utf8"))(
    document, location, { getItem: () => "" }, window, fetch);
  menu.children[0].handlers.click();   // Finish
  await settle();
  location.search = "?project=b";
  asked[0].ok(project("A"));
  await settle();
  asked[1].ok({ matched: 1 });
  await settle();
  await settle();
  assert.deepEqual(asked.map((one) => one.url), ["/h3take/api/project/a", "/h3take/api/project/a/finish"]);
  assert.deepEqual(cards, ["The other project was finished. Open it to see the grade."]);
}
// A start that failed leaves nothing for the viewer to point at.
assert.equal(run({ state: { project: null } }, block("function noteTarget("), "noteTarget").noteTarget(), null);
// B fails to load late, C is open: B's card does not stand over C.
{
  const world = editor();
  Object.assign(world, { drawProjectPicker() {}, setSource() {}, loadFolded() {}, fitTimeline() {}, history: {}, location: { href: "http://x/" }, saveTimer: 0 });
  const { openProject } = run(world, base() + block("async function openProject("), "openProject");
  const b = openProject("b"), c = openProject("c");
  await settle();
  world.asked.find((q) => q.url === "/project/c").ok(project("C"));
  assert.notEqual(await c, false);
  world.asked.find((q) => q.url === "/project/b").refuse("Gone.");
  assert.equal(await b, false);
  assert.equal(world.state.folder, "c");
  assert.equal(cfProblem.shown.length, 0);
}
// The start failed: the card has Try again, and it starts the editor again.
{
  cfProblem.reset();
  let starts = 0;
  const world = { cfProblem, state: {}, start: async () => { if (++starts === 1) throw new Error("Failed to fetch"); } };
  run(world, source.slice(source.indexOf("cfProblem.names(")), "cfStart");
  await settle();
  const [card] = cfProblem.shown;
  assert.equal(card.title, "The Film Studio did not open");
  assert.equal(card.action?.label, "Try again");
  card.close();
  card.action.run();
  await settle();
  assert.equal(starts, 2);
  assert.equal(cfProblem.shown.length, 0);
}
console.log("ok");

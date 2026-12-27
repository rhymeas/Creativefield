// Runs functions of the patched editor.js with stand-ins for the editor around them.
// node test_cf_problem_editor.mjs <patched editor.js> <cf-problem.js>
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [editorFile, problemFile] = process.argv.slice(2);
const source = readFileSync(editorFile, "utf8");
const cfProblem = await import(pathToFileURL(problemFile));
const block = (start, end = "\n}\n") => {
  const at = source.indexOf(start);
  assert.ok(at >= 0, start);
  return source.slice(at, source.indexOf(end, at) + end.length);
};

/** An editor with one shot and a server that may hold more than the editor has seen. */
function editor(extra = {}) {
  const clip = () => ({ id: "c1", name: "Clip 1", action: "walk", takes: [{ id: "t1", quality: "draft" }] });
  const world = { renders: [], server: { clips: [clip()], pending: [] }, saves: true, opened: [] };
  const state = { folder: "a", edits: 0, savedEdits: 0, jobs: new Map(), project: { clips: [clip()], pending: [] } };
  const adopt = (project) => {
    cfProblem.adopted(state.project, project);
    state.project = structuredClone(project);
    state.jobs = new Map(project.pending.map((job) => [job.id, job]));
  };
  Object.assign(world, { state, adopt, cfProblem, clientId: "me", ...extra,
    flush: async () => { if (world.saves) state.savedEdits = state.edits; },
    refreshProject: async () => adopt(world.server),
    clipOf: (id) => state.project.clips.find((c) => c.id === id),
    jobFor: (id) => [...state.jobs.values()].find((job) => job.clip === id) || null,
    activeTake: (c) => c?.takes.at(-1),
  });
  return world;
}
const run = (world, code, names) => new Function("w", "with (w) {" + code + "; return {" + names + "}; }")(world);

// A lost answer: the server queued the render, the editor heard nothing. No failure, and no second render.
{
  const world = editor({ cfFrame: { viewPictures: async () => null }, cfTools: () => ({}), cfGpu: {}, unsaved: () => false,
    updateQueue() {}, renderAll() {}, selectClip() {}, toast() {} });
  world.postJson = async (path, body) => {
    world.renders.push(body);
    world.server.pending.push({ id: "j1", clip: "c1", quality: "final" });
    throw new Error("Failed to fetch");
  };
  const { renderClip, cfRenderAgain } = run(world, block("async function renderClip(") + block("async function cfRenderAgain("), "renderClip, cfRenderAgain");
  await renderClip(world.clipOf("c1"), "final");
  assert.equal(cfProblem.shotHas("c1"), false, "a render that did start is not called failed");
  await cfRenderAgain("c1", { quality: "final" });
  assert.equal(world.renders.length, 1, "Try again does not render a second time");

  // Refused for real: the reason stays, and Try again sends the upscale's own settings.
  cfProblem.reset();
  world.server.pending = [];
  world.state.jobs = new Map();
  world.postJson = async (path, body) => { world.renders.push(body); throw new Error("No room."); };
  await renderClip(world.clipOf("c1"), "upscale", undefined, "ladder-4k");
  assert.equal(cfProblem.shotHas("c1"), true);
  await cfRenderAgain("c1", cfProblem.again({ quality: "final", upscaled: "t1", upscaler: "ladder-4k" }));
  assert.deepEqual(world.renders.at(-1), { clip: "c1", quality: "upscale", client_id: "me", upscaler: "ladder-4k" });
}

// Another project while the change cannot be saved: stay. Once it saves, or on leaving on purpose, open it clean.
{
  cfProblem.reset();
  const world = editor({ drawProjectPicker() {}, setSource() {}, loadFolded() {}, syncJobs() {}, renderAll() {}, fitTimeline() {},
    ensureStrips() {}, history: {}, location: { href: "http://x/" }, undo: [], redo: [], saveTimer: 0 });
  world.api = async (path) => { world.opened.push(path); return { clips: [], pending: [] }; };
  world.state.edits = 1;
  world.saves = false;
  const { openProject } = run(world, block("async function openProject("), "openProject");
  assert.equal(await openProject("b"), false);
  assert.equal(world.state.folder, "a");
  assert.equal(cfProblem.shown.at(-1).other.label, "Leave without saving");
  cfProblem.failed("The finals were not started", "boom", { retry() {} });
  cfProblem.shown[0].other.run();
  await new Promise((done) => setTimeout(done));
  assert.equal(world.state.folder, "b");
  assert.equal(cfProblem.shown.length, 0, "no card of the old project is left");
}

// Leave without saving, and the other project does not load: still on this one, still unsaved, with Try again. No edit
// of this project is ever written into the other one. The new project's format waits until it does open.
{
  cfProblem.reset();
  const writes = [];
  const world = editor({ drawProjectPicker() {}, setSource() {}, loadFolded() {}, syncJobs() {}, renderAll() {}, fitTimeline() {},
    ensureStrips() {}, history: {}, location: { href: "http://x/" }, undo: [], redo: [], saveTimer: 0, save() { this.state.edits++; },
    refreshProjects: async () => [] });
  let loads = false;
  world.postJson = async () => ({ folder: "b" });
  world.api = async (path) => {
    if (!loads) throw new Error("Failed to fetch");
    return { clips: [], pending: [], format: "16:9" };
  };
  // A save writes the project that is open into the folder that is open.
  world.flush = async () => {
    if (world.state.edits === world.state.savedEdits) return;
    writes.push([world.state.folder, world.state.project.clips[0]?.name]);
    if (world.saves) world.state.savedEdits = world.state.edits;
  };
  const { openProject, createProject } = run(world, block("async function openProject(") + block("async function createProject("), "openProject, createProject");
  world.state.edits = 1;
  world.saves = false;
  assert.equal(await createProject("b", "9:16"), false);
  cfProblem.shown.at(-1).other.run();
  await new Promise((done) => setTimeout(done));
  assert.equal(world.state.folder, "a");
  assert.equal(world.state.project.clips[0].name, "Clip 1");
  assert.notEqual(world.state.edits, world.state.savedEdits, "still marked unsaved");
  const open = cfProblem.shown.find((card) => card.title === "The project did not open");
  assert.equal(open.action.label, "Try again");
  world.state.edits++;
  await world.flush();
  assert.deepEqual(writes.filter(([folder]) => folder !== "a"), []);

  loads = true;
  world.saves = true;
  open.action.run();
  await new Promise((done) => setTimeout(done));
  assert.equal(world.state.folder, "b");
  assert.equal(world.state.project.format, "9:16", "the chosen format is not lost");
  assert.equal(cfProblem.shown.length, 0);
}

// The timeline splitter moves the panel's buttons, so the floating card is placed again.
{
  let placed = 0;
  const world = { cfProblem: { place: () => placed++ }, window: { innerHeight: 900 }, localStorage: { setItem() {} },
    document: { documentElement: { style: { setProperty() {} } } } };
  run(world, block("function setTimelineHeight("), "setTimelineHeight").setTimelineHeight(300);
  assert.equal(placed, 1);
}
console.log("ok");

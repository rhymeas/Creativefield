// Whole-cut 4K action: plan, outcome tracking, batch queue, stall handling, and UI export handoff. Run with node:
// node scripts/h3-editor-cf/test-cf-cut4k.mjs
import * as problem from "./editor/cf-problem.js";
import assert from "node:assert/strict";
import {
  LADDER_UPSCALER,
  UPSCALE_MOST,
  activeTakeOf,
  cutClips,
  planCut4k,
  runCut4k,
  skipSummary,
  summarizeOutcome,
} from "./editor/cf-cut4k.js";

const readyUpscalers = [{ id: LADDER_UPSCALER, title: "4K", installed: true }];

function makeClip(id, opts = {}) {
  return {
    id,
    name: opts.name || id,
    kind: opts.kind,
    active: opts.active,
    error: opts.error,
    takes: opts.takes || [],
  };
}

// 1. activeTakeOf follows explicit active take id, then falls back to latest take.
{
  const clip = makeClip("c1", { active: "t1", takes: [{ id: "t1", quality: "final" }, { id: "t2", quality: "draft" }] });
  assert.equal(activeTakeOf(clip).id, "t1");
  assert.equal(activeTakeOf(makeClip("c2", { takes: [{ id: "t1" }, { id: "t2" }] })).id, "t2");
  assert.equal(activeTakeOf(makeClip("c3")), null);
}

// 2. planCut4k picks only deduplicated 2K finals <= 240 frames, respects V2 visibility and export range.
{
  const clips = [
    makeClip("c_final", { name: "Hero shot", takes: [{ id: "tf", quality: "final", frames: 73 }] }),
    makeClip("c_draft", { name: "Rough beat", takes: [{ id: "td", quality: "draft", frames: 73 }] }),
    makeClip("c_4k", { name: "Already 4K", takes: [{ id: "t4", quality: "final", frames: 73, upscaled: "tf" }] }),
    makeClip("c_foot", { name: "Plate", kind: "footage", takes: [{ id: "tp", quality: "final", frames: 73 }] }),
    makeClip("c_long", { name: "Long shot", takes: [{ id: "tl", quality: "final", frames: UPSCALE_MOST + 1 }] }),
    makeClip("c_empty", { name: "Blank", takes: [] }),
    makeClip("c_busy", { name: "Rendering", takes: [{ id: "tb", quality: "final", frames: 73 }] }),
    makeClip("c_v2", { name: "Overlay B", takes: [{ id: "tv2", quality: "final", frames: 73 }] }),
    makeClip("c_off", { name: "Outside range", takes: [{ id: "to", quality: "final", frames: 73 }] }),
  ];
  const project = {
    clips,
    timeline: [
      { id: "i1", clip: "c_final", start: 0, in: 0, out: 73 },
      { id: "i2", clip: "c_final", start: 73, in: 0, out: 73 },
      { id: "i3", clip: "c_draft", start: 146, in: 0, out: 73 },
      { id: "i4", clip: "c_4k", start: 219, in: 0, out: 73 },
      { id: "i5", clip: "c_foot", start: 292, in: 0, out: 73 },
      { id: "i6", clip: "c_long", start: 365, in: 0, out: 241 },
      { id: "i7", clip: "c_empty", start: 606, in: 0, out: 73 },
      { id: "i8", clip: "c_busy", start: 679, in: 0, out: 73 },
    ],
    cf_v2: [{ id: "v2_1", clip: "c_v2", start: 10, in: 0, out: 60 }],
    pending: [{ id: "j_busy", clip: "c_busy", take: "t_new", upscaled: "tb", upscaler: LADDER_UPSCALER }],
  };

  const plan = planCut4k(project, new Map(), readyUpscalers);
  assert.equal(plan.installed, true);
  assert.deepEqual(plan.todo.map((c) => c.id), ["c_final", "c_v2"]);
  assert.deepEqual(plan.busy.map((b) => b.clip.id), ["c_busy"]);
  assert.equal(plan.busy[0].isUpscale, true);
  assert.deepEqual(plan.already4k.map((c) => c.id), ["c_4k"]);
  assert.deepEqual(plan.drafts.map((c) => c.id), ["c_draft"]);
  assert.deepEqual(plan.footage.map((c) => c.id), ["c_foot"]);
  assert.deepEqual(plan.missing.map((c) => c.id), ["c_empty"]);
  assert.deepEqual(plan.tooLong.map((c) => c.id), ["c_long"]);
  assert.ok(skipSummary(plan).includes("Leaving 1 draft as-is."));
  assert.ok(skipSummary(plan).includes("over 240 frames"));

  // Hidden V2 hides c_v2; export range restricts to overlapping clips only; uninstalled ladder flags installed=false.
  const hiddenV2 = planCut4k({ ...project, cf_hide_v2: true }, [], readyUpscalers);
  assert.deepEqual(hiddenV2.todo.map((c) => c.id), ["c_final"]);

  const ranged = cutClips({ ...project, cf_export_range: { in: 150, out: 250 } });
  assert.deepEqual(ranged.map((c) => c.id), ["c_draft", "c_4k"]);

  const notReady = planCut4k(project, [], [{ id: LADDER_UPSCALER, installed: false }]);
  assert.equal(notReady.installed, false);
}

// 3. summarizeOutcome distinguishes pending, succeeded, and failed takes.
{
  const tracked = [
    { clipId: "c1", clipName: "One", jobId: "j1", takeId: "t1_4k" },
    { clipId: "c2", clipName: "Two", jobId: "j2", takeId: "t2_4k" },
    { clipId: "c3", clipName: "Three", jobId: "j3", takeId: "t3_4k" },
  ];
  const snapshot = {
    pending: [{ id: "j2", clip: "c2" }],
    clips: [
      makeClip("c1", { takes: [{ id: "t1_4k", upscaled: "t1" }] }),
      makeClip("c2", { takes: [{ id: "t2" }] }),
      makeClip("c3", { takes: [{ id: "t3" }], error: "Out of memory" }),
    ],
  };
  const out = summarizeOutcome(tracked, snapshot);
  assert.equal(out.done, false);
  assert.deepEqual(out.succeeded.map((e) => e.clipId), ["c1"]);
  assert.deepEqual(out.pending.map((e) => e.clipId), ["c2"]);
  assert.deepEqual(out.failed, [{ clipId: "c3", clipName: "Three", jobId: "j3", takeId: "t3_4k", reason: "Out of memory" }]);
}

function makeMockTools(initialProject, snapshots, upscalers = readyUpscalers) {
  let snapIndex = 0;
  const opsCalls = [];
  const toasts = [];
  const state = {
    folder: "p_test",
    project: initialProject,
    jobs: new Map(),
    upscalers,
  };
  const t = {
    state,
    clientId: "test-client",
    flush: async () => {},
    unsaved: () => false,
    updateQueue: () => {},
    renderAll: () => {},
    clipOf: (id) => (state.project.clips || []).find((c) => c.id === id),
    adopt: (p) => { state.project = p; },
    toast: (msg, err) => toasts.push({ msg, err: Boolean(err) }),
    postJson: async (url, body) => {
      opsCalls.push({ url, body });
      return {
        results: body.ops.map((op, i) => ({ op: op.op, clip: op.clip, job: "j_" + i, take: "t4k_" + i })),
      };
    },
    api: async () => {
      const next = snapshots[Math.min(snapIndex, snapshots.length - 1)];
      snapIndex += 1;
      return next;
    },
  };
  return { t, opsCalls, toasts };
}

// 4. runCut4k queues one /ops batch, polls to completion, opens exporter, and runs export.
{
  const initial = {
    revision: 1,
    clips: [
      makeClip("c1", { name: "Shot A", takes: [{ id: "t1", quality: "final", frames: 73 }] }),
      makeClip("c2", { name: "Shot B", takes: [{ id: "t2", quality: "final", frames: 73 }] }),
    ],
    timeline: [
      { id: "i1", clip: "c1", start: 0, in: 0, out: 73 },
      { id: "i2", clip: "c2", start: 73, in: 0, out: 73 },
    ],
    pending: [],
  };
  const pendingSnap = {
    ...initial,
    revision: 2,
    pending: [{ id: "j_0", clip: "c1" }, { id: "j_1", clip: "c2" }],
  };
  const doneSnap = {
    revision: 4,
    pending: [],
    clips: [
      makeClip("c1", { name: "Shot A", takes: [{ id: "t1", quality: "final", frames: 73 }, { id: "t4k_0", quality: "final", upscaled: "t1" }] }),
      makeClip("c2", { name: "Shot B", takes: [{ id: "t2", quality: "final", frames: 73 }, { id: "t4k_1", quality: "final", upscaled: "t2" }] }),
    ],
    timeline: initial.timeline,
  };
  const { t, opsCalls } = makeMockTools(initial, [pendingSnap, pendingSnap, doneSnap]);
  const calls = [];
  const res = await runCut4k(t, {
    pollMs: 5,
    openExporter: async () => calls.push("open"),
    runExport: async () => calls.push("export"),
  });
  assert.equal(res.status, "exported");
  assert.equal(res.upscaled, 2);
  assert.equal(opsCalls.length, 1);
  assert.equal(opsCalls[0].url, "/project/p_test/ops");
  assert.deepEqual(opsCalls[0].body.ops, [
    { op: "render", clip: "c1", quality: "upscale", upscaler: LADDER_UPSCALER, client_id: "test-client" },
    { op: "render", clip: "c2", quality: "upscale", upscaler: LADDER_UPSCALER, client_id: "test-client" },
  ]);
  assert.deepEqual(calls, ["open", "export"]);
}

// 5. Failed upscale stops before export and shows error message.
{
  const initial = {
    revision: 1,
    clips: [makeClip("c1", { name: "Shot A", takes: [{ id: "t1", quality: "final", frames: 73 }] })],
    timeline: [{ id: "i1", clip: "c1", start: 0, in: 0, out: 73 }],
    pending: [],
  };
  const failedSnap = {
    revision: 2,
    pending: [],
    clips: [makeClip("c1", { name: "Shot A", error: "worker crashed", takes: [{ id: "t1", quality: "final", frames: 73 }] })],
    timeline: initial.timeline,
  };
  const { t, toasts } = makeMockTools(initial, [{ ...initial, pending: [{ id: "j_0", clip: "c1" }] }, failedSnap]);
  const calls = [];
  const res = await runCut4k(t, {
    pollMs: 5,
    openExporter: async () => calls.push("open"),
    runExport: async () => calls.push("export"),
  });
  assert.equal(res.status, "failed");
  assert.deepEqual(calls, []);
  assert.ok(problem.shown.some((card) => card.title === "The film was not exported" && card.text.includes("Shot A") && card.details === "worker crashed" && card.action.label === "Try again"));
}

// 6. All-4K cut skips /ops and exports directly; drafts-only cut refuses cleanly.
{
  const all4k = {
    revision: 1,
    clips: [makeClip("c1", { takes: [{ id: "t4", quality: "final", frames: 73, upscaled: "t1" }] })],
    timeline: [{ id: "i1", clip: "c1", start: 0, in: 0, out: 73 }],
    pending: [],
  };
  const { t, opsCalls } = makeMockTools(all4k, []);
  const calls = [];
  const res = await runCut4k(t, {
    pollMs: 5,
    openExporter: async () => calls.push("open"),
    runExport: async () => calls.push("export"),
  });
  assert.equal(res.status, "exported");
  assert.equal(res.upscaled, 0);
  assert.equal(opsCalls.length, 0);
  assert.deepEqual(calls, ["open", "export"]);

  const draftsOnly = {
    revision: 1,
    clips: [makeClip("c1", { takes: [{ id: "td", quality: "draft", frames: 73 }] })],
    timeline: [{ id: "i1", clip: "c1", start: 0, in: 0, out: 73 }],
    pending: [],
  };
  const d = makeMockTools(draftsOnly, []);
  const dCalls = [];
  const dRes = await runCut4k(d.t, {
    pollMs: 5,
    openExporter: async () => dCalls.push("open"),
    runExport: async () => dCalls.push("export"),
  });
  assert.equal(dRes.status, "nothing");
  assert.deepEqual(dCalls, []);
  assert.ok(problem.shown.some((card) => card.text.includes("Render all finals")));
}

// 7. Silent stall timeout stops cleanly without exporting and unlocks re-entry.
{
  const initial = {
    revision: 1,
    clips: [makeClip("c1", { name: "Shot A", takes: [{ id: "t1", quality: "final", frames: 73 }] })],
    timeline: [{ id: "i1", clip: "c1", start: 0, in: 0, out: 73 }],
    pending: [],
  };
  const stuck = { ...initial, revision: 2, pending: [{ id: "j_0", clip: "c1" }] };
  const { t, toasts } = makeMockTools(initial, [stuck]);
  const calls = [];
  const res = await runCut4k(t, {
    pollMs: 5,
    stallMs: 25,
    openExporter: async () => calls.push("open"),
    runExport: async () => calls.push("export"),
  });
  assert.equal(res.status, "stalled");
  assert.deepEqual(calls, []);
  assert.ok(problem.shown.some((card) => card.text.includes("20 minutes")));

  // Re-entry must be unlocked now that the stalled run returned.
  const retry = await runCut4k(t, {
    pollMs: 5,
    stallMs: 25,
    openExporter: async () => {},
    runExport: async () => {},
  });
  assert.notEqual(retry.status, "busy");
}

console.log("ok cf-cut4k");

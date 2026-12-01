// Checks for the sound lock. Run with node: node scripts/h3-editor-cf/test-cf-soundlock.mjs
import assert from "node:assert/strict";
import { lock, unlock, locked } from "./editor/cf-soundlock.js";
import { makeNest, units, commit } from "./editor/cf-nest.js";

const FPS = 24;
const len = (i) => Math.max(1, Math.round((i.out - i.in) / (i.speed || 1)));
let n = 0;
const uid = (p) => p + ++n;
const clips = { ca: { id: "ca", name: "A", takes: [{ id: "t1", file: "a.mp4", subfolder: "p/clips", frames: 96 }] },
  cb: { id: "cb", name: "B", takes: [{ id: "t2", file: "b.mp4", subfolder: "p/clips", frames: 72 }] },
  cc: { id: "cc", name: "C", takes: [] } };
const env = { clipOf: (id) => clips[id], activeTake: (c) => c?.takes.at(-1) || null, len, uid, fps: FPS };
const fresh = () => ({ sounds: [{ id: "music", file: "m.mp3", start: 0, frames: 200, lane: 0 }], timeline: [
  { id: "a", clip: "ca", start: 0, in: 24, out: 72 }, { id: "b", clip: "cb", start: 48, in: 0, out: 48 },
  { id: "c", clip: "cc", start: 96, in: 0, out: 24 }, { id: "s", clip: "ca", start: 120, in: 0, out: 48, speed: 2 },
  { id: "m", clip: "cb", start: 144, in: 0, out: 24, muted: true }] });

// Lock: rendered clips at normal speed hand their sound to the line; their picture goes silent.
{
  const p = fresh();
  assert.equal(lock(p, env), 2);
  assert.ok(locked(p));
  const own = p.sounds.filter((s) => s.cf_locked);
  assert.deepEqual(own.map((s) => [s.file, s.subfolder, s.start, s.offset, s.frames]), [["a.mp4", "p/clips", 0, 1, 48], ["b.mp4", "p/clips", 48, 0, 48]]);
  assert.deepEqual(p.timeline.map((i) => Boolean(i.muted)), [true, true, false, false, true]);
  // Moving and trimming clips leaves the locked line alone.
  p.timeline[0].start = 300;
  p.timeline[1].out = 10;
  assert.deepEqual(p.sounds.filter((s) => s.cf_locked).map((s) => [s.start, s.frames]), [[0, 48], [48, 48]]);
  // Unlock: the clips play their own sound again; a clip that was silent before stays silent; music stays.
  unlock(p);
  assert.ok(!locked(p));
  assert.deepEqual(p.sounds.map((s) => s.id), ["music"]);
  assert.deepEqual(p.timeline.map((i) => Boolean(i.muted)), [false, false, false, false, true]);
}
// A nest's pieces stay silent when they are rebuilt, and speak again after unlock.
{
  const p = fresh();
  makeNest(p, new Set(["a", "b"]), len, uid);
  lock(p, env);
  commit(p, units(p), len);
  assert.ok(p.timeline.filter((i) => i.cf_nest).every((i) => i.muted));
  unlock(p);
  commit(p, units(p), len);
  assert.ok(p.timeline.filter((i) => i.cf_nest).every((i) => !i.muted));
  assert.ok(p.cf_nests[0].items.every((i) => !i.muted));
}

console.log("cf-soundlock: all checks passed");

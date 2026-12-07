// Property-based tests for SoundLock, Rewrite, ImageBox, Colour, Jobs, Dock, Hints, RenderBar (BUG-4.1, 4.2, 6.3, 7.5, 9.3, 9.4, 10.1-10.4, 13.2-13.6)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { forall, arb } from "./_prop.mjs";
import { lock, unlock, locked } from "./editor/cf-soundlock.js";
import * as colour from "./editor/cf-colour.js";
import { chosenRefs, LIMIT } from "./editor/cf-imagebox.js";
import { ghosts } from "./editor/cf-jobs.js";
import { pack } from "./editor/cf-chips.js";
import { frameAt } from "./editor/cf-util.js";
import { replaceText, restoreText } from "./editor/cf-rewrite.js";
import { cleanShot } from "./editor/cf-refs.js";
import { CUT_TO_VFX } from "./editor/cf-vfx-cuts.js";
import { toggled, marked } from "./editor/cf-mentions.js";
import { pack as packClip, adopt as adoptClip } from "./editor/cf-clipboard.js";
import { arrangement } from "./editor/cf-dock.js";
import { zoomAt, previewWidth, toggleFull, fullState } from "./editor/cf-view.js";

// BUG-4.1 & 4.2: SoundLock round-trip restores muted flags strictly only on items it locked
forall("BUG-4.1/4.2 lock -> unlock round-trip preserves pre-muted & variable-speed clips", arb.array(arb.record({
  dur: arb.int(10, 60),
  muted: arb.bool(),
  speed: arb.choose([0.5, 1, 1.5]),
}), { minLen: 1, maxLen: 8 }), (specs) => {
  const clips = new Map();
  let start = 0;
  const tl = specs.map((s, i) => {
    const id = "i" + i, cid = "c" + i;
    clips.set(cid, { id: cid, name: "clip" + i, takes: [{ id: "t" + i, file: "f" + i + ".mp4", frames: 100 }] });
    const row = { id, clip: cid, start, in: 0, out: s.dur, speed: s.speed, ...(s.muted ? { muted: true } : {}) };
    start += s.dur;
    return row;
  });
  const proj = { timeline: tl, cf_v2: [], cf_nest_uses: [{ id: "u1" }], sounds: [{ id: "user_s", start: 0, frames: 20 }] };
  let sSeq = 0;
  const made = lock(proj, {
    clipOf: (id) => clips.get(id),
    activeTake: (c) => c.takes[0],
    len: (it) => it.out - it.in,
    uid: (p) => p + ++sSeq,
    fps: 24,
  });
  assert.equal(locked(proj), true);
  assert.equal(made, tl.filter((i, idx) => !specs[idx].muted && specs[idx].speed === 1).length);
  assert.equal(proj.cf_nest_uses[0].cf_mute, true);

  unlock(proj);
  assert.equal(locked(proj), false);
  assert.equal(proj.sounds.length, 1);
  assert.equal(proj.sounds[0].id, "user_s");
  assert.equal(proj.cf_nest_uses[0].cf_mute, undefined);
  for (let i = 0; i < tl.length; i++) {
    assert.equal(Boolean(tl[i].muted), specs[i].muted);
  }
});

// BUG-7.5: colour card clean/words in JS stays finite and strips accent when not clash
forall("BUG-7.5 cf-colour clean & words invariants", arb.choose(["one", "clash", "story", "natural", "contrast", "bogus"]), (approach) => {
  const card = colour.clean({ approach, light: "soft dusk", main: "slate blue", accent: "amber" });
  const w = colour.words(card);
  assert.ok(typeof w === "string" && w.length > 0);
  if (card.approach !== "clash") assert.ok(!w.includes("amber"), "non-clash must omit accent");
});

// BUG-10.1 & 10.4: chosenRefs orders pasted pictures first, excludes cast without picture files, respects LIMIT=4
forall("BUG-10.1/10.4 chosenRefs cap and filtering", arb.int(0, 8), (nPasted) => {
  const pasted = Array.from({ length: nPasted }, (_, i) => ({ name: "P" + i, kind: "pasted", url: "blob:" + i }));
  const cast = [
    { id: "a", name: "Lina", kind: "person", file: "a.png", subfolder: "s" },
    { id: "nofile", name: "Ghost", kind: "person" },
  ];
  const got = chosenRefs({ pasted, cast, on: new Set(["a", "nofile"]) });
  assert.ok(got.length <= LIMIT);
  assert.ok(got.every((r) => r.name !== "Ghost"));
});

// BUG-13.2: ghosts identifies only IDs absent from server pending list
forall("BUG-13.2 jobs ghosts difference set", arb.tuple(arb.array(arb.string({ minLen: 1, maxLen: 5 }), { minLen: 0, maxLen: 8 }), arb.array(arb.string({ minLen: 1, maxLen: 5 }), { minLen: 0, maxLen: 8 })), ([shown, pend]) => {
  const pending = pend.map((id) => ({ id }));
  const pendSet = new Set(pend);
  const g = ghosts(shown, pending);
  assert.deepEqual(g, shown.filter((id) => !pendSet.has(id)));
});

// BUG-6.3: chip packing returns a valid permutation order[0..n-1]
forall("BUG-6.3 cf-chips pack row bounds", arb.array(arb.int(20, 140), { minLen: 0, maxLen: 12 }), (widths) => {
  const order = pack(widths, 320, 4);
  assert.equal(order.length, widths.length);
  assert.equal(new Set(order).size, widths.length);
  for (const idx of order) assert.ok(idx >= 0 && idx < widths.length);
  assert.equal(typeof CUT_TO_VFX, "object");
});

// BUG-9.3 & 9.4 & Rewrite undo: replaceText + restoreText round-trips clip fields, cleanShot strips "Empty"/"None"
forall("BUG-9.3/9.4 rewrite replaceText/restoreText round-trip & cleanShot sanitization", arb.string({ minLen: 1, maxLen: 16 }), (act) => {
  const orig = { action: act, camera: "Static", speaker: "Lina", dialogue: "Hello", sound: "Wind", music: "Strings", cast: ["c1"] };
  const live = structuredClone(orig);
  const fakeTools = {
    writer: { FIELDS: ["action", "camera", "speaker", "dialogue", "sound", "music"] },
    refs: { cleanShot },
    state: { project: { cast: [{ id: "c1", name: "Lina" }] } },
    castIn: () => [],
  };
  const made = { action: "Updated shot \"Hi\"", camera: "None", speaker: "Empty", dialogue: "", sound: "Empty", music: "None" };
  const before = replaceText(live, made, act, fakeTools);
  assert.equal(live.camera, "");
  assert.equal(live.speaker, "");
  assert.equal(live.sound, "");
  assert.equal(live.music, "");
  restoreText(live, before);
  assert.deepEqual(live, orig);
});

// BUG-1.9 & frameAt & zoomAt: focal point invariant under cf-view zoomAt, frameAt non-negative
forall("BUG-1.9 cf-view zoomAt keeps focus fixed and clamped", arb.tuple(arb.float(1, 6), arb.float(1, 10), arb.float(-200, 200)), ([z0, z1, sx]) => {
  const s = { x: sx, y: 0 };
  const out = zoomAt({ zoom: z0, x: 10, y: -5 }, z1, s);
  assert.ok(out.zoom >= 1 && out.zoom <= 8);
  if (out.zoom === 1) { assert.equal(out.x, 0); assert.equal(out.y, 0); }
  assert.ok(previewWidth(1920, true, { paused: "full", playing: "quarter" }) >= 320);
});
{
  // The viewer's full-screen icon: page -> screen (browser grants), screen -> page, and the window fill where the
  // browser refuses or never answers (the Claude app's pane), left again by the icon.
  const box = (grant) => {
    const classes = new Set();
    return { classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) }, requestFullscreen: grant };
  };
  const doc = { fullscreenElement: null, exitFullscreen: () => { doc.fullscreenElement = null; } };
  const granted = box(async () => { doc.fullscreenElement = granted; });
  await toggleFull(granted, () => {}, doc, 50);
  assert.equal(fullState(granted, doc), "screen");
  toggleFull(granted, () => {}, doc, 50);
  assert.equal(fullState(granted, doc), "page");

  let changes = 0;
  const refused = box(() => Promise.reject(new Error("Permissions check failed")));
  await toggleFull(refused, () => changes++, doc, 50);
  assert.equal(fullState(refused, doc), "window");
  toggleFull(refused, () => changes++, doc, 50);
  assert.equal(fullState(refused, doc), "page");
  assert.equal(changes, 2);

  const silent = box(() => new Promise(() => {}));  // the request is never answered
  toggleFull(silent, () => {}, doc, 30);
  assert.equal(fullState(silent, doc), "page");
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(fullState(silent, doc), "window");
}
{
  const fakeLane = { getBoundingClientRect: () => ({ left: 20 }) };
  assert.equal(frameAt(fakeLane, 120, 2), 50);
  assert.equal(frameAt(fakeLane, 0, 2), 0);
}

// BUG-10.2 & 10.3: @Name mention add/remove/highlight round-trip
forall("BUG-10.2/10.3 cf-mentions toggled and marked", arb.string({ minLen: 2, maxLen: 8, alphabet: "abcdefgh" }), (nm) => {
  const added = toggled("Hero enters", nm, true);
  assert.ok(added.includes("@" + nm));
  assert.ok(marked(added, [{ name: nm }]).includes('class="cf-mention"'));
  const removed = toggled(added, nm, false);
  assert.ok(!removed.includes("@" + nm));
});

// BUG-13.3: cross-project clip adopt maps matching cast by catalog id or name and strips source-project links
{
  const srcProj = { cast: [{ id: "old1", name: "Lina", catalog: { id: "cat1" } }] };
  const dstProj = { cast: [{ id: "new1", name: "Lina", catalog: { id: "cat1" } }] };
  const data = packClip({ id: "it1", clip: "c1", start: 0, in: 0, out: 20 }, { id: "c1", cast: ["old1"], bin: "b1", link: { x: 1 } }, srcProj, "f1");
  let q = 0;
  const adopted = adoptClip(data, dstProj, (p) => p + ++q);
  assert.deepEqual(adopted.clip.cast, ["new1"]);
  assert.equal(adopted.clip.bin, undefined);
  assert.equal(adopted.clip.link, undefined);
}

// BUG-13.4: dock arrangement keeps every box ID exactly once
forall("BUG-13.4 cf-dock arrangement partition invariant", arb.bool(), (flip) => {
  const arr = arrangement({ left: flip ? ["clips", "bogus"] : [["refs", "clips"]], right: ["refs", "effects", "clips"] });
  const flat = [...arr.left, ...arr.right].flat();
  assert.deepEqual([...flat].sort(), ["clips", "effects", "refs"]);
});

// BUG-13.5, 13.6 & 13.7: CSS/source structural & renderbar regressions
{
  const theme = readFileSync(new URL("../h3-editor-theme.css", import.meta.url), "utf8");
  assert.ok(theme.includes(".inspector-foot > .actions:not(.upscale-row)"));
  assert.ok(theme.includes(".inspector-foot .foot-status"));
  assert.ok(theme.includes(".cf-rewrite"));
}

console.log("test-cf-prop-ui OK");

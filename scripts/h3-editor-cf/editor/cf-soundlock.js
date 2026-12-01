// CreativeField: track locks in the Film Studio (user 2026-11-30, Premiere's track lock). Click Picture or Sound in the
// track names at the left to lock or unlock that line; a lock icon shows on hover and stays lit while locked.
//
// Sound line locked: the clips can be moved, trimmed, cut, nested or removed and the sound line under them stays
// exactly as it was, in the preview and in the export. Each clip's own sound becomes a sound of the project
// (project.sounds, which the preview and the export already play) that points at the clip's take:
// {file, subfolder, offset = in / FPS, start, frames, cf_locked: {item, clip, take}}. The clip itself goes silent
// (muted + cf_sound_locked; a nest's use gets cf_mute, so its rebuilt pieces stay silent). The locked sounds are drawn
// in the Sound row, where the clips' sound was, and do not move with the mouse. Unlock: the locked sounds go, and every
// clip the lock silenced plays its own sound again, in step with its picture. A clip at another speed keeps its own
// sound (a sound plays at its own speed); a silenced clip stays silenced.
//
// Picture line locked (project.cf_picture_lock): clips can still be clicked, played and changed in the inspector, but
// nothing moves, trims, cuts, closes gaps, nests, is removed or is dropped onto the line. guard() says so in a toast.
//
// States per line: unlocked <-> locked. The two locks are independent.

import * as v2 from "./cf-v2.js";

/** Lock: returns how many clip sounds now stand on their own. */
export function lock(project, { clipOf, activeTake, len, uid, fps }) {
  let made = 0;
  const sounds = project.sounds || [];
  for (const item of [...project.timeline, ...(project.cf_v2 || [])]) {   // both picture lines (cf-v2.js)
    const clip = clipOf(item.clip);
    const take = activeTake(clip);
    if (!take || item.muted || (item.speed || 1) !== 1) continue;
    sounds.push({ id: uid("s"), name: clip.name, file: take.file, subfolder: take.subfolder || "", seconds: take.frames / fps,
      start: item.start, offset: item.in / fps, frames: len(item), gain: 1, lane: 0, cf_locked: { item: item.id, clip: clip.id, take: take.id } });
    item.muted = true;
    item.cf_sound_locked = true;
    made++;
  }
  for (const use of project.cf_nest_uses || []) use.cf_mute = true;
  project.sounds = sounds;
  project.cf_sound_lock = true;
  return made;
}

/** Unlock: the clips play their own sound again. */
export function unlock(project) {
  project.sounds = (project.sounds || []).filter((s) => !s.cf_locked);
  const items = [...project.timeline, ...(project.cf_v2 || []), ...(project.cf_nests || []).flatMap((n) => n.items || [])];
  for (const item of items) {
    if (!item.cf_sound_locked) continue;
    delete item.muted;
    delete item.cf_sound_locked;
  }
  for (const use of project.cf_nest_uses || []) delete use.cf_mute;
  delete project.cf_sound_lock;
}

export const locked = (project) => Boolean(project?.cf_sound_lock);

// ---- the editor side ---------------------------------------------------------------------------------------------

let tools = null, extra = null, nest = null;
const t = () => tools();
const S = () => t().state;

/** The Sound row: while locked (and on the main track), the locked sounds in place of the clips' own waves. */
export function waves(own, drawWave, height) {
  own = v2.waves(own);   // a V2 clip's sound plays, but the Sound row draws V1's
  const project = S().project;
  if (!locked(project) || nest.openNest(project)) return own;
  const out = [];
  for (const sound of project.sounds || []) {
    if (!sound.cf_locked) continue;
    const take = (t().clipOf(sound.cf_locked.clip)?.takes || []).find((k) => k.id === sound.cf_locked.take);
    const wave = document.createElement("div");
    wave.className = "wave cf-sound-locked";
    wave.style.left = Math.round(sound.start * S().zoom) + "px";
    wave.style.width = Math.max(10, Math.round(sound.frames * S().zoom)) + "px";
    wave.title = sound.name + ": the sound line is locked";
    if (take) {
      const canvas = document.createElement("canvas");
      wave.append(canvas);
      const first = Math.round(sound.offset * t().FPS);
      drawWave(canvas, { in: first, out: first + sound.frames, speed: 1 }, take, height, false);
    }
    out.push(wave);
  }
  return out;
}

function toggleSound() {
  const project = S().project;
  if (nest.openNest(project)) return t().toast("The sound line locks on the Sequence tab.");
  t().checkpoint();
  if (locked(project)) {
    unlock(project);
    nest.commit(project, nest.units(project), extra.itemLength);
    t().toast("The sound line is unlocked: each clip plays its own sound again.", false, t().undoAction);
  } else {
    const made = lock(project, { clipOf: t().clipOf, activeTake: t().activeTake, len: extra.itemLength, uid: t().uid, fps: t().FPS });
    nest.commit(project, nest.units(project), extra.itemLength);
    t().toast("The sound line is locked (" + made + (made === 1 ? " clip" : " clips") + "): edit the clips, the sound stays where it is.", false, t().undoAction);
  }
  t().save();
  extra.renderAll();
}

// Each picture line has its own lock (user 2026-11-30): Picture (V1) is project.cf_picture_lock, Picture 2 (V2)
// project.cf_v2_lock.
const KEY = { v1: "cf_picture_lock", v2: "cf_v2_lock" };
const NAME = { v1: "V1", v2: "V2" };
// What the track names say (user 2026-11-30: "don't call it Picture, Picture 2; there is another term for it"): the
// video tracks are V1 and V2, as in every editor. The words the code finds them by stay as they were.
const SHOWN = { "Picture 2": "V2", "Picture": "V1", "Sound": "Sound" };
const LONG = { "Picture 2": "Video track 2 (V2)", "Picture": "Video track 1 (V1)", "Sound": "Sound" };

function togglePicture(line) {
  const project = S().project;
  t().checkpoint();
  if (project[KEY[line]]) delete project[KEY[line]];
  else project[KEY[line]] = true;
  t().save();
  extra.renderAll();
}

/** Whether a picture line is locked: "v1" (Picture, the default) or "v2" (Picture 2). */
export const lineLocked = (project, line = "v1") => Boolean(project?.[KEY[line] || KEY.v1]);
export const pictureLocked = (project) => lineLocked(project, "v1");

let told = 0;
/** True (and a toast, at most every few seconds) when that picture line is locked: the caller stops. */
export function guard(line = "v1") {
  if (!lineLocked(S().project, line)) return false;
  if (performance.now() - told > 3000) {
    told = performance.now();
    t().toast("The " + NAME[line] + " line is locked. Click " + NAME[line] + " at the left to unlock it.");
  }
  return true;
}

const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>';
const SHUT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.6A10 10 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3.1 3.9M6.1 7.4C3.8 9.1 2.5 12 2.5 12s3.5 6.5 9.5 6.5c1.4 0 2.7-.3 3.8-.9"/></svg>';
// The eye on a picture line (user 2026-11-30): it shows or hides that line in the viewer and the export, like
// Premiere's track output. Picture is project.cf_hide_v1, Picture 2 project.cf_hide_v2.
const HIDE = { "Picture": "cf_hide_v1", "Picture 2": "cf_hide_v2" };

function eye(head, word) {
  let button = head.querySelector(".cf-track-eye");
  if (!button) {
    button = document.createElement("button");
    button.className = "cf-track-eye";
    button.addEventListener("click", (event) => {
      event.stopPropagation();   // the name itself is the lock
      const project = S().project, key = HIDE[word];
      t().checkpoint();
      if (project[key]) delete project[key];
      else project[key] = true;
      t().save();
      extra.renderAll();
    });
    head.insertBefore(button, head.querySelector(".cf-track-lock"));
  }
  const hidden = Boolean(S().project[HIDE[word]]);
  button.innerHTML = hidden ? SHUT : EYE;
  button.classList.toggle("off", hidden);
  button.setAttribute("aria-pressed", String(hidden));
  button.setAttribute("aria-label", (hidden ? "Show " : "Hide ") + SHOWN[word]);
  button.title = hidden ? SHOWN[word] + " is hidden in the viewer and the export. Click to show it" : "Hide " + SHOWN[word] + " in the viewer and the export";
}

const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="11" width="13" height="9" rx="2"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/></svg>';

/** The Picture and Sound track names become lock switches; they follow the project on every redraw. */
export function button() {
  const project = S().project;
  if (!project) return;
  document.getElementById("cfSoundLock")?.remove();   // the toolbar button of the first version
  const heads = [...document.querySelectorAll(".tl-heads .tl-head")];
  for (const [word, isOn, flip, lane] of [["Picture 2", (p) => lineLocked(p, "v2"), () => togglePicture("v2"), "cfLaneV2"],
    ["Picture", pictureLocked, () => togglePicture("v1"), "laneV"], ["Sound", locked, toggleSound, "laneA"]]) {
    const head = heads.find((h) => h.dataset.cfTrack === word || h.textContent.trim() === word);
    if (!head) continue;
    if (!head.dataset.cfTrack) {
      head.dataset.cfTrack = word;
      const name = [...head.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      if (name) name.textContent = SHOWN[word];
      head.setAttribute("aria-label", LONG[word]);
      head.classList.add("cf-track");
      head.setAttribute("role", "switch");
      head.tabIndex = 0;
      const icon = document.createElement("span");
      icon.className = "cf-track-lock";
      icon.innerHTML = LOCK;
      head.append(icon);
      head.addEventListener("click", () => flip());
      head.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        flip();
      });
    }
    const on = isOn(project);
    head.setAttribute("aria-checked", String(on));
    head.title = on ? LONG[word] + " is locked. Click to unlock it"
      : word === "Sound" ? "Lock the sound line, so the clips can be edited without moving the sound" : "Lock " + LONG[word] + ", so its clips cannot be moved, trimmed or cut";
    document.getElementById(lane)?.classList.toggle("cf-locked", on);
    if (HIDE[word]) {
      eye(head, word);
      document.getElementById(lane)?.classList.toggle("cf-hidden-line", Boolean(project[HIDE[word]]));
    }
  }
}

export function bind(toolsFn, extras, nestSide) {
  tools = toolsFn;
  extra = extras;
  nest = nestSide;
}

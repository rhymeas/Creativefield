// CreativeField: put a shot in between two clips that touch (user 2026-11-30: "there is no way to put an in-between
// clip between two scenes as the link. Hover between the two clips, a dark line and a plus appear at the top, I click it
// and a pop-up for the gap opens").
//   - Every cut on Picture 1 where the clips touch (or leave less room than the gap button needs) has a marker. With
//     the pointer within a few pixels of the cut, a dark line and a + at its top show. The line lets the pointer
//     through, so the clips' trim handles still work; only the + takes a click.
//   - The + opens the editor's context menu: "Bridge from A into B" (a generated clip that connects them, which makes
//     its own room, as the toolbar's Bridge does) when both are rendered, and "New 3 s shot here", which pushes the
//     clips after the cut aside and opens Write. The extra sounds, VFX clips and Picture 2 after the cut move along
//     (cf-timeline.carry); a locked line stays.
//   - Cuts inside a nest and a locked picture line have none. Gaps keep their own button (Generate a bridge, Add a shot).
// States of a cut: hidden -> pointer near (line and +) -> menu open -> a bridge or a new shot fills it.

let tools = null, editor = null;
// cf-timeline.carry, handed over by cf-timeline itself: importing it here would load a second, unbound copy of it
// (editor.js imports the stamped one).
let carry = (run) => run();
export const useCarry = (fn) => { carry = fn; };
const t = () => tools();
const NEAR = 10;           // px from the cut where the line and + show
export const SHOT_SECONDS = 3;

/** The editor's functions this needs: openContextMenu, act, addLinked, bridgeable, addShot (cf-shotflow). */
export function bind(toolsFn, fns) {
  tools = toolsFn;
  editor = fns;
}

/** Whether the cut between `before` and `after` gets a marker: on the same nest or a locked line it does not. Pure. */
export function offered(before, after, project) {
  if (!before || !after || project?.cf_picture_lock) return false;
  return !(before.cf_nest && after.cf_nest && before.cf_nest.use === after.cf_nest.use);
}

let cutCache = [], activeCut = null;

/** The marker for one cut, placed by the editor's renderTimeline. */
export function mark(before, after, px) {
  if (!editor || !offered(before, after, t().state.project)) return [];
  const at = t().itemEnd(before);
  const left = px(at);
  const cut = document.createElement("div");
  cut.className = "cf-cut-plus";
  cut.style.left = left + "px";
  cut.dataset.cfLeft = String(left);
  const plus = document.createElement("button");
  plus.type = "button";
  const names = t().clipOf(before.clip)?.name + " and " + t().clipOf(after.clip)?.name;
  plus.title = "Put a shot between " + names;
  plus.setAttribute("aria-label", plus.title);
  plus.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>';
  plus.addEventListener("pointerdown", (event) => event.stopPropagation());
  plus.addEventListener("click", (event) => {
    event.stopPropagation();
    const box = plus.getBoundingClientRect();
    editor.openContextMenu({ title: "Between " + names, rows: rows(before, after) }, box.left, box.bottom + 4);
  });
  cut.append(plus);
  return [cut];
}

function rows(before, after) {
  const out = [];
  if (editor.bridgeable(before, after)) {
    out.push(editor.act("Bridge from " + t().clipOf(before.clip).name + " into " + t().clipOf(after.clip).name, () => {
      Object.assign(t().state, { clip: before.clip, item: before.id, gap: null });
      carry(() => editor.addLinked("bridge"));   // the sound line, VFX and V2 move along
    }));
  }
  out.push(editor.act("New " + SHOT_SECONDS + " s shot here, then write what it is", () => carry(() => editor.addShot(before, after, t(), SHOT_SECONDS))));
  return out;
}

// The line and + of the cut nearest the pointer, while it is over Picture 1 (binary search over sorted cuts).
function near(event) {
  const lane = document.getElementById("laneV");
  if (!lane || !lane.contains(event.target) || event.buttons) {
    if (activeCut) { activeCut.classList.remove("near"); activeCut = null; }
    return;
  }
  const cuts = lane.querySelectorAll(".cf-cut-plus");
  if (!cuts.length) return;
  if (cutCache.length !== cuts.length || cutCache[0]?.el !== cuts[0]) {
    cutCache = [...cuts].map((el) => ({ el, x: parseFloat(el.dataset.cfLeft || el.style.left) || 0 })).sort((a, b) => a.x - b.x);
  }
  const localX = event.clientX - lane.getBoundingClientRect().left;
  let lo = 0, hi = cutCache.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (cutCache[mid].x < localX) lo = mid + 1; else hi = mid; }
  let best = null, gap = NEAR;
  for (const idx of [lo - 1, lo]) {
    const entry = cutCache[idx];
    if (!entry) continue;
    const d = Math.abs(entry.x - localX);
    if (d <= gap) { best = entry.el; gap = d; }
  }
  if (activeCut !== best) {
    activeCut?.classList.remove("near");
    best?.classList.add("near");
    activeCut = best;
  }
}

if (typeof document !== "undefined" && !globalThis.__cfCutPlus) {
  globalThis.__cfCutPlus = true;
  document.addEventListener("pointermove", near, { passive: true });
}

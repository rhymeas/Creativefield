// CreativeField: a whole clip dragged onto others pushes them aside (user 2026-11-30: "the overwrite should only happen
// when I adjust a clip at its sides, longer or shorter. When I take a whole clip and drag it, it should simply push the
// others aside once I let go. A small blue line that jumps magnetically between the clips shows where it would go in").
//   - While a clip (or a selection) is dragged over others on the picture line, a blue line sits on the cut nearest
//     its leading edge (its back when dragged right, its front when dragged left): the edge of another clip.
//   - On release it goes into that cut and the clips after it move right by its length. With Ripple on, the hole it
//     left closes first. Nothing is cut or covered.
//   - Dropped where it overlaps nothing, it stays exactly where it was let go, as before.
// Edge trims keep their own rules (cf-timeline.js: overwrite, or ripple with Ripple on).
// States of a drag: free (no line) -> over clips (line on a cut) -> released (inserted at the cut, or left in place).

const tr = (item) => item.transition?.frames || 0;
const overlaps = (a, b, len) => a.start < b.start + len(b) && b.start < a.start + len(a);

/** The cut the units in `ids` would go into, where they are now: the other units' edge nearest their leading edge
 *  (the front when moved left, the back when moved right: `dir` < 0 or > 0), or null when they overlap nothing. A clip
 *  that starts inside a transition offers its neighbour's end instead. Pure. */
export function insertCut(list, ids, len, dir = -1) {
  const movers = [], others = [];
  for (const i of list) (ids.has(i.id) ? movers : others).push(i);
  if (!movers.length || !others.length) return null;
  const oSorted = others.sort((a, b) => a.start - b.start);
  const mSorted = movers.sort((a, b) => a.start - b.start);
  let hit = false, oi = 0;
  for (const m of mSorted) {
    const ms = m.start, me = ms + len(m);
    while (oi < oSorted.length && oSorted[oi].start + len(oSorted[oi]) <= ms) oi++;
    for (let j = oi; j < oSorted.length && oSorted[j].start < me; j++) {
      if (oSorted[j].start + len(oSorted[j]) > ms) { hit = true; break; }
    }
    if (hit) break;
  }
  if (!hit) return null;
  let front = dir > 0 ? -Infinity : Infinity;
  for (const m of movers) front = dir > 0 ? Math.max(front, m.start + len(m)) : Math.min(front, m.start);
  let best = null, bestD = Infinity;
  for (const o of others) {
    const end = o.start + len(o);
    if (!tr(o)) {
      const d0 = Math.abs(o.start - front);
      if (d0 < bestD) { bestD = d0; best = o.start; }
    }
    const d1 = Math.abs(end - front);
    if (d1 < bestD) { bestD = d1; best = end; }
  }
  return best;
}

/**
 * Put the units in `ids`, given at their places before the drag, into the cut `at` (a frame on the line as it was
 * shown while dragging). With ripple the holes they leave close first; the units from the cut on move right by the
 * block's length. The block keeps its own spacing. Returns the new list, sorted. Pure apart from moving the units.
 */
export function insertMove(list, ids, at, len, ripple) {
  const movers = list.filter((i) => ids.has(i.id)).sort((x, y) => x.start - y.start);
  if (!movers.length) return list;
  const rest = list.filter((i) => !ids.has(i.id));
  const first = movers[0].start;
  const span = Math.max(...movers.map((m) => m.start + len(m))) - first;
  let to = at;
  if (ripple) {
    for (const m of [...movers].reverse()) {   // the later hole first, as removing them does
      const end = m.start + len(m), shift = len(m) - tr(m);
      for (const o of rest) {
        if (o.start >= end - tr(o)) {
          o.start = Math.max(0, o.start - shift);
          if (o.start === 0) delete o.transition;
        }
      }
      if (to >= end) to = Math.max(0, to - shift);
    }
  }
  const after = rest.filter((o) => o.start + tr(o) >= to);
  for (const o of after) o.start += span;
  const next = after.sort((x, y) => x.start - y.start)[0];
  if (next) delete next.transition;   // its neighbour is the inserted clip now
  for (const m of movers) m.start = to + (m.start - first);
  delete movers[0].transition;
  return [...rest, ...movers].sort((x, y) => x.start - y.start);
}

/** The blue line on the picture line at `frame`, or none for null. */
export function showLine(frame, zoom) {
  const lane = typeof document !== "undefined" && document.getElementById("laneV");
  if (!lane) return;
  let line = lane.querySelector(".cf-insert-line");
  if (frame === null || frame === undefined) return void line?.remove();
  if (!line) {
    line = document.createElement("div");
    line.className = "cf-insert-line";
    line.setAttribute("aria-hidden", "true");
    lane.append(line);
  }
  line.style.left = Math.round(frame * zoom) + "px";
}

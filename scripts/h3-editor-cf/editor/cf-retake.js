// CreativeField: "Retake I to O" in a clip's menu (user 2026-11-30 picked "Range retake in a clip" from the research on
// other AI editors, DOC-2877). The range retake itself is a note over I and O (cf_region.py): only that time of the take
// changes, and only that part with a second each side renders, then goes back between the take's own frames. Before,
// it was reachable only by pressing I, O and N in order; right-clicking a clip that the I-O range covers now offers it.
// The note box opens on the range's first frame, as N does; saving the note offers Render draft.

/** The part of the timeline range that lies on this item, or null when it covers less than two frames of it. Pure. */
export function span(range, item, end) {
  if (!range || !item) return null;
  const a = Math.max(range.a, item.start), b = Math.min(range.b, end);
  return b - a >= 2 ? { a, b } : null;
}

/** The menu row for a timeline item, or nothing when I and O do not lie on it. */
export function menuRow(item, t, act, startNote, rendered) {
  const part = span(t.state.range, item, t.itemEnd(item));
  if (!part) return [];
  return [act("Retake I to O", () => {
    t.seek(part.a);            // the note takes the range under the playhead (startNote)
    startNote();
  }, { off: rendered ? "" : "Render the clip first; a retake changes a rendered take" })];
}

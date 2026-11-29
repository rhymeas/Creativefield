// CreativeField: the range marked with I and O can be moved (user 2026-11-26: "kann diese blauen dinger nicht
// verschieben"). On the ruler, drag an edge to change where the range starts or ends, or drag the band to move it
// whole; the viewer follows the edge being dragged. A double-click on the band clears the range.

// Notes on the ruler move too: drag a note's mark to put it on another frame of the same clip; drag an end of a
// range note's mark to change its range. A click without moving still jumps to the note.
const EDGE = 7;

function bindNotes(get) {
  const ruler = document.getElementById("ruler");
  let swallow = false;
  ruler.addEventListener("click", (event) => {
    if (swallow && event.target.closest(".note-mark")) { event.stopPropagation(); event.preventDefault(); }
    swallow = false;
  }, true);
  ruler.addEventListener("pointerdown", (event) => {
    const mark = event.target.closest(".note-mark");
    if (!mark || event.button !== 0) return;
    const t = get();
    const note = (t.state.project.notes || []).find((n) => n.id === mark.dataset.note);
    const item = note && (t.state.project.timeline || []).find((i) => i.clip === note.clip && note.frame >= i.in && note.frame < i.out);
    if (!item) return;
    const box = mark.getBoundingClientRect();
    const which = note.range && event.clientX - box.left < EDGE ? "from" : note.range && box.right - event.clientX < EDGE ? "to" : "move";
    const x0 = event.clientX, left0 = parseFloat(mark.style.left), width0 = box.width;
    const from0 = note.range ? note.range.from : note.frame, to0 = note.range ? note.range.to : note.frame;
    const lo = item.in, hi = item.out - 1;
    let next = null;
    const move = (ev) => {
      const d = Math.round((ev.clientX - x0) / t.state.zoom);
      if (!next && Math.abs(ev.clientX - x0) < 3) return;
      let from = from0, to = to0;
      if (which === "from") from = Math.max(lo, Math.min(to0 - 1, from0 + d));
      else if (which === "to") to = Math.min(hi, Math.max(from0 + 1, to0 + d));
      else { const shift = Math.max(lo - from0, Math.min(hi - to0, d)); from += shift; to += shift; }
      next = { from, to };
      mark.style.left = left0 + (from - from0) * t.state.zoom + "px";
      if (note.range) mark.style.width = Math.max(6, width0 + (to - to0 - (from - from0)) * t.state.zoom) + "px";
      t.seek(item.start + (which === "to" ? to : from) - item.in);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("cf-range-dragging");
      if (!next) return;
      swallow = true;
      t.checkpoint();
      note.frame = next.from;
      if (note.range) note.range = { from: next.from, to: next.to };
      t.save();
      t.renderAll();
      t.toast(note.range ? "The note covers frames " + next.from + " to " + next.to + " now." : "The note is on frame " + next.from + " now.",
        false, t.undoAction);
    };
    event.preventDefault();
    document.body.classList.add("cf-range-dragging");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, true);
}

// Hold the middle mouse button anywhere on the timeline and drag to move along it (user 2026-11-26), the way
// editors and maps pan. Up and down moves the lanes when they are taller than the panel.
function bindPan() {
  const scroller = document.getElementById("tlScroll");
  if (!scroller || scroller.dataset.cfPan) return;
  scroller.dataset.cfPan = "1";
  scroller.addEventListener("pointerdown", (event) => {
    if (event.button !== 1) return;
    event.preventDefault();
    const x0 = event.clientX, y0 = event.clientY, left = scroller.scrollLeft, top = scroller.scrollTop;
    document.body.classList.add("cf-panning");
    const move = (ev) => {
      scroller.scrollLeft = left - (ev.clientX - x0);
      scroller.scrollTop = top - (ev.clientY - y0);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("cf-panning");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
  // The browser's own middle-click scrolling would fight the drag.
  scroller.addEventListener("mousedown", (event) => { if (event.button === 1) event.preventDefault(); });
  scroller.addEventListener("auxclick", (event) => { if (event.button === 1) event.preventDefault(); });
}

export function bind(get) {
  bindPan();
  if (document.getElementById("ruler") && !document.getElementById("ruler").dataset.cfNotes) {
    document.getElementById("ruler").dataset.cfNotes = "1";
    bindNotes(get);
  }
  const band = document.getElementById("range");
  const ruler = document.getElementById("ruler");
  if (!band || !ruler || band.dataset.cfRange) return;
  band.dataset.cfRange = "1";
  const part = (cls, title) => {
    const el = document.createElement("div");
    el.className = "cf-range-grip " + cls;
    el.title = title;
    band.append(el);
    return el;
  };
  const body = part("cf-range-move", "Drag to move the range. Double-click to clear it");
  const start = part("cf-range-a", "Drag to move where the range starts (I)");
  const end = part("cf-range-b", "Drag to move where the range ends (O)");
  // The grips cover only the ruler, so clips under the band stay clickable.
  const fit = () => band.style.setProperty("--cf-ruler", ruler.offsetHeight + "px");
  new ResizeObserver(fit).observe(ruler);
  fit();

  const drag = (which) => (event) => {
    const t = get();
    const range = t.state.range;
    if (!range || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const x0 = event.clientX, a0 = range.a, b0 = range.b, length = b0 - a0;
    const move = (ev) => {
      const d = Math.round((ev.clientX - x0) / t.state.zoom);
      if (which === "a") { t.setRange(Math.min(a0 + d, b0 - 1), b0); t.seek(t.state.range?.a ?? a0); }
      else if (which === "b") { t.setRange(a0, Math.max(b0 + d, a0 + 1)); t.seek(Math.max(0, (t.state.range?.b ?? b0) - 1)); }
      else { const a = Math.max(0, a0 + d); t.setRange(a, a + length); t.seek(t.state.range?.a ?? a); }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("cf-range-dragging");
    };
    document.body.classList.add("cf-range-dragging");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  start.addEventListener("pointerdown", drag("a"));
  end.addEventListener("pointerdown", drag("b"));
  body.addEventListener("pointerdown", drag("move"));
  body.addEventListener("dblclick", () => get().setRange(null, null));
}

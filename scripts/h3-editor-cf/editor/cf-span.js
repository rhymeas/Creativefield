// CreativeField: sketch a shot on the timeline (user 2026-11-26). Drag across an empty part of the picture lane, and
// a shot of that length appears there as the usual placeholder (1, 2, 3 seconds... in half seconds, at least 1).
// A bubble asks what happens, and whether to render a draft of it or make its first frame picture. A plain click
// still selects the gap, as before.

const STEP = 0.5, LEAST = 1, MOST = 20;

let bubble = null;
const close = () => { bubble?.remove(); bubble = null; document.removeEventListener("pointerdown", outside, true); };
function outside(event) { if (bubble && !bubble.contains(event.target)) close(); }

function ask(clip, anchor, t) {
  close();
  bubble = document.createElement("div");
  bubble.className = "cf-frame-bubble";
  const head = document.createElement("b");
  head.textContent = "New shot, " + clip.seconds + " s";
  const text = document.createElement("textarea");
  text.rows = 3;
  text.placeholder = "What happens";
  const row = document.createElement("div");
  row.className = "cf-frame-row";
  const draft = document.createElement("button");
  draft.className = "primary";
  draft.textContent = "Render draft";
  draft.title = "Render a draft of this shot (Ctrl+Enter)";
  const frame = document.createElement("button");
  frame.className = "quiet";
  frame.textContent = "Frame picture";
  frame.title = "Make the first frame of this shot first";
  row.append(draft, frame);
  bubble.append(head, text, row);
  document.body.append(bubble);
  const r = anchor.getBoundingClientRect(), width = 340;
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, r.left + r.width / 2 - width / 2));
  Object.assign(bubble.style, { width: width + "px", left: left + "px", bottom: window.innerHeight - r.top + 12 + "px" });
  bubble.style.setProperty("--arrow-x", Math.max(18, Math.min(width - 18, r.left + r.width / 2 - left)) + "px");   // the arrow points at the shot
  bubble.classList.add("above");
  text.focus();
  setTimeout(() => document.addEventListener("pointerdown", outside, true));
  const said = () => {
    const live = t.clipOf(clip.id);
    if (!live) return null;
    const words = text.value.trim();
    if (words && words !== live.action) { live.action = words; t.save(); }
    return live;
  };
  draft.addEventListener("click", () => {
    if (!text.value.trim()) return text.focus();
    const live = said();
    close();
    if (live) t.renderClip(live, "draft");
  });
  frame.addEventListener("click", () => {
    const live = said();
    close();
    if (!live) return;
    t.renderAll();
    const block = document.querySelector('.block[data-item="' + CSS.escape(t.state.item || "") + '"]') || anchor;
    t.frame.open(live, "first", block, t);
  });
  text.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) draft.click();
    if (event.key === "Escape") close();
  });
}

export function bind(get) {
  const lane = document.getElementById("laneV");
  if (!lane || lane.dataset.cfSpan) return;
  lane.dataset.cfSpan = "1";
  lane.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || (event.target !== lane && !event.target.classList.contains("gapmark"))) return;
    const t = get();
    if (t.state.project?.cf_picture_lock) return;   // cf-soundlock.js: the picture line is locked
    const box = lane.getBoundingClientRect();
    const frameAt = (x) => Math.max(0, (x - box.left) / t.state.zoom);
    const x0 = event.clientX, from = frameAt(x0);
    let ghost = null, span = null;
    const move = (ev) => {
      if (!ghost && Math.abs(ev.clientX - x0) < 6) return;
      const to = frameAt(ev.clientX);
      const a = Math.min(from, to);
      // A drag that reaches a clip selects clips (cf-timeline's marquee); only a drag over empty track sketches a shot
      // (user 2026-11-30: the marquee had also made a new shot).
      if (t.state.project.timeline.some((i) => i.start < Math.max(from, to) && t.itemEnd(i) > a)) {
        ghost?.remove();
        ghost = null;
        span = null;
        return;
      }
      const seconds = Math.min(MOST, Math.max(LEAST, Math.round(Math.abs(to - from) / t.FPS / STEP) * STEP));
      span = { start: Math.round(a), seconds };
      if (!ghost) {
        ghost = document.createElement("div");
        ghost.className = "cf-span-ghost";
        lane.append(ghost);
      }
      Object.assign(ghost.style, { left: a * t.state.zoom + "px", width: seconds * t.FPS * t.state.zoom + "px" });
      ghost.textContent = seconds + " s";
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      ghost?.remove();
      if (!span) return;
      t.checkpoint();
      const clip = { id: t.uid("c"), name: "Clip " + (t.state.project.clips.length + 1), action: "", camera: "", speaker: "", dialogue: "",
        sound: "", music: "", seconds: span.seconds, takes: [], active: null, cast: t.refs.allRefIds(t.state.project) };   // every reference starts selected
      t.state.project.clips.push(clip);
      const item = t.placeOnTimeline(clip, span.start);
      t.state.clip = clip.id;
      t.state.item = item.id;
      t.state.gap = null;
      t.state.tab = "shot";
      t.save();
      t.renderAll();
      const block = lane.querySelector('.block[data-item="' + CSS.escape(item.id) + '"]');
      block?.classList.add("cf-span-new");
      ask(clip, block || lane, t);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
}

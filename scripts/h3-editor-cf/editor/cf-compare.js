// CreativeField: before and after (user 2026-11-26,). Hold B, or hold the Before button, to see the clip's
// previous take at the same frame over the viewer; let go to see the new one again. The button only shows when the
// clip under the playhead has another take, so a fresh notes render can be checked against what it changed.

const FPS = 24;

// The take to compare with: the one before the shown take, or the one after it when the shown take is the first.
function otherTake(clip, take) {
  const takes = clip?.takes || [];
  const at = takes.indexOf(take);
  if (at < 0 || takes.length < 2) return null;
  return takes[at - 1] || takes[at + 1];
}

export function bind(get) {
  const screen = document.getElementById("screen");
  const note = document.getElementById("addNote");
  if (!screen || !note || document.getElementById("cfBefore")) return;
  const button = document.createElement("button");
  button.id = "cfBefore";
  button.className = "quiet note-button";
  button.textContent = "Before";
  button.title = "Hold to see the previous take at this frame (B)";
  button.hidden = true;
  note.before(button);

  const video = document.createElement("video");
  video.className = "cf-before";
  video.muted = true;
  video.playsInline = true;
  video.hidden = true;
  const label = document.createElement("div");
  label.className = "cf-before-label";
  label.hidden = true;
  screen.append(video, label);

  const target = () => {
    const t = get();
    const here = t.here();
    const other = here && otherTake(here.clip, here.take);
    return other ? { t, here, other } : null;
  };
  let held = false;
  const show = () => {
    const found = target();
    if (!found || held) return;
    held = true;
    const { t, here, other } = found;
    // Over the picture that shows now, at its place and size.
    const shown = screen.querySelector("video.show") || screen.querySelector("video");
    const box = screen.getBoundingClientRect(), r = shown.getBoundingClientRect();
    Object.assign(video.style, { left: r.left - box.left + "px", top: r.top - box.top + "px", width: r.width + "px", height: r.height + "px",
      objectFit: getComputedStyle(shown).objectFit });
    const src = t.viewUrl(other.file, other.subfolder);
    const seek = () => { video.currentTime = Math.min(other.frames - 1, here.frame) / FPS + 0.001; };
    if (video.dataset.src !== src) {
      video.dataset.src = src;
      video.src = src;
      video.addEventListener("loadedmetadata", seek, { once: true });
    } else seek();
    const takes = here.clip.takes;
    label.textContent = "Take " + (takes.indexOf(other) + 1) + " · before";
    video.hidden = label.hidden = false;
  };
  const hide = () => {
    held = false;
    video.hidden = label.hidden = true;
  };
  button.addEventListener("pointerdown", (event) => { event.preventDefault(); show(); });
  for (const name of ["pointerup", "pointerleave", "pointercancel"]) button.addEventListener(name, hide);
  const typing = (event) => event.target.closest?.("input, textarea, select, [contenteditable]");
  window.addEventListener("keydown", (event) => {
    if ((event.key === "b" || event.key === "B") && !event.ctrlKey && !event.metaKey && !event.altKey && !typing(event)) {
      event.preventDefault();
      if (!event.repeat) show();
    }
  });
  window.addEventListener("keyup", (event) => { if (event.key === "b" || event.key === "B") hide(); });
  window.addEventListener("blur", hide);
  // Only there when there is something to compare (DS rule 26): checked as the playhead or the takes change.
  setInterval(() => { if (!held) button.hidden = !target(); }, 400);
}

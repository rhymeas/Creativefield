// CreativeField: a loading line until the project is in (user 2026-11-30: "while the project loads, show a loading bar:
// it looks weird when everything loads bit by bit").
//   - The theme covers the page from its first paint (html:not(.cf-ready)) with the dark room and a thin running line.
//   - This takes the cover away once the project is drawn (its name, and its clips or an empty list) and the pictures of
//     the clip list and the timeline have arrived, at most 3 s after the drawing. The theme lifts the cover by itself
//     after 12 s in any case, so a project that never draws cannot hide the editor.
// States of the page: loading (covered) -> ready (shown); never back.

const html = typeof document !== "undefined" ? document.documentElement : null;   // null in the tests
const START = performance.now();
let drawnAt = 0;

/** Whether the editor has drawn the project. Pure on the page. */
export function drawn(doc = document) {
  const name = doc.getElementById("projectName")?.textContent.trim();
  const clips = doc.getElementById("clips");
  return Boolean(name && clips && (clips.querySelector(".clip") || clips.textContent.trim()));
}

function check() {
  if (html.classList.contains("cf-ready")) return;
  const now = performance.now();
  if (now - START > 12000) return ready();
  if (!drawn()) return setTimeout(check, 100);
  drawnAt ||= now;
  const pending = [...document.querySelectorAll("#clips img, #laneV img")].filter((image) => !image.complete);
  if (pending.length && now - drawnAt < 3000) return setTimeout(check, 100);
  ready();
}

function ready() {
  html.classList.add("cf-ready");
}

if (typeof document !== "undefined" && !globalThis.__cfLoading) {
  globalThis.__cfLoading = true;
  check();
}

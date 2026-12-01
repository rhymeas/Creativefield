// CreativeField: zoom and quality of the viewer (user 2026-11-30: "zoom through mouse wheel of the preview ... should
// be independent of [the timeline clips] and just zoom into it ... and keep the resolution at full scale ... if it is
// affecting the performance we could introduce playback and pause resolution ... a tiny menu at the bottom").
//   - The wheel over the viewer zooms everything the viewer shows (the cut, Picture 2, the VFX layer, a live render)
//     around the pointer, from fit (100 %) to 800 %. Dragging pans while zoomed; a double-click fits again.
//   - The videos always play at their own full size. The VFX layer's live preview is drawn at the chosen quality:
//     paused Full or Half, playing Full, Half or Quarter (Full paused and Half playing by default, kept per browser).
//   - A small chip at the lower right of the viewer shows the zoom and opens the menu with Fit and the two qualities.
// States: fit (zoom 1, no pan) <-> zoomed (zoom > 1, pan); quality is a setting, not a state.

const LAYERS = ["videoA", "videoB", "cfV2", "vfx", "preview", "motion"];
const MAX = 8, STEP = 1.15;
const KEY = "h3take.cf.view.quality";
const SCALE = { full: 1, half: 0.5, quarter: 0.25 };

let tools = null;
const view = { zoom: 1, x: 0, y: 0 };
let quality = { paused: "full", playing: "half" };
try { quality = { ...quality, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch (_) { /* defaults */ }

/** The zoom around a point s (pixels from the viewer's middle) from `from` to `to`: the picture under s stays put. */
export function zoomAt(from, to, s) {
  const z = Math.min(MAX, Math.max(1, to));
  if (z === 1) return { zoom: 1, x: 0, y: 0 };
  return { zoom: z, x: s.x - (z * (s.x - from.x)) / from.zoom, y: s.y - (z * (s.y - from.y)) / from.zoom };
}

/** How wide the VFX layer's live preview is drawn: the cut's full width at Full, less at Half and Quarter. */
export function previewWidth(full, playing, choice = quality) {
  const factor = SCALE[playing ? choice.playing : choice.paused] || 1;
  return Math.max(320, Math.min(full, Math.round(full * factor)));
}

const screen = () => document.getElementById("screen");

function apply() {
  const box = screen();
  if (!box) return;
  box.classList.toggle("cf-zoomed", view.zoom > 1);
  box.style.setProperty("--cf-z", String(view.zoom));
  box.style.setProperty("--cf-px", view.x + "px");
  box.style.setProperty("--cf-py", view.y + "px");
  for (const id of LAYERS) document.getElementById(id)?.classList.add("cf-view-layer");
  const chip = document.getElementById("cfViewChip");
  if (chip) chip.textContent = (view.zoom > 1 ? Math.round(view.zoom * 100) + " %" : "Fit") + " · " + label(quality.paused);
}

const label = (q) => ({ full: "Full", half: "Half", quarter: "Quarter" })[q] || "Full";

/** The editor's wheel handler over the viewer calls this (it already stopped the page from scrolling). */
export function wheel(event) {
  const box = screen().getBoundingClientRect();
  const s = { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 };
  Object.assign(view, zoomAt(view, view.zoom * (event.deltaY < 0 ? STEP : 1 / STEP), s));
  apply();
}

export function fit() {
  Object.assign(view, { zoom: 1, x: 0, y: 0 });
  apply();
}

function bindPan(box) {
  box.addEventListener("pointerdown", (event) => {
    if (view.zoom <= 1 || (event.button !== 0 && event.button !== 1)) return;
    if (event.target.closest?.("#noteLayer, #noteTools, .cf-view-menu, #cfViewChip, button, input, select")) return;
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY, px: view.x, py: view.y };
    box.classList.add("cf-panning");
    const move = (ev) => {
      view.x = start.px + ev.clientX - start.x;
      view.y = start.py + ev.clientY - start.y;
      apply();
    };
    const up = () => {
      box.classList.remove("cf-panning");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
  box.addEventListener("dblclick", (event) => {
    if (view.zoom > 1 && !event.target.closest?.("#noteLayer, #noteTools, .cf-view-menu, #cfViewChip")) fit();
  });
}

function menu(box) {
  if (document.getElementById("cfViewChip")) return;
  const chip = document.createElement("button");
  chip.id = "cfViewChip";
  chip.className = "cf-view-chip";
  chip.title = "Zoom and preview quality. Wheel over the picture to zoom, drag to move it, double-click to fit.";
  const panel = document.createElement("div");
  panel.className = "cf-view-menu";
  panel.hidden = true;
  const fitButton = document.createElement("button");
  fitButton.className = "quiet";
  fitButton.textContent = "Fit to the viewer";
  fitButton.addEventListener("click", () => { fit(); panel.hidden = true; });
  const pick = (title, key, options) => {
    const row = document.createElement("label");
    row.className = "cf-view-row";
    const name = document.createElement("span");
    name.textContent = title;
    const select = document.createElement("select");
    for (const value of options) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label(value);
      option.selected = quality[key] === value;
      select.append(option);
    }
    select.addEventListener("change", () => {
      quality = { ...quality, [key]: select.value };
      try { localStorage.setItem(KEY, JSON.stringify(quality)); } catch (_) { /* this visit only */ }
      apply();
      tools?.().redraw?.();
    });
    row.append(name, select);
    return row;
  };
  panel.append(fitButton, pick("Paused", "paused", ["full", "half"]), pick("Playing", "playing", ["full", "half", "quarter"]));
  chip.addEventListener("click", (event) => {
    event.stopPropagation();
    panel.hidden = !panel.hidden;
  });
  document.addEventListener("pointerdown", (event) => {
    if (!panel.hidden && !panel.contains(event.target) && event.target !== chip) panel.hidden = true;
  });
  box.append(chip, panel);
}

export function bind(toolsFn) {
  tools = toolsFn;
  const box = screen();
  if (!box || box.dataset.cfView) return;
  box.dataset.cfView = "1";
  bindPan(box);
  menu(box);
  apply();
}

export const settings = () => ({ ...quality });

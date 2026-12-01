// CreativeField: the shot's render controls sit on the play controls' line (user 2026-11-30: "the models and,
// important, the sound toggle and Render draft and Render final should be sticky ... on the same line as play and
// pause, so it is not so high ... play and pause must stay centred").
//   - The editor draws them as the right panel's footer (.inspector-foot: No sound, Render draft, Render final, and the
//     upscale model, detail and Upscale). Each footer it draws is moved, with its listeners, into a bar laid over the
//     play row: the upscale controls at its left edge, sound and render at its right edge, play and pause in the
//     middle as before. In a narrow viewer the bar goes below the play controls instead of covering them (theme).
//   - The No sound tick shows as a switch with a speaker: "Sound", or "No sound" when it is ticked. The tick itself
//     stays, so the editor reads and sets it as before.
//   - When the panel is drawn without a footer (Project, Timeline, nothing chosen), the bar empties.
// States of the bar: empty -> the chosen shot's controls -> empty again.

let bar = null;

const SPEAKER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path class="wave" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/><path class="cross" d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';

function holder() {
  if (bar?.isConnected) return bar;
  const transport = document.querySelector(".stage > .transport");
  if (!transport) return null;
  bar = document.createElement("div");
  bar.id = "cfRenderBar";
  bar.className = "cf-renderbar";
  transport.append(bar);
  return bar;
}

/** The No sound tick as a switch: its words and icon follow the tick. */
function soundSwitch(foot) {
  const label = foot.querySelector(".cf-nosound");
  const tick = label?.querySelector("input[type=checkbox]");
  if (!tick || label.classList.contains("cf-sound-switch")) return;
  label.classList.add("cf-sound-switch");
  const words = label.querySelector("span") || label.appendChild(document.createElement("span"));
  const icon = document.createElement("i");
  icon.className = "cf-sound-icon";
  icon.innerHTML = SPEAKER;
  label.insertBefore(icon, words);
  const show = () => {
    label.classList.toggle("off", tick.checked);
    words.textContent = tick.checked ? "No sound" : "Sound";
    label.title = tick.checked ? "Renders without sound. Click to render with sound" : "Renders with sound. Click for a silent clip";
  };
  tick.addEventListener("change", show);
  show();
}

/** Over the play row when its groups clear the play controls, else on a line of its own below them. */
function fit() {
  if (!bar?.isConnected || bar.hidden) return;
  bar.classList.remove("stacked");
  const play = [...bar.parentElement.children].filter((el) => el !== bar).map((el) => el.getBoundingClientRect()).filter((r) => r.width);
  if (!play.length) return;
  const left = Math.min(...play.map((r) => r.left)) - 12, right = Math.max(...play.map((r) => r.right)) + 12;
  const parts = [...bar.querySelectorAll(".inspector-foot > *")].map((el) => el.getBoundingClientRect()).filter((r) => r.width);
  if (parts.some((r) => r.left < right && r.right > left)) bar.classList.add("stacked");
}

function move() {
  const body = document.getElementById("inspBody");
  const into = holder();
  if (!body || !into) return;
  const foot = body.querySelector(":scope > .inspector-foot");
  if (foot) {
    soundSwitch(foot);
    into.replaceChildren(foot);
  } else into.replaceChildren();
  into.hidden = !into.firstChild;
  fit();
}

if (typeof document !== "undefined" && !globalThis.__cfRenderBar) {
  globalThis.__cfRenderBar = true;
  // The panel's body is redrawn whole; a footer in it is new.
  const watch = () => {
    const body = document.getElementById("inspBody");
    if (!body) return setTimeout(watch, 200);
    // A redraw adds the panel's own elements. Taking the footer out (move itself) only removes one, and the side boxes
    // put between the sections (cf-dock.js) are not a redraw either: neither changes anything here.
    const box = (n) => n.nodeType === 1 && (n.classList.contains("cf-card") || n.classList.contains("cf-group"));
    new MutationObserver((records) => {
      if (records.some((r) => [...r.addedNodes].some((n) => !box(n)))) move();
    }).observe(body, { childList: true });
    move();
    const row = document.querySelector(".stage > .transport");
    if (row) new ResizeObserver(fit).observe(row.parentElement);   // a wider or narrower viewer measures again
  };
  watch();
}

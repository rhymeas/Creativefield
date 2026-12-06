// CreativeField: the shot's render controls in the right panel's sticky footer.
//   - 2026-11-30 to 2026-12-05 they sat on the play row; user 2026-12-05: "move the render button to the right, sticky
//     where the right side panel sits". The editor keeps .inspector-foot sticky at the panel's bottom.
//   - User 2026-12-05: "bring Sound, 4K and Upscale into one setting that sits where Sound sits now; it opens a small
//     popup with an arrow pointing at it with these settings in it, so the render buttons can get a little bigger, with
//     'Clip:' before them". The footer the editor draws (.inspector-foot: .actions with No sound, Render draft, Render
//     final, then .upscale-row with the upscaler, detail and Upscale 2x) is rearranged, its elements moved with their
//     listeners, so the editor reads and drives them as before:
//       row:   [settings]  Clip:  [Render draft] [Render final]
//       popup: Sound switch, upscaler, detail, Upscale 2x (the upscale row exists for finals only)
//   - The No sound tick shows as a switch with a speaker: "Sound", or "No sound" when it is ticked. The settings
//     button shows the crossed speaker while No sound is set, so a silent render is never a surprise.
// Popup states: closed -> open (settings click) -> closed (settings click, Escape, a click outside). The panel is
// redrawn whole and often; an open popup opens again in the new footer.

const SPEAKER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path class="wave" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/><path class="cross" d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';
const SLIDERS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>';

let popupOpen = false;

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
    foot.querySelector(".cf-clip-settings")?.classList.toggle("silent", tick.checked);
  };
  tick.addEventListener("change", show);
  show();
}

function setOpen(foot, open) {
  popupOpen = open;
  const popup = foot.querySelector(".cf-clip-popup");
  const button = foot.querySelector(".cf-clip-settings");
  if (!popup || !button) return;
  popup.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  button.classList.toggle("on", open);
}

/** Settings button and popup, and "Clip:" before the render buttons. Runs once per footer the editor draws. */
function arrange(foot) {
  if (foot.dataset.cfArranged) return;
  const row = foot.querySelector(":scope > .actions:not(.upscale-row)");
  const sound = foot.querySelector(".cf-nosound");
  if (!row || !sound) return;
  foot.dataset.cfArranged = "1";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "quiet cf-clip-settings";
  button.title = "Sound and upscale for this clip";
  button.setAttribute("aria-label", "Clip settings: sound and upscale");
  button.setAttribute("aria-haspopup", "dialog");
  button.innerHTML = '<i class="cf-settings-icon">' + SLIDERS + '</i><i class="cf-silent-icon">' + SPEAKER + "</i>";
  const popup = document.createElement("div");
  popup.className = "cf-clip-popup";
  popup.setAttribute("role", "dialog");
  popup.setAttribute("aria-label", "Clip settings");
  popup.hidden = true;
  popup.append(sound);
  const upscale = foot.querySelector(":scope > .upscale-row");
  if (upscale) popup.append(upscale);
  const label = document.createElement("span");
  label.className = "cf-foot-label";
  label.textContent = "Clip:";
  row.prepend(button, label);
  foot.append(popup);
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    setOpen(foot, popup.hidden);
  });
  popup.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.stopPropagation(); setOpen(foot, false); button.focus(); }
  });
  soundSwitch(foot);
  setOpen(foot, popupOpen);
}

function dress() {
  const foot = document.querySelector("#inspBody > .inspector-foot");
  if (foot) arrange(foot);
}

if (typeof document !== "undefined" && !globalThis.__cfRenderBar) {
  globalThis.__cfRenderBar = true;
  // The panel's body is redrawn whole; a footer in it is new.
  const watch = () => {
    const body = document.getElementById("inspBody");
    if (!body) return setTimeout(watch, 200);
    new MutationObserver(dress).observe(body, { childList: true });
    dress();
  };
  watch();
  // A click outside the popup, or anywhere once the panel shows no footer, closes it.
  document.addEventListener("pointerdown", (event) => {
    const foot = document.querySelector("#inspBody > .inspector-foot");
    if (!popupOpen || event.target.closest?.(".cf-clip-popup, .cf-clip-settings")) return;
    if (foot) setOpen(foot, false);
    else popupOpen = false;
  }, true);
}

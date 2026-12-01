// CreativeField: the project's colour card (user 2026-11-27). The same words as cf_colour.py (test_cf_colour.py keeps
// them equal): five dials and one of five ways of using colour, written into every still's and shot's look, and
// Finish takes its values from the same card. Colour words are read literally by the models, so the card writes the
// result, never a light source or a camera or film-stock name. The light comes first, as in every module of the source
// (user 2026-11-28, SH066/SH067 A/B); an accent is written only where two colours clash ("small warm amber points"
// drew a glowing amber eye in SH067).

import { lightButton } from "./cf-describe.js";

export const APPROACHES = { one: "One colour rules", clash: "Two colours clash", story: "Colour follows the story", natural: "Natural light", contrast: "Contrast and texture" };
export const DIALS = {
  saturation: ["low", "medium", "high"],
  contrast: ["low", "medium", "high"],
  black: ["deep", "clean", "lifted", "faded"],
  highlights: ["soft", "glow", "crisp"],
};
export const DEFAULT = { approach: "natural", light: "", main: "true natural colours", accent: "", saturation: "medium", contrast: "medium", black: "lifted", highlights: "soft" };
const FIELDS = ["approach", "light", "main", "accent", ...Object.keys(DIALS)];
const TEXT = { light: 240, main: 80, accent: 80 };   // free words and their longest length
const squash = (text, most = 80) => String(text || "").split(/\s+/).filter(Boolean).join(" ").slice(0, most);
const capital = (text) => text.slice(0, 1).toUpperCase() + text.slice(1);

export function clean(card) {
  card = card && typeof card === "object" ? card : {};
  const out = {};
  for (const key of FIELDS) {
    let value = key in card ? card[key] : DEFAULT[key];
    if (key === "approach" && !(value in APPROACHES)) value = DEFAULT.approach;
    else if (key in DIALS && !DIALS[key].includes(value)) value = DEFAULT[key];
    else if (key in TEXT) value = squash(value, TEXT[key]);
    out[key] = value;
  }
  return out;
}

// A shot that starts on a first frame takes its light and colour from it; only the dials are written (cf_colour.py).
export function fromFrame(clip) {
  const beat = clip?.cf_colour && typeof clip.cf_colour === "object" ? clip.cf_colour : {};
  return Boolean(clip?.first?.file) && beat.frame !== false;
}

export function cardOf(project, clip = null) {
  if (!project?.cf_colour || typeof project.cf_colour !== "object" || project.cf_colour_off) return null;
  const card = clean(project.cf_colour);
  if (fromFrame(clip)) return { ...card, frame: true };
  const beat = clip?.cf_colour && typeof clip.cf_colour === "object" ? clip.cf_colour : {};
  for (const key of Object.keys(TEXT)) if (squash(beat[key], TEXT[key])) card[key] = squash(beat[key], TEXT[key]);
  return card;
}

export function words(card) {
  const main = card.main || "true natural colours", accent = card.accent;
  let lead = {
    one: "One colour rules the frame: " + main + "; every other colour is muted toward grey, and depth comes from lighter and darker tones of it; skin stays natural.",
    clash: capital(main) + " dominates the frame" + (accent ? "; " + accent + " meets it only in a few key places, never half and half" : "") + "; skin stays natural.",
    story: "The colour of this moment is " + main + "; every other colour is held back; skin stays natural.",
    natural: "Natural light as it is: " + main + "; colours stay true and nothing is tinted.",
    contrast: "Few colours, mostly " + main + "; the picture lives from many steps of light and dark and from its texture; skin stays natural.",
  }[card.approach];
  const light = card.frame ? "" : card.light || "";
  return [...(light ? ["The only light: " + light.replace(/\.$/, "") + "."] : []), ...(card.frame ? [] : [lead]),
    { low: "Low saturation, muted colours.", medium: "Moderate saturation.", high: card.frame ? "Rich saturated colours." : "Only " + main + " is saturated." }[card.saturation],
    { low: "Low contrast, soft transitions.", medium: "Medium contrast.", high: "Strong contrast between light and dark." }[card.contrast],
    { deep: "Deep blacks, shadows keep their detail.", clean: "Clean blacks, shadows keep their detail.",
      lifted: "Blacks slightly lifted, shadows soft with detail, never crushed.", faded: "Faded blacks, shadows greyish like old film." }[card.black],
    { soft: "Highlights roll off softly, no clipped white.", glow: "Light sources bloom with a gentle glow.", crisp: "Crisp highlights, nothing clipped." }[card.highlights],
    "Fine film grain. Real film photography texture."].join(" ");
}

// The project's style with its colour card for this clip, as every prompt's look takes it.
export function style(project, clip = null) {
  const base = String(project?.style || "").trim().replace(/[.,]+$/, "");
  const card = cardOf(project, clip);
  if (!card) return base;
  return (base ? base + ". " : "") + words(card).replace(/\.$/, "");
}

// ---- the Look section's card ---------------------------------------------------------------------------------------
const LABELS = { saturation: "Saturation", contrast: "Contrast", black: "Black level", highlights: "Highlights" };

function chips(options, chosen, pick) {
  const row = document.createElement("div");
  row.className = "cf-frame-models cf-colour-chips";
  for (const [value, title] of options) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "quiet";
    chip.textContent = title;
    chip.setAttribute("aria-pressed", String(value === chosen));
    chip.addEventListener("click", () => pick(value));
    row.append(chip);
  }
  return row;
}

// A stepped slider (user 2026-11-30: "these settings should be sliders"): the steps in order under a range input; drag
// it or click a name. The choice is written when the slider is let go (writing draws the panel again).
export function steps(options, chosen, pick, label = "") {
  const box = document.createElement("div");
  box.className = "cf-steps";
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = "0";
  slider.max = String(options.length - 1);
  slider.step = "1";
  slider.value = String(Math.max(0, options.findIndex(([value]) => value === chosen)));
  if (label) slider.setAttribute("aria-label", label);
  const names = document.createElement("div");
  names.className = "cf-steps-names";
  const show = () => {
    const at = Number(slider.value);
    slider.setAttribute("aria-valuetext", options[at][1]);
    [...names.children].forEach((name, i) => name.classList.toggle("on", i === at));
  };
  options.forEach(([value, title], i) => {
    const name = document.createElement("button");
    name.type = "button";
    name.textContent = title;
    name.addEventListener("click", () => { slider.value = String(i); show(); pick(value); });
    names.append(name);
  });
  slider.addEventListener("input", show);
  slider.addEventListener("change", () => pick(options[Number(slider.value)][0]));
  show();
  box.append(slider, names);
  return box;
}

// area: long words grow to a few lines, as the editor's Style field does (rule 25), instead of being cut off.
// t, for a Light field: "From a picture" sits at the right of its label (cf-describe.js) and writes into it.
function input(label, value, placeholder, onInput, area = false, t = null) {
  const wrap = document.createElement("label");
  wrap.className = "field";
  const title = document.createElement("span");
  title.textContent = label;
  const box = document.createElement(area ? "textarea" : "input");
  if (area) box.rows = 3;
  else box.type = "text";
  box.value = value || "";
  box.placeholder = placeholder;
  box.addEventListener("input", () => onInput(box.value));
  if (t) {
    title.classList.add("label-row");
    title.append(lightButton(t, (words) => { box.value = words; onInput(words); }));
  }
  wrap.append(title, box);
  return wrap;
}

// A checkbox in the editor's own markup (the label.check of No sound).
function check(label, checked, onChange) {
  const wrap = document.createElement("label");
  wrap.className = "check cf-colour-check";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = checked;
  box.addEventListener("change", () => onChange(box.checked));
  const word = document.createElement("span");
  word.textContent = label;
  wrap.append(box, word);
  return wrap;
}

// A short line saying where a shot's look comes from (L3 meta), with a way to change it there.
function source(words, action = null) {
  const line = document.createElement("p");
  line.className = "cf-colour-source";
  line.append(words);
  if (action) {
    const go = document.createElement("button");
    go.type = "button";
    go.className = "label-tool";
    go.textContent = action.label;
    go.addEventListener("click", (event) => { event.preventDefault(); action.run(); });
    line.append(" ", go);
  }
  return line;
}

// t: the editor's toolbox. Returns the card's rows for the Look section; the card is on once a value is chosen.
export function section(t) {
  const project = t.state.project;
  const card = clean(project.cf_colour || DEFAULT);
  const preview = document.createElement("p");
  preview.className = "cf-colour-preview";
  const set = (key, value, redraw = true) => {
    t.checkpoint();
    project.cf_colour = clean({ ...card, ...(project.cf_colour || {}), [key]: value });
    Object.assign(card, project.cf_colour);
    preview.textContent = words(card);
    t.save();
    if (redraw) t.renderAll();
  };
  const title = document.createElement("span");
  title.className = "cf-colour-title";
  title.textContent = "Colour card";
  // The card can be switched off for every shot; its values stay for when it comes back (user 2026-11-28).
  const on = check("Use the colour card in every shot", !project.cf_colour_off, (value) => {
    t.checkpoint();
    if (value) delete project.cf_colour_off;
    else project.cf_colour_off = true;
    t.save();
    t.renderAll();
  });
  if (project.cf_colour_off) return [title, on, source("Shots take their light and colour from their words and first frames.")];
  const rows = [title, on,
    chips(Object.entries(APPROACHES), card.approach, (v) => set("approach", v)),
    input("Light", card.light, "overcast storm light at dusk, no sun", (v) => set("light", v, false), true, t),
    input("Main colour", card.main, "cold slate blue", (v) => set("main", v, false)),
    // Only two clashing colours read an accent (rule 26: show only what works here).
    ...(card.approach === "clash" ? [input("Second colour", card.accent, "deep green", (v) => set("accent", v, false))] : [])];
  for (const [key, values] of Object.entries(DIALS)) {
    const label = document.createElement("span");
    label.className = "cf-colour-label";
    label.textContent = LABELS[key];
    rows.push(label, steps(values.map((v) => [v, v[0].toUpperCase() + v.slice(1)]), card[key], (v) => set(key, v), LABELS[key]));
  }
  preview.textContent = project.cf_colour ? words(card) : "Choose a value to give every shot and Finish this look.";
  rows.push(preview);
  return rows;
}

// The colour of one shot where the story turns (the colour script): a main colour and accent over the project's.
// A shot with a first frame takes its light and colour from that picture (a checkbox, on by default); otherwise its
// fields say that the project's card fills them and lead to it (user 2026-11-28: the grey card words looked like the
// shot's own and nothing said where they came from).
export function beatField(clip, t) {
  const project = t.state.project;
  if (!project.cf_colour || project.cf_colour_off) return [];
  const card = cardOf(project);
  const beat = () => (clip.cf_colour && typeof clip.cf_colour === "object" ? clip.cf_colour : {});
  const store = (next) => {
    if (!next.light && !next.main && !next.accent && next.frame !== false) delete clip.cf_colour;
    else clip.cf_colour = next;
  };
  const toProject = { label: "Change", run: () => { t.state.tab = "project"; t.renderAll(); } };
  const rows = [];
  if (clip.first?.file) {
    rows.push(check("Light and colour from the first frame", fromFrame(clip), (value) => {
      t.checkpoint();
      const next = { ...beat() };
      if (value) delete next.frame;
      else next.frame = false;
      store(next);
      t.save();
      t.renderAll();
    }));
    if (fromFrame(clip)) return [...rows, source("The colour card adds only its saturation, contrast, black level and highlights.", toProject)];
  }
  rows.push(source("Empty fields use the project's colour card.", toProject));
  const wrap = document.createElement("div");
  wrap.className = "two cf-colour-beat";
  const set = (key, value) => {
    t.checkpoint();
    store({ ...beat(), [key]: squash(value, TEXT[key]) });
    t.save();
  };
  // The light on its own row: its label carries "From a picture" (cf-describe.js).
  rows.push(input("Light in this shot", beat().light, card.light || "the film's light", (v) => set("light", v), true, t), wrap);
  wrap.append(input("Colour of this shot", beat().main, card.main, (v) => set("main", v)),
    ...(card.approach === "clash" ? [input("Second colour here", beat().accent, card.accent || "none", (v) => set("accent", v))] : []));
  return rows;
}

// CreativeField: describe the light of a picture, right where the light is written (user 2026-11-28: "why should I
// leave the editor for ChatGPT just to get the light of a picture described?"). A small "From a picture" button
// beside a Light field opens the frame bubble with the picture box (cf-imagebox.js): a project reference, or a
// picture pasted or dropped. The local language model that sees pictures (cf-vision.js) writes the light only, in
// the colour card's words: where it comes from, its direction and quality, its colour and how the shadows fall.
// The words replace the field; Ctrl+Z brings the old ones back.

import * as problem from "./cf-problem.js";
import { askPicture } from "./cf-vision.js";
import { refPicker, acceptPictures } from "./cf-imagebox.js";
import { openBubble } from "./cf-frame.js";

export const LIGHT_SYSTEM = "You are a director of photography. You describe only the light of a picture, for a film's colour card."
  + " Say where the light comes from, its direction, whether it is hard or soft, its colour, and how the shadows fall."
  + " Name light sources only: never the place, its objects or who the people are (say faces or the figure), and no camera, lens or film names."
  + " Begin with the light itself, for example: Hard white floodlights from high above, a cold blue glow from the screen behind, crisp shadows at the feet."
  + " Never begin with 'The scene' or 'The image'. At most 25 words in one or two short sentences, plain words, no list, no quotes.";

const WHO = String.raw`\b(?:the|a|an)\s+(?:(?:young|old|older|elderly|middle-aged|little)\s+)?(?:woman|man|girl|boy|lady|gentleman|child|person|captain|sailor)`;
const PERSON_S = new RegExp(WHO + String.raw`['’]s\b`, "gi");
const PERSON = new RegExp(WHO + String.raw`\b`, "gi");

// The model's words as one line of at most most characters, ending on a whole word or sentence.
export function cleanLight(text, most = 240) {
  let words = String(text || "").replace(/<think>[\s\S]*?<\/think>/g, "").replace(/^[\s"'*-]*(light|answer)\s*:\s*/i, "")
    .replace(/["*_#]/g, "").split(/\s+/).filter(Boolean).join(" ").trim();
  // Who the people are stays out (the 9B model still wrote "the older woman's face", 2026-11-28): only the light on them.
  words = words.replace(PERSON_S, "the").replace(PERSON, "the figure");
  if (words.length <= most) return !words || /[.!?]$/.test(words) ? words : words + ".";
  // A whole sentence, else up to the last comma (a whole clause), else whole words; it always ends with a full stop.
  const cut = words.slice(0, most + 1);
  const stop = cut.lastIndexOf(". ");
  if (stop > 30) return cut.slice(0, stop + 1);
  // A clause ends at a comma before "-ing", "with", "and", "while" or "as"; a comma between two adjectives ("a dim,
  // cool cast") does not (seen 2026-11-28: "... with a dim.").
  const clauses = [...cut.matchAll(/, (?=\w+ing\b|with\b|and\b|while\b|as\b)/g)].map((m) => m.index).filter((i) => i > 30);
  const end = clauses.length ? clauses[clauses.length - 1] : cut.slice(0, most).lastIndexOf(" ");
  return cut.slice(0, end).replace(/[,;:\s]+$/, "").replace(/\s+(and|with|the|a|an|of|on|in|to|from|by)$/i, "") + ".";
}

// t: the editor's toolbox. put(words): writes the words into the field (with its own undo checkpoint).
export function lightButton(t, put) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "label-tool";
  button.textContent = "From a picture";
  button.title = "Pick, paste or drop a picture; the language model describes its light";
  button.addEventListener("click", (event) => { event.preventDefault(); open(button, t, put); });
  return button;
}

function open(anchor, t, put) {
  const head = document.createElement("b");
  head.textContent = "Describe the light of a picture";
  const picker = refPicker(t, { limit: 1 });
  const go = document.createElement("button");
  go.className = "primary";
  go.textContent = "Describe the light";
  const row = document.createElement("div");
  row.className = "cf-frame-row";
  row.append(go);
  const status = document.createElement("div");
  status.className = "cf-frame-status";
  status.append(document.createElement("i"), document.createElement("span"));
  const { element, close } = openBubble(anchor, [head, picker, row, status]);
  acceptPictures(element, picker);
  element.addEventListener("keydown", (event) => { if (event.key === "Escape" && !element.dataset.busy) close(); });

  go.addEventListener("click", async () => {
    const chosen = picker.selected()[0];
    if (!chosen) return problem.needs("No picture yet", "Pick a reference, or paste or drop a picture, first.", { at: go });
    element.dataset.busy = "1";
    go.disabled = true;
    picker.lock(true);
    element.classList.add("working");
    status.lastChild.textContent = "Looking at " + chosen.name;
    const folder = t.state.folder;
    try {
      const asset = chosen.blob ? await t.upload(new File([chosen.blob], "light-" + Date.now() + ".png", { type: chosen.blob.type || "image/png" }))
        : { file: chosen.file, subfolder: chosen.subfolder || "" };
      const words = cleanLight(await askPicture(asset, LIGHT_SYSTEM, "Describe the light in this picture.", 160));
      if (!words) throw new Error("The language model gave no answer. Try again in a moment.");
      if (folder !== t.state.folder) throw problem.behind("The light was not written in");
      put(words);
      delete element.dataset.busy;
      close();
      t.toast("The light of " + chosen.name + " is written in. Ctrl+Z brings the old words back.", false, t.undoAction);
    } catch (error) {
      delete element.dataset.busy;
      go.disabled = false;
      picker.lock(false);
      element.classList.remove("working");
      status.lastChild.textContent = "";
      problem.failed("The light was not described", error, { at: status, retry: () => go.click() });
    }
  });
}

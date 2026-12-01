// CreativeField: generate a reference from words (user 2026-11-26, found while making "The Last Train" in the
// editor: a new story has no pictures yet, and References only took dropped files). References > Add > Generate
// reference opens a bubble: a name, what it looks like, its kind and a model. The picture joins the project's
// references like a dropped picture: selected in every shot not rendered yet, and packed into the project's RefPack.
//
// A person is drawn as a character sheet and a place as a location plate, the standard of "The Last Crossing"
// (user 2026-11-27, from the character-sheets and location-plates methods): one 16:9 sheet with a 3/4 headshot, a
// 3/4 full body and a back view on grey paper in flat light; an empty plate from the camera's position with a named
// light over the action, colour 60-30-10 and three planes. Both at 6 MP; no text anywhere.
import { refPicker, acceptPictures } from "./cf-imagebox.js";  // CreativeField: paste, drop and choose references

export function characterSheet(looks) {
  return "Character reference sheet, one 16:9 photograph made of three panels side by side on one continuous mid-grey seamless paper backdrop, no borders, no gutters, no labels.\n\n"
    + "THE PERSON: " + looks + "\n"
    + "LEFT PANEL: 3/4 headshot of this person, head turned about 35 degrees to camera, head and shoulders filling the panel from just above the hair to mid-chest, neutral expression, mouth closed.\n"
    + "CENTRE PANEL: the same person, full body head to toe at the same 3/4 turn, standing relaxed, arms at the sides, hands visible, both feet flat on the floor with a soft contact shadow.\n"
    + "RIGHT PANEL: the same person, full body from directly behind at the same scale, showing the back of the head, hair and the back of the wardrobe.\n\n"
    + "SKIN AND DETAIL: age-true skin with visible pores and one or two specific small imperfections, real fabric creases at elbows and knees; hoods, collars and straps lie as stiff real material.\n"
    + "LIGHT: flat, soft, even frontal light with fill, identical in all three panels, no directional key, no rim light, no coloured light.\n"
    + "CAMERA: real full-frame photograph, 85mm for the headshot and 50mm for the full-body panels, chest height, sharp focus, natural colour. Photographed, not generated: real camera, real materials, no CGI, no AI smoothness.\n\n"
    + "Avoid: text, logos, name tags, labels or numbers anywhere; panel borders; smiling or posed expressions; beauty retouching or poreless skin; props other than those described; dramatic or coloured lighting; cropped feet; different scale between the centre and right panels.";
}

export function locationPlate(looks) {
  return "Empty location, photographed as a real film set from the exact camera position of the shot, eye level, 32mm, looking across the place to where the action happens: " + looks + "\n\n"
    + "ACTION ZONE: clear floor space where the characters will stand, lit directly by a named practical light source above or in front of it.\n"
    + "LIGHT: every source is physical and in or just outside the frame; corners and the background fall to real darkness; no unmotivated glow or haze.\n"
    + "COLOUR (60-30-10): a dominant colour from the walls, floor and shadows, a secondary colour from furniture and materials, and only a small accent near the action, left free for the characters' wardrobe; every colour comes from an object or a light.\n"
    + "PLANES: a soft dark framing element in the foreground, the lit action zone in the midground, the room's details in the background, slightly softer and less saturated.\n"
    + "WEAR: specific signs of use where hands and feet go.\n"
    // User 2026-11-27: a calm fjord plate under a storm script made the storm shot calm; the plate wins over the words.
    + "WEATHER: the weather of the place shows physically in the picture: in a storm breaking waves, foam streaks, spray and rain squalls; in rain wet surfaces and drops on glass; never calm, glassy water under a stormy sky.\n"
    + "CAMERA: real cinema camera, natural exposure, subtle film grain. Photographed, not generated: real camera, real materials, no CGI, no AI smoothness.\n\n"
    + "Avoid: people, hands or silhouettes; readable text, signs, logos or brand names; fine repeating patterns across large areas; lifted shadows or even, flat exposure; unexplained coloured light or glow; a dark action zone; mirrors reflecting a camera or crew.";
}

// A prop or vehicle is drawn as a three-view sheet (user 2026-11-27, "the boat changes": with no picture of the ferry
// from outside, every wide shot invented its own ship). One view is not enough for a thing seen from several sides.
export function propSheet(looks) {
  return "Object reference sheet, one 16:9 photograph made of three panels side by side, no borders, no gutters, no labels.\n\n"
    + "THE OBJECT: " + looks + "\n"
    + "LEFT PANEL: the whole object from a 3/4 front view, slightly above.\n"
    + "CENTRE PANEL: the same object, full side view at the same scale.\n"
    + "RIGHT PANEL: the same object from a 3/4 back view at the same scale.\n\n"
    + "SETTING: a small thing stands on plain light grey seamless paper; a vehicle or vessel stands in its element (a boat on calm grey water, a car on an empty grey road) with nothing else around it.\n"
    + "LIGHT: flat, soft, even overcast light, identical in all three panels, no coloured light; its own lamps and windows are off.\n"
    + "CAMERA: real photograph, sharp focus over the whole object, natural colour. Photographed, not generated: real materials, no CGI, no toy or model look.\n\n"
    + "Avoid: text, names, logos or numbers anywhere; people; other objects or vehicles; a different design between the panels.";
}

// [id, title, what the words ask for, how the words become the picture's prompt]
const KINDS = [
  ["person", "Person", "Age, build, hair, face details, exact clothes and their colours", characterSheet],
  ["location", "Place", "The place, its era and wear, where the action happens and the lamp over it, its colours", locationPlate],
  ["item", "Prop", "What it is, its size, material and colour", propSheet],
  ["outfit", "Outfit", "The garments, their exact colours and material", (looks) => looks + ". The outfit alone on an invisible mannequin, front view, plain light grey seamless background, no text."],
  ["style", "Look", "The light, the palette and the film stock", (looks) => looks + ". A film still that shows this look and light, no text."],
];
const MODELS = [["h3", "H3 Image"], ["klein", "FLUX 3 Klein"], ["qwen", "Qwen Image 2.1"]];

/** The words a reference of this kind is drawn from (the viewer's New draws with them too, cf-viewertools.js);
 *  an unknown kind, such as a frame, takes the words as they are. Pure. */
export function wordsFor(kind, looks) {
  const found = KINDS.find(([id]) => id === kind);
  return found ? found[3](looks) : String(looks || "");
}

let bubble = null;
const close = () => { bubble?.remove(); bubble = null; document.removeEventListener("pointerdown", outside, true); };
function outside(event) { if (bubble && !bubble.contains(event.target) && !bubble.dataset.busy) close(); }

function chipRow(rows, chosen, pick) {
  const row = document.createElement("div");
  row.className = "cf-frame-models";
  const buttons = rows.map(([id, title]) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "quiet";
    chip.textContent = title;
    chip.addEventListener("click", () => { for (const [, b] of buttons) b.setAttribute("aria-pressed", "false"); chip.setAttribute("aria-pressed", "true"); pick(id); });
    chip.setAttribute("aria-pressed", String(id === chosen));
    row.append(chip);
    return [id, chip];
  });
  row.lock = (on) => { for (const [, b] of buttons) b.disabled = on; };
  return row;
}

export function open(anchor, t) {
  close();
  let kind = "person", model = "h3";
  try { model = localStorage.getItem("cf.frame.model") || "h3"; } catch (_) {}
  bubble = document.createElement("div");
  bubble.className = "cf-frame-bubble";
  const head = document.createElement("b");
  head.textContent = "Generate reference";
  const name = document.createElement("input");
  name.placeholder = "Name, for example Lina";
  name.className = "cf-refgen-name";
  const text = document.createElement("textarea");
  text.rows = 4;
  text.placeholder = KINDS[0][2];
  const kinds = chipRow(KINDS.map(([id, title]) => [id, title]), kind, (id) => { kind = id; text.placeholder = KINDS.find(([k]) => k === id)[2]; });
  const models = chipRow(MODELS, model, (id) => { model = id; try { localStorage.setItem("cf.frame.model", id); } catch (_) {} });
  const go = document.createElement("button");
  go.className = "primary";
  go.textContent = "Generate";
  const row = document.createElement("div");
  row.className = "cf-frame-row";
  row.append(go);
  const status = document.createElement("div");
  status.className = "cf-frame-status";
  const bar = document.createElement("i");
  status.append(bar, document.createElement("span"));
  // The same references box as First frame (user 2026-11-27): project references and ref packs to choose, pictures
  // pasted or dropped on it; nothing is on at first, so a new reference is drawn from its words unless asked.
  const picker = refPicker(t);
  bubble.append(head, name, text, picker, kinds, models, row, status);
  acceptPictures(bubble, picker);
  document.body.append(bubble);
  const r = anchor.getBoundingClientRect(), width = 360;
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, r.left + r.width / 2 - width / 2));
  const below = r.bottom + 12 + 380 < window.innerHeight;
  Object.assign(bubble.style, { width: width + "px", left: left + "px", top: below ? r.bottom + 12 + "px" : "", bottom: below ? "" : window.innerHeight - r.top + 12 + "px" });
  bubble.classList.toggle("above", !below);
  bubble.style.setProperty("--arrow-x", Math.max(18, Math.min(width - 18, r.left + r.width / 2 - left)) + "px");
  name.focus();
  setTimeout(() => document.addEventListener("pointerdown", outside, true));
  bubble.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) go.click();
    if (event.key === "Escape" && !bubble?.dataset.busy) close();
  });
  const say = (words, share = null) => {
    status.lastChild.textContent = words;
    bubble.classList.add("working");
    bar.style.width = share === null ? "" : Math.round(share * 100) + "%";
    bar.classList.toggle("unknown", share === null);
  };
  go.addEventListener("click", async () => {
    const looks = text.value.trim();
    if (!looks) return text.focus();
    const [, , , words] = KINDS.find(([id]) => id === kind);
    const [w, h] = t.frame.sizeAt("16:9", 6);   // every reference at 6 MP, 16:9 like the frames it feeds
    const lock = (on) => { name.disabled = text.disabled = go.disabled = on; kinds.lock(on); models.lock(on); picker.lock(on); };
    bubble.dataset.busy = "1";
    lock(true);
    try {
      const started = Date.now();
      const { blob, title } = await t.frame.picture(words(looks), model, picker.selected(), w, h, t, say);
      const asset = await t.upload(new File([blob], "reference.png", { type: "image/png" }));
      const member = t.refs.addReference(asset, { name: name.value.trim(), kind, description: looks }, t);
      close();
      t.toast(member.name + " is a reference now (" + Math.round((Date.now() - started) / 1000) + " s, " + title + ").", false, t.undoAction);
    } catch (error) {
      delete bubble?.dataset.busy;
      if (bubble) { lock(false); bubble.classList.remove("working"); status.lastChild.textContent = ""; }
      t.toast("The reference could not be generated: " + error.message, true);
    }
  });
}

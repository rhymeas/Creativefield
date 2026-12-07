// CreativeField: the one template for every picture the app draws of a person or a place (user 2026-12-07: "whenever
// we auto create or rewrite or system write and create character sheets or locations, they should be baked into our
// system"). Source: the user's two methods "Character sheets for AI video" and "Location plates for AI video"
// (first used for "The Last Crossing", 2026-11-27). The wording below stays close to those methods on purpose.
//
// One file for every surface: the Film Studio editor imports it as ./cf-templates.js (apply.py copies every cf-*.js
// beside the editor), and the app imports it through src/capabilities/prompt-templates/ (types in cf-templates.d.ts).
// Callers: Canvas "Character sheet", Studio character photoset, Film Studio References > Generate reference
// (Person, Place) and the viewer's New. Pure: no DOM, no fetch.
//
// A character sheet: one 16:9 photograph, three panels (3/4 headshot, 3/4 full body, back view) on mid-grey seamless
// paper in flat even light, neutral face, no text. A location plate: an empty set from the shot's camera position, the
// action zone lit by a named source, colour 60-30-10 tied to objects, three planes, era and wear, no readable text.
// Real people (user 2026-12-07,): for a photo the app did not make, the person chooses: redraw it as a sheet
// (the face can change) or keep the photo as it is on the grey backdrop (src/image/sheet-source.ts asks once per
// picture). If a check fails, the picture is drawn again from the prompt, never edited from itself.

const clean = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const sentence = (text) => { const t = clean(text); return t && !/[.!?]$/.test(t) ? t + "." : t; };
const bare = (text) => clean(text).replace(/[.;,\s]+$/, "");

/* ---------------------------------------------------------------- character sheet */

export const SHEET_BACKDROP = "#808080";   // mid-grey paper: no white or black exposure bias downstream
export const SHEET_HEAD = "Character reference sheet, one 16:9 photograph made of three panels side by side on one continuous mid-grey seamless paper backdrop, no borders, no gutters, no labels.";
export const SHEET_PANELS = [
  "LEFT PANEL: 3/4 headshot of this person, head turned about 35 degrees to camera {turn}, head and shoulders filling the panel from just above the hair to mid-chest, neutral expression, mouth closed.",
  "CENTRE PANEL: the same person, full body head to toe at the same 3/4 turn, standing relaxed, arms at the sides, hands visible, both feet flat on the floor with a soft contact shadow.",
  "RIGHT PANEL: the same person, full body from directly behind at the same scale, showing the back of the head, hair and the back of the wardrobe.",
];
export const SHEET_LIGHT = "LIGHT: flat, soft, even frontal light with fill, identical in all three panels, no directional key, no rim light, no coloured light.";
export const SHEET_CAMERA = "CAMERA: real full-frame photograph, 85mm for the headshot and 50mm for the full-body panels, chest height, sharp focus, natural colour. Photographed, not generated: real camera, real materials, no CGI, no AI smoothness.";
export const SHEET_AVOID = "Avoid: text, logos, name tags, labels or numbers anywhere; panel borders; smiling or posed expressions; beauty retouching or poreless skin; props other than those described; dramatic or coloured lighting; cropped feet; different scale between the centre and right panels.";
// The person chooses: for a photo the app did not make, Canvas and Studio ask before redrawing it.
export const REAL_PERSON_RULE = "A real person is best photographed, not drawn: three photos (3/4 head, 3/4 full body, from behind) against a plain wall in flat light. Image models do not hold a real face reliably, so for a photo the app did not make the person chooses: redraw it as a sheet, or keep the photo as it is on the grey backdrop.";

/** The sheet prompt from fields, or from free words (they describe the person).
 *  fields: who (specific age, heritage if relevant, build, hair, facial hair), wardrobe (exact garments and colours,
 *  fit, length, an always-carried prop), detail (one or two specific imperfections), turn ("left" | "right"),
 *  reference (the person is the one in @Image 1), change (a variant: the one thing that differs from @Image 1). */
export function characterSheet(input) {
  const f = typeof input === "string" ? { who: input } : { ...(input || {}) };
  const who = bare(f.who), change = bare(f.change);
  const person = f.reference
    ? "the exact person in @Image 1, with the same face, hair, skin tone, build and every piece of clothing" + (who ? "; " + who : "") + "."
    : sentence(who || "a person");
  const turn = f.turn === "right" ? "right" : "left";
  const wardrobe = bare(f.wardrobe) || (f.reference ? "every garment exactly as worn in @Image 1, same colours, fit and length" : "the exact garments and colours given for this person, nothing added");
  const detail = bare(f.detail);
  return [
    SHEET_HEAD, "",
    "THE PERSON: " + person,
    ...(change ? ["THE CHANGE: only this differs from @Image 1, described as a physical material or measurement: " + change + ". Same three angles, backdrop and light."] : []),
    ...SHEET_PANELS.map((line) => line.replace("{turn}", turn)), "",
    "WARDROBE: " + wardrobe + ". Only props the person always carries; no print, logo, name tag or text on any garment, a badge stays blank.",
    "SKIN AND DETAIL: age-true skin with visible pores and " + (detail ? detail : "one or two specific small imperfections") + ", real fabric creases at elbows and knees; hoods, collars and straps lie as stiff real material.",
    SHEET_LIGHT,
    SHEET_CAMERA, "",
    SHEET_AVOID,
  ].join("\n");
}

/** What the fields still miss or ask for against the method (empty = ready). For callers that fill fields. */
export function sheetProblems(input) {
  const f = typeof input === "string" ? { who: input } : (input || {});
  const words = [f.who, f.wardrobe, f.detail, f.change].map(clean).join(" ");
  const out = [];
  if (!f.reference && !clean(f.who)) out.push("Say who the person is: a specific age, build and hair.");
  if (!f.reference && clean(f.who) && !/\b\d{1,2}\b|\b(?:teen|child|toddler|baby)\b/i.test(words)) out.push("Give one specific age, not a range or none.");
  if (/\b\d{1,2}\s*(?:-|–|to)\s*\d{1,2}\b|\bin (?:his|her|their) (?:early |late |mid-?)?\d0s\b/i.test(words)) out.push("Give one specific age, not a range.");
  if (/\b(?:smil|laugh|grin)/i.test(words)) out.push("A sheet keeps a neutral face; the performance comes from the video.");
  if (/\b(?:logo|name ?tag|lanyard|printed (?:shirt|t-?shirt|text)|slogan|lettering)\b/i.test(words)) out.push("No text or logos on the sheet; a badge stays blank.");
  if (/\b(?:bag|backpack|phone|mug|cup)\b/i.test(words)) out.push("Leave out props the person does not always carry.");
  return out;
}

/* ---------------------------------------------------------------- location plate */

export const PLATE_LIGHT_RULE = "Every source is physical and in or just outside the frame; the action zone is lit from the side the camera sees.";
export const PLATE_WEATHER = "WEATHER: the weather of the place shows physically in the picture: in a storm breaking waves, foam streaks, spray and rain squalls; in rain wet surfaces and drops on glass; never calm, glassy water under a stormy sky.";
export const PLATE_CAMERA = "Photographed, not generated: real camera, real materials, no CGI, no AI smoothness.";
export const PLATE_AVOID = "Avoid: people, hands or silhouettes; readable text, signs, logos or brand names; fine repeating patterns across large areas; lifted shadows or even, flat exposure across the whole frame; unexplained coloured light or glow; a dark action zone; mirrors reflecting a camera or crew.";

const colour = (c, share, fallback) => {
  if (!c) return fallback;
  if (typeof c === "string") return share + " " + bare(c);
  return share + " " + bare(c.colour) + (c.from ? " from " + bare(c.from) : "");
};

/** The plate prompt from fields, or from free words (they describe the place).
 *  fields: place (the location with its era and budget: "a tired 1990s community clinic"), words (free description),
 *  height, lens, direction (what the camera faces and looks through or past), aperture, actionZone (where the
 *  characters stand and the props they use there), lightSource (the named practical over or in front of it), lights
 *  (each source, quality, colour temperature), dark ("corridor", "background"), colours { dominant, secondary,
 *  accent } as "colour" or { colour, from }, accent "wardrobe" leaves the 10 % to the characters, planes
 *  { foreground, midground, background }, wear, mirrors (what they reflect). */
export function locationPlate(input) {
  const f = typeof input === "string" ? { words: input } : { ...(input || {}) };
  const lens = bare(f.lens) || "32mm";
  const camera = [bare(f.height) || "eye level", lens, bare(f.direction) || "looking across the place to where the action happens"].join(", ");
  const c = f.colours || {};
  const accent = c.accent === "wardrobe" || !c.accent
    ? "only a small accent near the action, left free for the characters' wardrobe"
    : colour(c.accent, "10%", "") + ", small, near the action and away from the faces";
  const colours = c.dominant || c.secondary
    ? [colour(c.dominant, "60%", "a dominant colour from the walls, floor and shadows"), colour(c.secondary, "30%", "a secondary colour from furniture and materials"), accent].join(", ") + "; every colour comes from an object or a light, nothing else competes with the accent."
    : "a dominant colour from the walls, floor and shadows, a secondary colour from furniture and materials, and " + accent + "; every colour comes from an object or a light.";
  const p = f.planes || {};
  return [
    "Empty " + (bare(f.place) || "location") + ", photographed as a real film set from the exact camera position of the shot: " + camera + ".",
    ...(clean(f.words) ? ["THE PLACE: " + sentence(f.words)] : []), "",
    "ACTION ZONE: " + (bare(f.actionZone) || "clear floor space where the characters will stand, with the props they use there") + ", lit directly by " + (bare(f.lightSource) || "a named practical light source above or in front of it") + ".",
    "LIGHT: " + (clean(f.lights) ? sentence(f.lights) + " " : "") + PLATE_LIGHT_RULE + " Corners and the " + (bare(f.dark) || "background") + " fall to real darkness; no unmotivated glow or haze.",
    "COLOUR (60-30-10): " + colours,
    "PLANES: foreground " + (bare(p.foreground) || "a soft dark framing element") + ", midground " + (bare(p.midground) || "the lit action zone") + ", background " + (bare(p.background) || "the room's details") + ", slightly softer and less saturated.",
    "WEAR: " + (bare(f.wear) || "specific signs of use where hands and feet go") + ".",
    ...(clean(f.mirrors) ? ["MIRRORS AND GLASS: " + bare(f.mirrors) + "; no camera, crew or light reflected."] : []),
    // User 2026-11-27: a calm fjord plate under a storm script made the storm shot calm; the plate wins over the words.
    PLATE_WEATHER,
    "CAMERA: real cinema camera, " + lens + " at " + (bare(f.aperture) || "f/2.8") + ", natural exposure, subtle film grain. " + PLATE_CAMERA, "",
    PLATE_AVOID,
  ].join("\n");
}

const PEOPLE = /\b(?:people|person|persons|man|men|woman|women|girl|boy|child|children|crowd|passengers?|customers?|vendors?|workers?|someone|figure|silhouette)\b/i;

/** What the fields still miss or ask for against the method (empty = ready). For callers that fill fields. */
export function plateProblems(input) {
  const f = typeof input === "string" ? { words: input } : (input || {});
  const words = [f.place, f.words, f.actionZone, f.planes?.foreground, f.planes?.midground, f.planes?.background].map(clean).join(" ");
  const out = [];
  if (!clean(f.place) && !clean(f.words)) out.push("Say what the place is, with its era and budget.");
  if (PEOPLE.test(words)) out.push("A plate is always empty: the people come from their own sheets.");
  if (/\b(?:sign|neon|poster|billboard|menu|label)\s+(?:that\s+)?(?:says|reads|reading|saying)\b|["“][^"”]{2,}["”]/i.test(words)) out.push("No readable text in a plate; signs stay out of focus or too far to read.");
  if (typeof input === "object" && input && !clean(f.words)) {
    if (!clean(f.lightSource)) out.push("Name the light source over the action zone.");
    if (!clean(f.actionZone)) out.push("Say where the characters will stand.");
  }
  return out;
}

/* ---------------------------------------------------------------- the check after drawing */

// The method's "Check before using" lists, asked of a vision model about the drawn picture. Each question is a yes or
// no whose wrong answer is a reason to draw again from the prompt (once). Keys: [question, the answer that passes].
export const CHECKS = {
  person: {
    system: "You inspect character reference sheets for a film. Answer only with JSON.",
    questions: {
      panels: ["Is the picture exactly three panels of one person side by side: a head-and-shoulders view, a full body view and a full body view from behind?", true],
      text: ["Is there any text, letters, numbers, logo or label anywhere in the picture, including on clothing?", false],
      feet: ["In both full body panels, are both feet fully inside the frame?", true],
      same: ["Is it clearly the same person in all three panels (same hair, build and clothes)?", true],
    },
  },
  location: {
    system: "You inspect empty location plates for a film. Answer only with JSON.",
    questions: {
      people: ["Is there any person, body part, hand or human silhouette anywhere in the picture?", false],
      text: ["Is there any readable text, sign lettering, logo or brand name in the picture?", false],
      lit: ["Is there a clearly lit area where people could stand, lit by a light source you can see or infer?", true],
    },
  },
};

/** The question for the vision model about a drawn reference of this kind, or "" when the kind has no check. */
export function checkPrompt(kind) {
  const check = CHECKS[kind];
  if (!check) return "";
  const keys = Object.keys(check.questions);
  return keys.map((key) => key + ": " + check.questions[key][0]).join("\n")
    + "\nReply with one JSON object with the keys " + keys.join(", ") + ", each true or false, and nothing else.";
}

/** The vision model's answer read against the check: { checked, ok, problems }. An answer that cannot be read counts
 *  as not checked (the picture is kept: a check that cannot run never blocks a reference). */
export function readCheck(kind, answer) {
  const check = CHECKS[kind];
  const json = String(answer || "").match(/\{[\s\S]*\}/)?.[0];
  let said = null;
  try { said = json ? JSON.parse(json) : null; } catch (_) { said = null; }
  if (!check || !said || typeof said !== "object") return { checked: false, ok: true, problems: [] };
  const problems = [];
  for (const [key, [, pass]] of Object.entries(check.questions)) {
    if (typeof said[key] === "boolean" && said[key] !== pass) problems.push(PROBLEM[kind][key]);
  }
  return { checked: true, ok: problems.length === 0, problems };
}

const PROBLEM = {
  person: { panels: "not three panels", text: "text in the picture", feet: "feet cut off", same: "the panels show different people" },
  location: { people: "a person in the plate", text: "readable text", lit: "no lit place for the action" },
};

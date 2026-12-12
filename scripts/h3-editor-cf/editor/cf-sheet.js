// CreativeField: a shot's opening or end picture is written as the app's shot sheet (user 2026-11-26: "use the
// standard we established during the Theo and Maya story"). The format and its wording are the app's own:
// server/cinematography.ts shotSheetPrompt, SHOT_SHEET_LOOK and referenceRoles (test-cf-sheet.mjs keeps them equal).
// The picture models read <Picture n> for the n-th reference; the app's @Image n becomes the same tag.

import { CINEMATOGRAPHY_LAYER, SHOT_SHEET_FORMAT } from "./cf-craft.js";

export const SHOT_SHEET_LOOK = "a frame from a feature film, handheld 35mm, fine grain, gentle halation in the highlights, a subtle rim of light, not a stock photo, no posing; the camera is never at standing eye level unless stated; characters keep the stylised look of their reference pictures.";

// One line per reference picture, in the app's words: identity only for people and objects, the place kept for a
// location. size is a scale phrase for small things ("the size of a golf ball").
export function referenceRole(ref, n) {
  const at = "<Picture " + n + ">";
  if (ref.kind === "location") return at + " is the location: keep its architecture, materials and real scale, framed as described.";
  if (ref.kind === "pasted") return at + " is a picture the user gave: use what it shows (its look, light, materials, people or things) where the text asks for it, not its framing.";
  if (ref.kind === "frame") return at + " is the opening frame of this shot: keep its place, light, people and objects exactly; only the camera has moved, as described.";
  const size = ref.size ? "; " + ref.name + " stays " + ref.size : "";
  // The app's sentence, and where to look: a reference shot facing the lens kept every character staring into it.
  return at + " gives only " + ref.name + "'s identity and look, never the pose, size or framing of the reference picture" + size
    + "; " + ref.name + " looks where the shot says, never into the lens.";
}

// The sheet: FILM STILL with the camera, FRAME near to far, SCALE, LIGHT, MOMENT, LOOK, REFERENCES.
// sheet = { camera, frame: [[region, content]], scale?, light, moment, look?, refs: [{name, kind, size?}] }
export function shotSheet(sheet) {
  return [
    "FILM STILL from a feature film, " + String(sheet.camera).replace(/[.\s]+$/, "") + ".",
    "FRAME, near to far:",
    ...sheet.frame.map(([region, content]) => "- " + region + ": " + content),
    ...(sheet.scale ? ["SCALE: " + sheet.scale] : []),
    "LIGHT: " + sheet.light,
    "MOMENT: " + sheet.moment,
    "LOOK: " + [SHOT_SHEET_LOOK, ...(sheet.look ? [sheet.look] : [])].join(" "),
    ...(sheet.refs.length ? ["REFERENCES:", ...sheet.refs.map((ref, i) => referenceRole(ref, i + 1))] : []),
  ].join("\n");
}

// A clip's text as a sheet. view leads the camera line (spelled out in space), action is the shot with @names as
// plain names, refs are the pictured references in picture order, sizes {name: phrase}, style the project's look.
export function clipSheet({ view, camera, action, refs, sizes = {}, style = "", end = false }) {
  const plain = String(action || "").replace(/@/g, "").replace(/\s+/g, " ").trim();
  const scale = Object.entries(sizes).map(([name, size]) => name + " is exactly " + size.replace(/^exactly /, "") + ", small next to people and hands.").join(" ");
  return shotSheet({
    camera: [view, camera].filter(Boolean).join(": ") || "handheld 35mm camera",
    frame: [["Middle", plain]],
    scale,
    light: "motivated by the sources in the location, a thin rim of light on the people",
    moment: end ? "the last instant of the shot, where the camera move ends" : "the first instant of the shot, caught mid-action",
    look: style,
    refs: refs.map((ref) => ({ ...ref, size: sizes[ref.name] })),
  });
}

// The writer writes the sheet, as the app's storyboard planner does (server/storyboard-plan.ts: CINEMATOGRAPHY_LAYER and
// SHOT_SHEET_FORMAT), the standard the Theo and Maya keyframes came from. A sheet filled in from a template gave flat,
// centred frames with the references pasted in (user 2026-11-26: "looks very very strange"); a written one gave layers,
// contact, motivated light and natural people. The place's facts, the camera and the sizes are fixed, or the writer
// invented moonlight, moved the camera and shrank Kip to a marble (trial round 2, Pad).
export const SHEET_DIRECTIONS = "You are the director of photography of a feature film. Write the keyframe prompt for ONE shot: the instant named below, as a still for a picture model. "
  + CINEMATOGRAPHY_LAYER + " " + SHOT_SHEET_FORMAT
  + " Use the cast names exactly as given. Write no REFERENCES section; it is added for you. Answer with the shot sheet only."
  + " Keep the place exactly as described: its architecture, whether it is indoors or underground, and its own light sources;"
  + " never add sky, moon, sun, streetlamps or weather the place does not have. LIGHT names only the place's own sources."
  + " Line 1 keeps the given camera position, height and direction exactly; build the FRAME layers from that position."
  + " In SCALE, give each small character its stated size and compare it with something of that size right beside it."
  // User 2026-11-30, SH020: "seen from behind @Ingrid: over the shoulder look" became a side view with her shoulder
  // in the middle layer, "no larger than the lamp's base".
  + " When the camera is behind a person (over the shoulder, from behind), that person is the Near layer: back, shoulder"
  + " and the back of the head large and soft at one side of the frame, turned away from the lens toward what they look at,"
  + " the face not visible; SCALE never makes them smaller than the things beyond them."
  // A low camera made the writer lay Lina on the floor and crouch her in the puddle (2026-11-26, in the app).
  + " A low or high camera changes only where the camera is: people keep the body position the shot describes (standing, walking,"
  + " leaning on something) and never lie, kneel, crouch or sit unless the shot says so."
  // User 2026-11-27: her colours too vibrant, rim lights 60 percent too strong, poses not natural, the robot always staring
  // into the lens.
  + " Body language is ordinary and believable for what the person is doing in this place: weight, balance and hands follow"
  + " the action; no dramatic, fashion or showcase poses, no raised hands unless the shot says so."
  + " Every person and character looks where the action takes their attention (at each other, at what they do or wait for),"
  + " never into the lens; say in FRAME where each one looks."
  // Colour follows the app's natural epic rules (in the layer above): temperature contrast only from the place's own
  // sources and restrained; free-written casts had turned the stills orange and teal (2026-11-27).
  + " Colour temperature contrast comes only from the place's real sources and stays restrained; strong colours such as a"
  + " yellow jacket stay true but never glowing. A rim light is faint, about a third of the key light, and only where a"
  + " source behind motivates it."
  // User 2026-11-27: "why this random train door in the middle of the metro walkway" - the sheet put the camera inside the
  // train and the same train's interior and an open door outside on the platform at once.
  + " Keep one physical space: the camera stands in one real place. When it is inside something (a train, a car, a room),"
  + " that thing's own walls, window frame and interior form the near layer, everything outside is seen through it, and the"
  + " thing itself cannot also be seen from outside. Doors, windows and frames are always part of a wall or a vehicle,"
  + " never standing alone. Compare sizes only with things that are really there."
  + " Garments are already as they are (a hood down or up, a jacket closed or open): nobody handles their own clothing."
  // 2026-12-11, Film Studio promo: a person with a reference picture and no description came out "wearing a muted grey
  // knit sweater" instead of her yellow jacket; the writer does not see people's pictures, so it must not dress them.
  + " A person's clothes, hair and colours come only from their description or their reference picture: never name or"
  + " invent garments, hair or colours for them."
  // 2026-12-11, same take: "Near: Back of Person 1's head and left shoulder" and "Middle: Person 1's face" drew her twice.
  + " Every person is in the frame once, in one layer: an over-the-shoulder near layer is someone else than the person seen beyond it.";

// Kinds whose look (clothes, hair, colours) comes from their reference picture.
const PICTURED_LOOK = new Set(["person", "outfit"]);
// "wearing a muted grey knit sweater", "dressed in a long coat": clothes the writer gave a person it cannot see.
const INVENTED_CLOTHES = /,?[ \t]*\b(?:wearing|dressed in)\b[^,.;\n]*/gi;

const KIND = { person: "person", item: "object", location: "location", outfit: "outfit", style: "look", frame: "the opening frame of this shot" };

// What the writer is told: the cast with what each is, the look, the shot, the instant and the camera.
export function sheetRequest({ view, camera, action, refs, sizes = {}, style = "", end = false, placePicture = false }) {
  const cast = refs.map((ref) => "- " + ref.name + " (" + (KIND[ref.kind] || "person") + ")"
    + (ref.description ? ": " + String(ref.description).trim().replace(/\.$/, "")
      : PICTURED_LOOK.has(ref.kind || "person") ? ": looks exactly as in their reference picture; do not describe their clothes or hair" : "") + (sizes[ref.name] ? "; exactly " + sizes[ref.name].replace(/^exactly /, "") : "") + ".");
  return [
    "Cast and references:", ...cast, ...(style ? ["Look of the film: " + style + "."] : []), "",
    "The shot: " + String(action || "").replace(/@/g, "").replace(/\s+/g, " ").trim(),
    end ? "Draw the last instant, where the camera move ends." : "Draw the first instant of the shot.",
    "Camera: " + [view, camera].filter(Boolean).join(": "),
    // User 2026-11-27: "she is in the metro but suddenly the next scene is outside" - the place's words said "rain falling
    // past the open end of the platform"; its picture shows a tiled vault underground.
    ...(placePicture ? ["", "Pictures with this message", "", "Picture 1 shows the place as it really is. Indoors or outdoors, the walls, the ceiling"
      + " and the lights come from this picture, not from the place's words."] : []),
  ].join("\n");
}

// A person written into two FRAME layers (an over-the-shoulder of herself) loses the near one; the shot line loses
// "over-the-shoulder" with it. Returns the sheet unchanged when everyone is in one layer.
export function onePersonOnce(sheet, refs) {
  const lines = sheet.split("\n");
  const layer = (line) => /^\s*-\s/.test(line);
  const near = (line) => /^\s*-\s*(near|foreground)/i.test(line);
  let dropped = false;
  for (const ref of refs.filter((r) => PICTURED_LOOK.has(r.kind || "person") && r.name)) {
    const holding = lines.map((line, i) => (layer(line) && line.includes(ref.name) ? i : -1)).filter((i) => i >= 0);
    if (holding.length < 2) continue;
    for (const i of holding.filter((i) => near(lines[i]))) if (holding.some((j) => j !== i && !near(lines[j]))) { lines[i] = null; dropped = true; }
  }
  if (!dropped) return sheet;
  return lines.filter((line) => line !== null).map((line) => /^SHOT:/.test(line) ? line.replace(/,?\s*over[- ]the[- ]shoulder( shot)?/i, "").replace(/:\s*,\s*/, ": ") : line).join("\n");
}

// The writer's answer made safe to draw: its own REFERENCES go (the picture numbers are ours), the LOOK line is the
// app's, and the references are added in picture order.
export function finishSheet(text, refs, style = "") {
  // Its own references line goes in any spelling (2026-11-27, SH068: the writer added "References: A low-angle shot
  // through a rain-streaked car window, ... the driver's shoulder", which survived the upper-case match and drew a car
  // steering wheel and a dashboard into the wheelhouse). Found through the picture's own generation record.
  let sheet = String(text || "").trim().replace(/^```\w*\n?|```$/g, "").replace(/\n+[ \t*_#-]*references?[ \t*_]*:[\s\S]*$/i, "").trim();
  const look = "LOOK: " + [SHOT_SHEET_LOOK, ...(style ? [style] : [])].join(" ");
  // A pictured person without a description wears what their picture shows, whatever the writer said.
  if (refs.some((ref) => PICTURED_LOOK.has(ref.kind || "person") && !String(ref.description || "").trim())) sheet = sheet.replace(INVENTED_CLOTHES, "");
  sheet = onePersonOnce(sheet, refs);
  sheet = /^LOOK:/m.test(sheet) ? sheet.replace(/^LOOK:.*$/m, look) : sheet + "\n" + look;
  return refs.length ? sheet + "\nREFERENCES:\n" + refs.map((ref, i) => referenceRole(ref, i + 1)).join("\n") : sheet;
}

// The written sheet, or the template's when the writer cannot answer. ask(system, user) is the editor's writer.
export async function writeSheet(ask, args) {
  try {
    const text = await ask(SHEET_DIRECTIONS, sheetRequest(args));
    if (!/FILM STILL/i.test(text) || !/FRAME/i.test(text)) throw new Error("not a shot sheet");
    return { sheet: finishSheet(text, args.refs.map((ref) => ({ ...ref, size: args.sizes?.[ref.name] })), args.style), written: true };
  } catch (_) {
    return { sheet: clipSheet(args), written: false };
  }
}

// One way to name references (user 2026-11-27: "sometimes Person 1, sometimes @Lina, sometimes an image number"): every
// text field the user sees says @Lina; only what goes to the picture model changes. A pictured reference's @name becomes
// its plain name with a REFERENCES line that ties it to <Picture n>; any other @name becomes its description.
export function pictureWords(text, refs, cast = []) {
  let words = String(text || "");
  for (const member of [...cast, ...refs].filter((m) => m.name).sort((a, b) => b.name.length - a.name.length)) {
    const pictured = refs.some((r) => r.name === member.name);
    words = words.split("@" + member.name).join(pictured ? member.name : String(member.description || "").trim() || member.name);
  }
  words = words.replace(/@/g, "");
  if (!refs.length || /\nREFERENCES:/.test(words)) return words;
  return words + "\nREFERENCES:\n" + refs.map((ref, i) => referenceRole({ name: ref.name, kind: ref.kind || "person", size: ref.size }, i + 1)).join("\n");
}

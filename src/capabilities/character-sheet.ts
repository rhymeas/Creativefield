/** The character sheet, one standard for Studio, Canvas and the Film Studio (CONVE-2707 one pipeline).
 *  The prompt is the approved template of the prompt library: the Film Studio's `characterSheet()` in
 *  scripts/h3-editor-cf/editor/cf-refgen.js, the standard of "The Last Crossing" (user 2026-11-27): one 16:9
 *  photograph, a 3/4 headshot, a 3/4 full body and a back view on mid-grey seamless paper in flat light, no text.
 *  test/character-sheet.test.ts keeps the two texts equal. It renders on MiniMax H3 Image edit (task image.sheet),
 *  always 16:9 at 6 MP, like the Film Studio's sheets. */
import type { CapabilityManifestV2 } from "../capabilities/types";

/** The backdrop: neutral mid-grey paper (no white or black exposure bias in the video models downstream). */
export const CHARACTER_SHEET_GRAY = "#808080";

/** The template's fixed lines after THE PERSON, verbatim from cf-refgen.js `characterSheet()`. */
export const CHARACTER_SHEET_LINES = [
  "LEFT PANEL: 3/4 headshot of this person, head turned about 35 degrees to camera, head and shoulders filling the panel from just above the hair to mid-chest, neutral expression, mouth closed.",
  "CENTRE PANEL: the same person, full body head to toe at the same 3/4 turn, standing relaxed, arms at the sides, hands visible, both feet flat on the floor with a soft contact shadow.",
  "RIGHT PANEL: the same person, full body from directly behind at the same scale, showing the back of the head, hair and the back of the wardrobe.",
  "",
  "SKIN AND DETAIL: age-true skin with visible pores and one or two specific small imperfections, real fabric creases at elbows and knees; hoods, collars and straps lie as stiff real material.",
  "LIGHT: flat, soft, even frontal light with fill, identical in all three panels, no directional key, no rim light, no coloured light.",
  "CAMERA: real full-frame photograph, 85mm for the headshot and 50mm for the full-body panels, chest height, sharp focus, natural colour. Photographed, not generated: real camera, real materials, no CGI, no AI smoothness.",
  "",
  "Avoid: text, logos, name tags, labels or numbers anywhere; panel borders; smiling or posed expressions; beauty retouching or poreless skin; props other than those described; dramatic or coloured lighting; cropped feet; different scale between the centre and right panels.",
];
export const CHARACTER_SHEET_HEAD = "Character reference sheet, one 16:9 photograph made of three panels side by side on one continuous mid-grey seamless paper backdrop, no borders, no gutters, no labels.";

/** The sheet prompt. With a picture, the person is the one in @Image 1; otherwise the words describe them. */
export function characterSheetPrompt(opts?: { subject?: string; hasReference?: boolean }): string {
  const words = opts?.subject?.trim();
  const person = opts?.hasReference
    ? `the exact person in @Image 1, with the same face, hair, skin tone, build and every piece of clothing${words ? `; ${words}` : ""}.`
    : words || "a person.";
  return [CHARACTER_SHEET_HEAD, "", `THE PERSON: ${person}`, ...CHARACTER_SHEET_LINES].join("\n");
}

/** Always 16:9, at the Film Studio's 6 MP where the model offers it (else the nearest smaller size), from the manifest's
 *  own controls (no model ids). */
export function characterSheetControls(manifest: CapabilityManifestV2): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  const aspect = manifest.controls.find(c => /aspect|ratio/i.test(c.id));
  const wide = aspect?.options?.find(opt => /16:9/.test(String(opt)));
  if (aspect && wide !== undefined) out[aspect.id] = wide as string | number;
  const mp = manifest.controls.find(c => c.id === "megapixels");
  const sizes = (mp?.options ?? []).map(Number).filter(n => Number.isFinite(n));
  const size = [6, 4, 2].find(n => sizes.includes(n));
  if (mp && size !== undefined) out[mp.id] = size;
  const res = manifest.controls.find(c => c.id === "resolution" || c.id === "size");
  if (res?.options?.length && size === undefined) {
    const pick = res.options.find(opt => /^2K$/i.test(String(opt)));
    if (pick !== undefined) out[res.id] = pick as string | number;
  }
  return out;
}

/** Only a model that can draw a 16:9 frame from a picture of any shape makes the sheet. */
export const canDrawSheet = (manifest: CapabilityManifestV2) =>
  !!manifest.controls.find(c => /aspect|ratio/i.test(c.id))?.options?.some(opt => /16:9/.test(String(opt)));

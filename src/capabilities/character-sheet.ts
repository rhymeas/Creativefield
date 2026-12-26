/** The character sheet, one standard for Studio, Canvas and the Film Studio (CONVE-2707 one pipeline). The prompt is
 *  the shared template (prompt-templates/character-sheet.ts -> scripts/h3-editor-cf/editor/cf-templates.js, the user's
 *  "Character sheets for AI video"): one 16:9 photograph, a 3/4 headshot, a 3/4 full body and a back view on mid-grey
 *  seamless paper in flat light, no text. This file adds only what the app's models need: it renders on MiniMax H3
 *  Image edit (task image.sheet), always 16:9 at 6 MP, like the Film Studio's sheets. */
import type { CapabilityManifestV2 } from "../capabilities/types";
import { SHEET_BACKDROP, characterSheet } from "./prompt-templates/character-sheet";

/** The backdrop: neutral mid-grey paper (no white or black exposure bias in the video models downstream). */
export const CHARACTER_SHEET_GRAY = SHEET_BACKDROP;

/** The sheet prompt. With a picture, the person is the one in @Image 1; otherwise the words describe them. */
export function characterSheetPrompt(opts?: { subject?: string; hasReference?: boolean }): string {
  return characterSheet({ who: opts?.subject, reference: !!opts?.hasReference });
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

/** Edits keep the source style, including illustrated sheets. No photo-specific creation template. */
export function directSheetPrompt(change: string): string {
  return [
    "Edit the entire character reference sheet in @Image 1. Apply the requested change to the same character in all three panels.",
    change.trim(),
    "Left: preserve the portrait framing and head angle. Centre: full body head to toe in a front three-quarter pose, shoulders, hips and feet turned 45 degrees from facing the camera, face visible. Right: full body directly from behind.",
    "Match facial features, skin tone, hair, outfit and held objects across views. Keep objects in the same anatomical hand. Preserve the original layout, background, style and all details outside the requested changes."
  ].join("\n");
}

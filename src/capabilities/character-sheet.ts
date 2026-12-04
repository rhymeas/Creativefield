/** Shared 3-panel neutral mid-grey character sheet generator helper (holistic across Studio & Canvas).
 *  Three panels on flat mid-grey (#808080) avoid white/black exposure bias in downstream video models. */
import type { CapabilityManifestV2 } from "../capabilities/types";

export const CHARACTER_SHEET_GRAY = "#808080";

export function characterSheetPrompt(opts?: { subject?: string; hasReference?: boolean }): string {
  const subject = opts?.subject?.trim();
  const lead = opts?.hasReference
    ? "Using the exact character from @Image 1 (keep face, hair, skin tone, build and outfit identical)"
    : subject
      ? `Character sheet of ${subject}`
      : "Character turnaround sheet";
  return (
    `${lead}, generate a wide 3-panel turnaround reference sheet side by side on a flat, uniform 50% neutral mid-grey (${CHARACTER_SHEET_GRAY}) studio background with even, shadowless lighting. ` +
    "Left panel: headless full-body front view from neck to feet showing the complete outfit, silhouette, drape and proportions. " +
    "Center panel: headless full-body rear view showing back outfit details and proportions. " +
    "Right panel: tight shoulders-up front face close-up looking directly into the camera with neutral expression and sharp facial features. " +
    "Clean separation between panels, no text, no labels, no pure white or pure black background."
  );
}

/** Pick 16:9 widescreen aspect and ~2 MP resolution dynamically from manifest controls (no hardcoded model IDs). */
export function characterSheetControls(manifest: CapabilityManifestV2): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  const aspect = manifest.controls.find(c => /aspect|ratio/i.test(c.id));
  if (aspect?.options?.length) {
    const match169 = aspect.options.find(opt => /16:9/i.test(String(opt)));
    if (match169 !== undefined) out[aspect.id] = match169 as string | number;
  }
  const mp = manifest.controls.find(c => c.id === "megapixels");
  if (mp?.options?.length) {
    const nums = mp.options.map(Number).filter(n => Number.isFinite(n));
    if (nums.includes(2)) out[mp.id] = 2;
    else if (nums.includes(4)) out[mp.id] = 4;
  }
  const res = manifest.controls.find(c => c.id === "resolution" || c.id === "size");
  if (res?.options?.length && !out.megapixels) {
    const pick = res.options.find(opt => /^2K$/i.test(String(opt)));
    if (pick !== undefined) out[res.id] = pick as string | number;
  }
  return out;
}

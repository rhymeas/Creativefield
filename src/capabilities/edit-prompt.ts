import type {CapabilityManifestV2} from "./types";

/** True when a FotoField edit should switch the pack's prompt improver off (manifest `editPrompt`, default "direct"),
 *  so the edit model reads the user's own words. A pack that needs its improver to edit at all says "improved". */
export function directEditPrompt(manifest: Pick<CapabilityManifestV2, "controls" | "editPrompt">): boolean {
  return manifest.editPrompt !== "improved" && manifest.controls.some(control => control.id === "improve_prompt");
}

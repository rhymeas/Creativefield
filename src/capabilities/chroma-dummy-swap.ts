/** Pure helpers for two-pass chroma-key dummy character swap workflows (crowded shots). */
import type { CapabilityManifestV2 } from "./types";

export const CHROMA_DUMMY_HEX = "#00FF00";
export const CHROMA_DUMMY_COLOR_INT = 0x00ff00;

export function buildChromaDummyPrompt(direction?: string): string {
  const base =
    "Replace the bright green chroma-key dummy figure in <Video 1> with the exact character from <Picture 1>. " +
    "Match the dummy's pose, body motion, scale, occlusion and scene lighting. Remove all green colour completely. " +
    "Keep every other person, the background, framing, aspect ratio, camera movement and audio timing completely unchanged.";
  const extra = direction?.trim();
  return extra ? `${base} Extra direction: ${extra}` : base;
}

export function chromaDummyControls(
  manifest: CapabilityManifestV2,
  opts?: {
    subjectPrompt?: string;
    targetPosition?: "largest" | "leftmost" | "rightmost" | "index";
    targetIndex?: number;
    dummyStrength?: number;
    direction?: string;
    seconds?: number;
    resolution?: number;
    seed?: number;
  },
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  const setIfPresent = (id: string, value: string | number | undefined) => {
    if (value === undefined) return;
    if (manifest.controls.some(c => c.id === id)) out[id] = value;
  };
  setIfPresent("subject_prompt", opts?.subjectPrompt);
  setIfPresent("target_position", opts?.targetPosition);
  setIfPresent("target_index", opts?.targetIndex);
  if (opts?.dummyStrength !== undefined) {
    setIfPresent("dummy_strength", Math.min(1, Math.max(0.5, opts.dummyStrength)));
  }
  if (opts?.direction !== undefined) {
    setIfPresent("prompt", buildChromaDummyPrompt(opts.direction));
  }
  setIfPresent("seconds", opts?.seconds);
  setIfPresent("resolution", opts?.resolution);
  setIfPresent("seed", opts?.seed);
  return out;
}

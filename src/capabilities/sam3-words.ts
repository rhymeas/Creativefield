/* SAM 3 text prompts in ComfyUI core keep only the single best match per word unless the word carries ":N"
   (comfy/text_encoders/sam3_clip.py _parse_prompts; nodes_sam3.py `max_detections`, default 1). "Hide faces" therefore
   covered one face of a group photo, and the face search for the eye pass found one face per picture (found 2026-12-14
   while building the Fibo face pass,). */

/** Most matches asked per word when every match is wanted. */
export const SAM3_ALL_MATCHES = 64;

/** Each comma-separated word gets ":N" (all matches up to N) unless it already says how many. */
export function sam3AllMatches(text: string, max = SAM3_ALL_MATCHES): string {
  return text.split(",").map(part => part.trim()).filter(Boolean)
    .map(part => /:\s*[\d.]+\s*$/.test(part) ? part : `${part}:${max}`).join(", ");
}

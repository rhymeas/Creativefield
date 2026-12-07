import type { Doc } from "./doc";

/** The document's background layer: a solid colour under every layer. Hidden means a transparent background. */
export type Background = { color: string; visible: boolean };

/** Documents without one start transparent, so older documents look and export exactly as before. */
export const DEFAULT_BACKGROUND: Background = { color: "#ffffff", visible: false };

export const backgroundOf = (doc: Doc): Background => doc.background ?? DEFAULT_BACKGROUND;

export const setBackground = (doc: Doc, patch: Partial<Background>): Doc => ({ ...doc, background: { ...backgroundOf(doc), ...patch } });

/**
 * The colour to paint under the layers. `layer` (display, save, download) paints only a visible background;
 * `true` (flattening for AI and analysis) always paints one: the visible background colour, otherwise white.
 */
export function backgroundFill(doc: Doc, mode: boolean | "layer" | undefined): string | null {
  const bg = doc.background;
  if (bg?.visible) return mode ? bg.color : null;
  return mode === true ? "#fff" : null;
}

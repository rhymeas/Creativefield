/** Raise this when a change to the shared parts has to redraw every film (edition.mjs marks them stale). */
export const EDITION = 1;
// What the films take from the design system (src/ds/tokens.css), the three frames they are drawn in, and their motion.
import {Easing, continueRender, delayRender, staticFile} from "remotion";

export const FPS = 30;
export const C = {page: "#0f1113", text: "#f7f7f8", quiet: "#a3a5a7", accent: "#2fa8ff"};
export const FONT = "'Inter', ui-sans-serif, system-ui, sans-serif";

/** `band` is the strip under the picture that carries the words, so no word ever lies on a picture. */
export type Frame = {w: number; h: number; band: number; text: number; pad: number};
export const FRAMES = {
  wide: {w: 1920, h: 1080, band: 140, text: 50, pad: 56},
  phone: {w: 1080, h: 1350, band: 190, text: 62, pad: 44},
  step: {w: 1200, h: 900, band: 0, text: 0, pad: 0},
} satisfies Record<string, Frame>;
export type FrameName = keyof typeof FRAMES;

export const clamp = {extrapolateLeft: "clamp", extrapolateRight: "clamp"} as const;
/** Camera moves leave and arrive softly; words and things that appear settle. */
export const MOVE = Easing.bezier(0.6, 0, 0.2, 1);
export const SETTLE = Easing.bezier(0.16, 1, 0.3, 1);

let loading = false;
export function loadFonts() {
  if (loading || typeof document === "undefined") return;
  loading = true;
  const handle = delayRender("fonts");
  Promise.all(["400", "500", "600"].map(weight => {
    const face = new FontFace("Inter", `url(${staticFile(`fonts/inter-latin-${weight}-normal.woff2`)}) format('woff2')`, {weight});
    document.fonts.add(face);
    return face.load();
  })).then(() => continueRender(handle), error => { throw error; });
}

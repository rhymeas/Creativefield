// One camera for the whole film. It looks at rectangles of the recorded app window (CSS px); every frame shape gets its
// own crop from the same rectangles, so the wide film, the phone film and the step loops come from one description.
import {interpolate} from "remotion";
import {FRAMES, MOVE, clamp, type FrameName} from "./theme";

export type Rect = {x: number; y: number; w: number; h: number};
/** Arrive at `look` on frame `at`, after a move of `move` frames (default 30). `phone` replaces `look` in tall frames. */
export type Shot = {at: number; look: Rect; phone?: Rect; move?: number};

/** The smallest crop of the frame's shape that holds the rectangle, kept inside the window where it fits. */
export function fit(rect: Rect, aspect: number, win: {w: number; h: number}): Rect {
  const w = Math.max(rect.w, rect.h * aspect), h = w / aspect;
  const inside = (at: number, size: number, max: number) => size >= max ? (max - size) / 2 : Math.min(max - size, Math.max(0, at));
  return {x: inside(rect.x + rect.w / 2 - w / 2, w, win.w), y: inside(rect.y + rect.h / 2 - h / 2, h, win.h), w, h};
}
/** Zooming feels even when the size changes by a constant factor and the centre follows the size. */
export function between(a: Rect, b: Rect, t: number): Rect {
  const w = Math.exp(Math.log(a.w) + (Math.log(b.w) - Math.log(a.w)) * t);
  const k = Math.abs(b.w - a.w) < 1 ? t : (w - a.w) / (b.w - a.w), h = w * a.h / a.w;
  const cx = a.x + a.w / 2 + (b.x + b.w / 2 - a.x - a.w / 2) * k, cy = a.y + a.h / 2 + (b.y + b.h / 2 - a.y - a.h / 2) * k;
  return {x: cx - w / 2, y: cy - h / 2, w, h};
}
export function cameraAt(shots: Shot[], frame: number, name: FrameName, win: {w: number; h: number}): Rect {
  const {w, h, band} = FRAMES[name], aspect = w / (h - band);
  const crop = (s: Shot) => fit(aspect < 1.2 && s.phone ? s.phone : s.look, aspect, win);
  let now = crop(shots[0]);
  for (const s of shots.slice(1)) now = between(now, crop(s), interpolate(frame, [s.at - (s.move ?? 30), s.at], [0, 1], {...clamp, easing: MOVE}));
  return now;
}
/** Film frame to recording frame: [[film, take], ...]. */
export function timeAt(keys: [number, number][], frame: number) {
  return Math.round(interpolate(frame, keys.map(k => k[0]), keys.map(k => k[1]), clamp));
}

/** Pure geometric intent mapping on the Canvas:
 *  1) Note proximity / overlap -> targeted @1 Modify instruction with 3x3 spatial region.
 *  2) Sketch stroke kinematics (direction, speed tier, signed curvature) -> Animate motion prompt. */
import { GAP, isMedia, type Board, type MediaItem, type NoteItem } from "./board";
import type { Stroke } from "./sketch";

const ZONES: readonly (readonly [string, string, string])[] = [
  ["in the upper-left", "at the top", "in the upper-right"],
  ["on the left side", "in the center", "on the right side"],
  ["in the lower-left", "at the bottom", "in the lower-right"],
];

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function normalizedRegionLabel(nx: number, ny: number): string {
  const x = clamp01(nx);
  const y = clamp01(ny);
  const col = x < 1 / 3 ? 0 : x <= 2 / 3 ? 1 : 2;
  const row = y < 1 / 3 ? 0 : y <= 2 / 3 ? 1 : 2;
  return ZONES[row][col];
}

export function noteTargetPicture(
  board: Board,
  note: Pick<NoteItem, "x" | "y" | "w" | "h">,
): { picture: MediaItem; region: string | null } | null {
  const images = board.items.filter((i): i is MediaItem => isMedia(i) && i.kind === "image");
  if (!images.length) return null;

  let bestOverlap: { picture: MediaItem; area: number; nx: number; ny: number } | null = null;
  let closestAdj: { picture: MediaItem; dist: number } | null = null;
  const maxDist = GAP * 1.5;

  for (const pic of images) {
    const ix0 = Math.max(note.x, pic.x);
    const iy0 = Math.max(note.y, pic.y);
    const ix1 = Math.min(note.x + note.w, pic.x + pic.w);
    const iy1 = Math.min(note.y + note.h, pic.y + pic.h);
    if (ix1 > ix0 && iy1 > iy0 && pic.w > 0 && pic.h > 0) {
      const area = (ix1 - ix0) * (iy1 - iy0);
      if (!bestOverlap || area > bestOverlap.area) {
        bestOverlap = {
          picture: pic,
          area,
          nx: ((ix0 + ix1) / 2 - pic.x) / pic.w,
          ny: ((iy0 + iy1) / 2 - pic.y) / pic.h,
        };
      }
      continue;
    }

    const dx = Math.max(0, pic.x - (note.x + note.w), note.x - (pic.x + pic.w));
    const dy = Math.max(0, pic.y - (note.y + note.h), note.y - (pic.y + pic.h));
    const dist = Math.hypot(dx, dy);
    if (dist <= maxDist && (!closestAdj || dist < closestAdj.dist)) {
      closestAdj = { picture: pic, dist };
    }
  }

  if (bestOverlap) {
    return { picture: bestOverlap.picture, region: normalizedRegionLabel(bestOverlap.nx, bestOverlap.ny) };
  }
  if (closestAdj) {
    return { picture: closestAdj.picture, region: null };
  }
  return null;
}

export function noteModifyPrompt(noteText: string, region: string | null): string {
  const clean = noteText.trim();
  if (!clean) return "";
  return region ? `@1 (${region}): ${clean}` : `@1: ${clean}`;
}

const DIRECTION_WORDS: Record<number, string> = {
  0: "moves right",
  45: "moves down-right",
  90: "moves down",
  135: "moves down-left",
  180: "moves left",
  [-180]: "moves left",
  [-135]: "moves up-left",
  [-90]: "moves up",
  [-45]: "moves up-right",
};

function pointInPicture(p: { x: number; y: number }, pic: MediaItem): boolean {
  return p.x >= pic.x && p.x <= pic.x + pic.w && p.y >= pic.y && p.y <= pic.y + pic.h;
}

export function strokesToMotionPrompt(
  strokes: readonly Stroke[],
  items: readonly MediaItem[],
): { picture: MediaItem; prompt: string; count: number } | null {
  const pictures = items.filter(i => i.kind === "image" && i.w > 0 && i.h > 0);
  if (!strokes.length || !pictures.length) return null;

  let chosenPic: MediaItem | null = null;
  let bestScore = 0;

  for (const pic of pictures) {
    let score = 0;
    for (const s of strokes) {
      for (const pt of s.points) {
        if (pointInPicture(pt, pic)) score++;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      chosenPic = pic;
    }
  }
  if (!chosenPic || bestScore === 0) return null;

  const minLenWorld = 0.08 * Math.min(chosenPic.w, chosenPic.h);
  const valid = strokes
    .filter(s => s.points.length >= 2)
    .map(s => {
      const a = s.points[0];
      const b = s.points[s.points.length - 1];
      const worldChord = Math.hypot(b.x - a.x, b.y - a.y);
      const insideCount = s.points.filter(pt => pointInPicture(pt, chosenPic!)).length;
      return { s, worldChord, touches: insideCount > 0 };
    })
    .filter(entry => entry.touches && entry.worldChord >= minLenWorld)
    .sort((a, b) => b.worldChord - a.worldChord)
    .slice(0, 3);

  if (!valid.length) return null;

  const phrases = valid.map(({ s }) => {
    const norm = s.points.map(pt => ({
      nx: clamp01((pt.x - chosenPic!.x) / chosenPic!.w),
      ny: clamp01((pt.y - chosenPic!.y) / chosenPic!.h),
    }));
    const start = norm[0];
    const end = norm[norm.length - 1];
    const dx = end.nx - start.nx;
    const dy = end.ny - start.ny;
    const chord = Math.hypot(dx, dy);

    let arc = 0;
    const segs: Array<{ vx: number; vy: number }> = [];
    for (let i = 1; i < norm.length; i++) {
      const vx = norm[i].nx - norm[i - 1].nx;
      const vy = norm[i].ny - norm[i - 1].ny;
      const segLen = Math.hypot(vx, vy);
      arc += segLen;
      if (segLen >= 1e-4) segs.push({ vx, vy });
    }

    let signedAngle = 0;
    for (let i = 1; i < segs.length; i++) {
      const a = segs[i - 1];
      const b = segs[i];
      signedAngle += Math.atan2(a.vx * b.vy - a.vy * b.vx, a.vx * b.vx + a.vy * b.vy);
    }

    const rho = chord / Math.max(arc, 1e-6);
    const zone = normalizedRegionLabel(start.nx, start.ny);
    if (Math.abs(signedAngle) >= 1.4 && rho < 0.72) {
      const curve = signedAngle > 0 ? "curves clockwise" : "curves counter-clockwise";
      return `motion starting ${zone} ${curve}`;
    }

    const snapped = Math.round((Math.atan2(dy, dx) * 180) / Math.PI / 45) * 45;
    const dir = DIRECTION_WORDS[snapped] ?? "moves smoothly";
    const speed = chord < 0.22 ? "gently" : chord <= 0.52 ? "steadily" : "rapidly";
    return `subject ${zone} ${dir} ${speed}`;
  });

  const prompt = phrases.map((p, idx) => (idx === 0 ? p.charAt(0).toUpperCase() + p.slice(1) : p)).join(", ") + ".";
  return { picture: chosenPic, prompt, count: valid.length };
}

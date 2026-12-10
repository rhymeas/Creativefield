/* Second opinion on the faces SAM 3 finds for the small-face refine (face-eye-refine.ts).

   SAM 3 asked for "face" marks car doors, wheels, posters and blurred backgrounds with full confidence: a still of a
   copper car in an empty alley (runs fd20e01b, 853efe13, 2026-12-10) gave 4 "faces", two H3 redraws were made and
   rejected, and the next run waited 46-58 s for the card. Raising SAM's threshold did not drop them (same 4 boxes from
   0.25 to 0.6) but dropped real faces.

   Each SAM box is cut out as a square three times its longest side, scaled to 384 px, and the analysis sidecar's face
   analyzer (MediaPipe BlazeFace + FaceMesh, CPU, about 0.1-0.4 s; media-analysis.ts) looks at it. A box counts only when
   a face of score >= 0.7 is found there. Measured on 7 stills: every false box scored none or <= 0.53, the real faces
   0.91-0.98. On the whole picture BlazeFace misses small faces (192 px input), so it confirms crops, it does not search.

   When no worker here has the face analyzer, every SAM box is kept, as before. */
import sharp from "sharp";
import {analyzeMedia} from "./media-analysis";
import type {FaceBox} from "./face-eye-refine";

export const CONFIRM_MIN_SCORE = 0.7;
const CROP_FACTOR = 3, CROP_PX = 384;

/** The square cut-out a box is checked on, inside the picture. */
export function confirmCrop(box: FaceBox, width: number, height: number): {left: number; top: number; side: number} {
  const side = Math.max(1, Math.min(Math.round(Math.max(box.w, box.h) * CROP_FACTOR), width, height));
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  return {
    left: Math.round(Math.min(Math.max(0, cx - side / 2), width - side)),
    top: Math.round(Math.min(Math.max(0, cy - side / 2), height - side)),
    side,
  };
}

type Analyze = (picture: Buffer) => Promise<number[] | undefined>;

/** The boxes the face analyzer confirms, or undefined when it cannot be asked (then the caller keeps all SAM boxes). */
export async function confirmFaces(sourceFile: string, boxes: FaceBox[], width: number, height: number, analyze: Analyze): Promise<FaceBox[] | undefined> {
  const kept: FaceBox[] = [];
  for (const box of boxes) {
    const {left, top, side} = confirmCrop(box, width, height);
    const crop = await sharp(sourceFile).extract({left, top, width: side, height: side}).resize(CROP_PX, CROP_PX).png().toBuffer();
    const scores = await analyze(crop);
    if (!scores) return undefined;
    if (scores.some(score => score >= CONFIRM_MIN_SCORE)) kept.push(box);
  }
  return kept;
}

/** Asks the face analyzer on the local workers (their origins) for the scores of the faces in one picture. */
export function sidecarFaceScores(origins: string[]): Analyze {
  return async picture => {
    const answer = await analyzeMedia(origins, picture, ["face"], {}, {limitMs: 20_000}).catch(() => undefined);
    return answer ? (answer.results.face[0] ?? []).map(face => face.score) : undefined;
  };
}

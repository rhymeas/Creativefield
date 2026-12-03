import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import sharp from "sharp";

const DIR_8: ReadonlyArray<readonly [number, number]> = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0],           [1, 0],
  [-1, 1],  [0, 1],  [1, 1],
];

/**
 * Removes 1 px bright/studio halo on BiRefNet cutouts in two stages:
 * 1. 1 px alpha matting / outer fringe choke (`min4 === 0 -> alpha = 0`, gentle matte taper on semi-transparent rim).
 * 2. 3-pass RGB color decontamination from interior solid pixels (`alpha >= 245`) outward through the rim + 2 px gutter
 *    so canvas bilinear zoom never bleeds trapped background glare across transparent edges.
 */
export function defringeCutoutRgba(rgba: Uint8Array, width: number, height: number): { buffer: Buffer; pixelsDefringed: number } {
  const total = width * height;
  if (width <= 0 || height <= 0 || rgba.length < total * 4) {
    return { buffer: Buffer.from(rgba), pixelsDefringed: 0 };
  }

  const out = Buffer.from(rgba);
  const nextAlpha = new Uint8Array(total);
  let pixelsDefringed = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const a = rgba[idx * 4 + 3];
      if (a === 0) {
        nextAlpha[idx] = 0;
        continue;
      }
      const aL = x > 0 ? rgba[(idx - 1) * 4 + 3] : 0;
      const aR = x + 1 < width ? rgba[(idx + 1) * 4 + 3] : 0;
      const aT = y > 0 ? rgba[(idx - width) * 4 + 3] : 0;
      const aB = y + 1 < height ? rgba[(idx + width) * 4 + 3] : 0;
      const min4 = Math.min(aL, aR, aT, aB);

      let next: number;
      if (min4 === 0) {
        next = 0;
      } else if (a >= 250 && min4 >= 250) {
        next = a;
      } else {
        const tapered = Math.round(Math.min(255, Math.max(0, (min4 - 16) * (255 / 239))));
        next = Math.min(a, tapered);
      }

      if (next !== a) pixelsDefringed++;
      nextAlpha[idx] = next;
      out[idx * 4 + 3] = next;
    }
  }

  let clean = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (nextAlpha[i] >= 245) clean[i] = 1;
  }

  let curRgb = Buffer.from(out);
  for (let pass = 0; pass < 3; pass++) {
    const nextRgb = Buffer.from(curRgb);
    const nextClean = Uint8Array.from(clean);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (clean[idx]) continue;
        let sr = 0, sg = 0, sb = 0, wsum = 0;
        for (const [dx, dy] of DIR_8) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const nIdx = ny * width + nx;
          if (!clean[nIdx]) continue;
          const weight = dx === 0 || dy === 0 ? 2 : 1;
          sr += curRgb[nIdx * 4] * weight;
          sg += curRgb[nIdx * 4 + 1] * weight;
          sb += curRgb[nIdx * 4 + 2] * weight;
          wsum += weight;
        }
        if (wsum > 0) {
          nextRgb[idx * 4] = Math.round(sr / wsum);
          nextRgb[idx * 4 + 1] = Math.round(sg / wsum);
          nextRgb[idx * 4 + 2] = Math.round(sb / wsum);
          nextClean[idx] = 1;
          if (nextAlpha[idx] > 0) pixelsDefringed++;
        }
      }
    }
    curRgb = nextRgb;
    clean = nextClean;
  }

  for (let i = 0; i < total; i++) {
    out[i * 4] = curRgb[i * 4];
    out[i * 4 + 1] = curRgb[i * 4 + 1];
    out[i * 4 + 2] = curRgb[i * 4 + 2];
  }
  return { buffer: out, pixelsDefringed };
}

/** Runs 1 px alpha matting and foreground color decontamination on an RGBA cutout PNG and delivers the result to `use`. */
export async function withDefringedCutout<T>(
  sourceFile: string,
  use: (file: string) => Promise<T>,
): Promise<{ defringe: { applied: boolean; pixelsDefringed: number }; result?: T }> {
  const { data, info } = await sharp(sourceFile).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { buffer, pixelsDefringed } = defringeCutoutRgba(data, info.width, info.height);
  const folder = await mkdtemp(join(dirname(sourceFile), ".defringe-"));
  const outputPath = join(folder, "cutout.png");
  try {
    await sharp(buffer, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toFile(outputPath);
    const result = await use(outputPath);
    return { defringe: { applied: true, pixelsDefringed }, result };
  } finally {
    await unlink(outputPath).catch(() => {});
    await rmdir(folder).catch(() => {});
  }
}


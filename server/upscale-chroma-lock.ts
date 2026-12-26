import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import sharp from "sharp";
import {refineTexture} from "./loophr-detail";

/** Keep the source's shape, shading and colour. Transfer only the change in fine
 * brightness, with a soft limit on displaced edges. The source's own local
 * contrast protects plain areas from grain in a generative redraw. */
export function transferFineLight(source:Buffer, sourceLow:Buffer, clean:Buffer, cleanLow:Buffer):Buffer {
  const out=Buffer.allocUnsafe(source.length);
  for(let i=0;i<source.length;i+=3){
    const r=source[i]-sourceLow[i],g=source[i+1]-sourceLow[i+1],b=source[i+2]-sourceLow[i+2];
    const detailY=.299*(clean[i]-cleanLow[i])+.587*(clean[i+1]-cleanLow[i+1])+.114*(clean[i+2]-cleanLow[i+2]);
    const baseY=.299*r+.587*g+.114*b;
    const texture=Math.min(1,Math.max(Math.abs(r),Math.abs(g),Math.abs(b))/3);
    // Keep the original edge when the proposed change would flip or flatten it.
    const gain=detailY*baseY<0 ? .12 : .78;
    const detail=texture*gain*16*Math.tanh((detailY-.3*baseY)/16);
    for(let c=0;c<3;c++)out[i+c]=Math.round(Math.max(0,Math.min(255,source[i+c]+detail)));
  }
  return out;
}

/**
 * Transfers low-frequency BT.601 Cb/Cr chroma from the original source onto a sharpened
 * candidate image while keeping the candidate's full luminance (`Y`) and high-frequency chroma micro-contrast.
 */
export function chromaLockRgbBuffers(
  sourceLowRgb: Uint8Array,
  outputRgb: Uint8Array,
  outputLowRgb: Uint8Array,
): Buffer {
  const length = outputRgb.length;
  if (length === 0 || sourceLowRgb.length !== length || outputLowRgb.length !== length) {
    return Buffer.from(outputRgb);
  }
  const locked = Buffer.allocUnsafe(length);
  for (let i = 0; i < length; i += 3) {
    const r = outputRgb[i], g = outputRgb[i + 1], b = outputRgb[i + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cbOut = -0.168736 * r - 0.331264 * g + 0.5 * b;
    const crOut = 0.5 * r - 0.418688 * g - 0.081312 * b;

    const slr = sourceLowRgb[i], slg = sourceLowRgb[i + 1], slb = sourceLowRgb[i + 2];
    const cbSrcLow = -0.168736 * slr - 0.331264 * slg + 0.5 * slb;
    const crSrcLow = 0.5 * slr - 0.418688 * slg - 0.081312 * slb;

    const olr = outputLowRgb[i], olg = outputLowRgb[i + 1], olb = outputLowRgb[i + 2];
    const cbOutLow = -0.168736 * olr - 0.331264 * olg + 0.5 * olb;
    const crOutLow = 0.5 * olr - 0.418688 * olg - 0.081312 * olb;

    const cb = cbSrcLow + (cbOut - cbOutLow);
    const cr = crSrcLow + (crOut - crOutLow);

    locked[i] = Math.round(Math.max(0, Math.min(255, y + 1.402 * cr)));
    locked[i + 1] = Math.round(Math.max(0, Math.min(255, y - 0.344136 * cb - 0.714136 * cr)));
    locked[i + 2] = Math.round(Math.max(0, Math.min(255, y + 1.772 * cb)));
  }
  return locked;
}

/**
 * Applies full-image frequency-separated BT.601 ChromaLock to an upscaled image against its original source,
 * keeping target detail intact while preventing eye-color and skin-hue drift.
 */
export async function withUpscaleChromaLock<T>(
  sourceFile: string,
  outputFile: string,
  contentType: "image/png" | "image/jpeg" | "image/webp",
  use: (file: string) => Promise<T>,
  preserveSource=false,
): Promise<{ chromaLock: { applied: boolean; blurSigma: number; fineLight?: boolean }; result?: T }> {
  const { data: outputRgb, info } = await sharp(outputFile)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const width = info.width;
  const height = info.height;
  if (!(width > 0) || !(height > 0)) {
    return { chromaLock: { applied: false, blurSigma: 0 } };
  }

  const blurSigma = preserveSource ? 2 : Math.max(4, Math.min(18, Math.round(Math.min(width, height) * 0.012)));
  const source=sharp(sourceFile);
  if(preserveSource)source.rotate().toColourspace("srgb");
  const sourceRgb = await source
    .resize(width, height, { fit: "fill", kernel: sharp.kernel.lanczos3 })
    .removeAlpha()
    .raw()
    .toBuffer();

  const clean=preserveSource?await sharp(outputRgb,{raw:{width,height,channels:3}}).blur(.7).raw().toBuffer():outputRgb;
  const [sourceLowRgb, outputLowRgb] = await Promise.all([
    sharp(sourceRgb, { raw: { width, height, channels: 3 } }).blur(blurSigma).raw().toBuffer(),
    sharp(clean, { raw: { width, height, channels: 3 } }).blur(blurSigma).raw().toBuffer(),
  ]);

  const locked = preserveSource ? refineTexture(sourceRgb,outputRgb,transferFineLight(sourceRgb,sourceLowRgb,clean,outputLowRgb),width,height)
    : chromaLockRgbBuffers(sourceLowRgb, outputRgb, outputLowRgb);
  const folder = await mkdtemp(join(dirname(outputFile), ".chromalock-"));
  const ext = contentType === "image/jpeg" ? "jpg" : contentType === "image/webp" ? "webp" : "png";
  const tempPath = join(folder, `locked.${ext}`);
  try {
    const pipeline = sharp(locked, { raw: { width, height, channels: 3 } });
    if (contentType === "image/jpeg") {
      await pipeline.jpeg({ quality: 95 }).toFile(tempPath);
    } else if (contentType === "image/webp") {
      await pipeline.webp({ quality: 95 }).toFile(tempPath);
    } else {
      await pipeline.png().toFile(tempPath);
    }
    const result = await use(tempPath);
    return { chromaLock: { applied: true, blurSigma, ...(preserveSource?{fineLight:true}:{}) }, result };
  } finally {
    await unlink(tempPath).catch(() => {});
    await rmdir(folder).catch(() => {});
  }
}

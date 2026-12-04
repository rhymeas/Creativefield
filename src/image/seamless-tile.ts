/** Seamless texture quilting via toroidal half-offset + dynamic-programming minimum-error seam cuts.
 *  Turns an extracted material photo into a tileable square/rectangular texture with zero grid borders. */

const FEATHER_PX = 3;

const l1Rgb = (
  a: Uint8ClampedArray,
  ai: number,
  b: Uint8ClampedArray,
  bi: number,
): number =>
  Math.abs(a[ai] - b[bi]) + Math.abs(a[ai + 1] - b[bi + 1]) + Math.abs(a[ai + 2] - b[bi + 2]);

/** Mean L1 RGB mismatch (0..255) across opposing left/right and top/bottom borders. Lower = more seamlessly tileable. */
export function tileEdgeMismatch(rgba: Uint8ClampedArray, width: number, height: number): number {
  if (width < 2 || height < 2) return 0;
  let sum = 0;
  let count = 0;
  for (let y = 0; y < height; y++) {
    const left = (y * width) * 4;
    const right = (y * width + (width - 1)) * 4;
    sum += l1Rgb(rgba, left, rgba, right) / 3;
    count++;
  }
  for (let x = 0; x < width; x++) {
    const top = x * 4;
    const bottom = ((height - 1) * width + x) * 4;
    sum += l1Rgb(rgba, top, rgba, bottom) / 3;
    count++;
  }
  return count > 0 ? sum / count : 0;
}

function minErrorVerticalSeam(
  err: Float32Array,
  bandW: number,
  height: number,
): Int32Array {
  const dp = new Float32Array(bandW * height);
  for (let x = 0; x < bandW; x++) dp[x] = err[x];
  for (let y = 1; y < height; y++) {
    const row = y * bandW;
    const prev = (y - 1) * bandW;
    for (let x = 0; x < bandW; x++) {
      let best = dp[prev + x];
      if (x > 0 && dp[prev + x - 1] < best) best = dp[prev + x - 1];
      if (x + 1 < bandW && dp[prev + x + 1] < best) best = dp[prev + x + 1];
      dp[row + x] = err[row + x] + best;
    }
  }
  const seam = new Int32Array(height);
  let lastX = 0;
  let bestEnd = Infinity;
  const lastRow = (height - 1) * bandW;
  for (let x = 0; x < bandW; x++) {
    if (dp[lastRow + x] < bestEnd) {
      bestEnd = dp[lastRow + x];
      lastX = x;
    }
  }
  seam[height - 1] = lastX;
  for (let y = height - 2; y >= 0; y--) {
    const prev = y * bandW;
    const cx = seam[y + 1];
    let pick = cx;
    let best = dp[prev + cx];
    if (cx > 0 && dp[prev + cx - 1] < best) {
      best = dp[prev + cx - 1];
      pick = cx - 1;
    }
    if (cx + 1 < bandW && dp[prev + cx + 1] < best) {
      pick = cx + 1;
    }
    seam[y] = pick;
  }
  return seam;
}

/** Quilts `rgba` so its left/right and top/bottom edges wrap seamlessly without visible border discontinuities. */
export function makeSeamlessTile(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: { overlapFraction?: number } = {},
): Uint8ClampedArray {
  if (width < 12 || height < 12) return new Uint8ClampedArray(rgba);

  const overlapFraction = Math.max(0.1, Math.min(0.4, options.overlapFraction ?? 0.28));
  const shiftX = Math.floor(width / 2);
  const shiftY = Math.floor(height / 2);

  // 1. Toroidal half-offset places natural edge seams safely in the middle while outer borders are already seamless.
  const work = new Uint8ClampedArray(rgba.length);
  const yShifted = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < height; y++) {
    const sy = (y + shiftY) % height;
    for (let x = 0; x < width; x++) {
      const sx = (x + shiftX) % width;
      const dst = (y * width + x) * 4;
      const src = (sy * width + sx) * 4;
      work[dst] = rgba[src];
      work[dst + 1] = rgba[src + 1];
      work[dst + 2] = rgba[src + 2];
      work[dst + 3] = rgba[src + 3];

      const syOnly = ((y + shiftY) % height) * width + x;
      const srcY = syOnly * 4;
      yShifted[dst] = rgba[srcY];
      yShifted[dst + 1] = rgba[srcY + 1];
      yShifted[dst + 2] = rgba[srcY + 2];
      yShifted[dst + 3] = rgba[srcY + 3];
    }
  }

  // 2. Patch the center vertical seam around x = shiftX using interior texture from yShifted (centered at x = shiftX).
  const bandW = Math.max(8, Math.min(Math.floor(width / 2), Math.round(width * overlapFraction)));
  const xStart = Math.max(1, shiftX - Math.floor(bandW / 2));
  const xEnd = Math.min(width - 1, xStart + bandW);
  const actualBandW = xEnd - xStart;

  if (actualBandW >= 6) {
    const errV = new Float32Array(actualBandW * height);
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let bx = 0; bx < actualBandW; bx++) {
        const p = (row + xStart + bx) * 4;
        errV[y * actualBandW + bx] = l1Rgb(work, p, yShifted, p);
      }
    }
    // Find minimum-error seam leaving left border of band -> transitioning into interior patch -> back out to right border.
    const halfLeft = Math.max(3, Math.floor(actualBandW / 2));
    const seamL = minErrorVerticalSeam(errV, halfLeft, height);

    const rightW = actualBandW - halfLeft;
    const errVR = new Float32Array(rightW * height);
    for (let y = 0; y < height; y++) {
      for (let bx = 0; bx < rightW; bx++) {
        errVR[y * rightW + bx] = errV[y * actualBandW + halfLeft + bx];
      }
    }
    const seamR = minErrorVerticalSeam(errVR, rightW, height);

    for (let y = 0; y < height; y++) {
      const leftCut = xStart + seamL[y];
      const rightCut = xStart + halfLeft + seamR[y];
      for (let x = xStart; x < xEnd; x++) {
        let t = 0;
        if (x >= leftCut + FEATHER_PX && x <= rightCut - FEATHER_PX) {
          t = 1;
        } else if (x > leftCut - FEATHER_PX && x < leftCut + FEATHER_PX) {
          const u = (x - (leftCut - FEATHER_PX)) / (2 * FEATHER_PX);
          t = 0.5 - 0.5 * Math.cos(Math.PI * u);
        } else if (x > rightCut - FEATHER_PX && x < rightCut + FEATHER_PX) {
          const u = (x - (rightCut - FEATHER_PX)) / (2 * FEATHER_PX);
          t = 0.5 + 0.5 * Math.cos(Math.PI * u);
        }
        if (t <= 0) continue;
        const p = (y * width + x) * 4;
        const inv = 1 - t;
        work[p] = Math.round(work[p] * inv + yShifted[p] * t);
        work[p + 1] = Math.round(work[p + 1] * inv + yShifted[p + 1] * t);
        work[p + 2] = Math.round(work[p + 2] * inv + yShifted[p + 2] * t);
      }
    }
  }

  // 3. Patch the center horizontal seam around y = shiftY using horizontal-quilted original (center columns wrapped cleanly).
  // Reconstruct a horizontally-tiled source (`xOnly`) whose vertical edges already wrap seamlessly while keeping y unshifted!
  const xOnly = new Uint8ClampedArray(rgba);
  if (actualBandW >= 6) {
    // Copy the exact unshifted texture column-wise, wrapping via the same minimum-error quilt along shifted X.
    const xShifted = new Uint8ClampedArray(rgba.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const sx = (x + shiftX) % width;
        const dst = (y * width + x) * 4;
        const src = (y * width + sx) * 4;
        xShifted[dst] = rgba[src];
        xShifted[dst + 1] = rgba[src + 1];
        xShifted[dst + 2] = rgba[src + 2];
        xShifted[dst + 3] = rgba[src + 3];
      }
    }
    const errH = new Float32Array(actualBandW * height);
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let bx = 0; bx < actualBandW; bx++) {
        const p = (row + xStart + bx) * 4;
        errH[y * actualBandW + bx] = l1Rgb(xShifted, p, xOnly, p);
      }
    }
    const halfLeft = Math.max(3, Math.floor(actualBandW / 2));
    const rightW = actualBandW - halfLeft;
    const seamL = minErrorVerticalSeam(errH, halfLeft, height);
    const errHR = new Float32Array(rightW * height);
    for (let y = 0; y < height; y++) {
      for (let bx = 0; bx < rightW; bx++) errHR[y * rightW + bx] = errH[y * actualBandW + halfLeft + bx];
    }
    const seamR = minErrorVerticalSeam(errHR, rightW, height);
    for (let y = 0; y < height; y++) {
      const leftCut = xStart + seamL[y];
      const rightCut = xStart + halfLeft + seamR[y];
      for (let x = 0; x < width; x++) {
        let t = 0;
        if (x >= leftCut + FEATHER_PX && x <= rightCut - FEATHER_PX) t = 1;
        else if (x > leftCut - FEATHER_PX && x < leftCut + FEATHER_PX) {
          t = 0.5 - 0.5 * Math.cos((Math.PI * (x - (leftCut - FEATHER_PX))) / (2 * FEATHER_PX));
        } else if (x > rightCut - FEATHER_PX && x < rightCut + FEATHER_PX) {
          t = 0.5 + 0.5 * Math.cos((Math.PI * (x - (rightCut - FEATHER_PX))) / (2 * FEATHER_PX));
        }
        const p = (y * width + x) * 4;
        const inv = 1 - t;
        xOnly[p] = Math.round(xShifted[p] * inv + xOnly[p] * t);
        xOnly[p + 1] = Math.round(xShifted[p + 1] * inv + xOnly[p + 1] * t);
        xOnly[p + 2] = Math.round(xShifted[p + 2] * inv + xOnly[p + 2] * t);
      }
    }
  }

  // Quilt horizontally-seamless `xOnly` into `work` over center horizontal band around shiftY.
  const bandH = Math.max(8, Math.min(Math.floor(height / 2), Math.round(height * overlapFraction)));
  const yStart = Math.max(1, shiftY - Math.floor(bandH / 2));
  const yEnd = Math.min(height - 1, yStart + bandH);
  const actualBandH = yEnd - yStart;
  if (actualBandH >= 6) {
    // Transpose into (actualBandH x width) so we can reuse minErrorVerticalSeam cleanly!
    const halfTop = Math.max(3, Math.floor(actualBandH / 2));
    const botH = actualBandH - halfTop;
    const errTop = new Float32Array(halfTop * width);
    const errBot = new Float32Array(botH * width);
    for (let x = 0; x < width; x++) {
      for (let by = 0; by < halfTop; by++) {
        const p = ((yStart + by) * width + x) * 4;
        errTop[x * halfTop + by] = l1Rgb(work, p, xOnly, p);
      }
      for (let by = 0; by < botH; by++) {
        const p = ((yStart + halfTop + by) * width + x) * 4;
        errBot[x * botH + by] = l1Rgb(work, p, xOnly, p);
      }
    }
    const seamT = minErrorVerticalSeam(errTop, halfTop, width);
    const seamB = minErrorVerticalSeam(errBot, botH, width);
    for (let x = 0; x < width; x++) {
      const topCut = yStart + seamT[x];
      const botCut = yStart + halfTop + seamB[x];
      for (let y = yStart; y < yEnd; y++) {
        let t = 0;
        if (y >= topCut + FEATHER_PX && y <= botCut - FEATHER_PX) t = 1;
        else if (y > topCut - FEATHER_PX && y < topCut + FEATHER_PX) {
          t = 0.5 - 0.5 * Math.cos((Math.PI * (y - (topCut - FEATHER_PX))) / (2 * FEATHER_PX));
        } else if (y > botCut - FEATHER_PX && y < botCut + FEATHER_PX) {
          t = 0.5 + 0.5 * Math.cos((Math.PI * (y - (botCut - FEATHER_PX))) / (2 * FEATHER_PX));
        }
        if (t <= 0) continue;
        const p = (y * width + x) * 4;
        const inv = 1 - t;
        work[p] = Math.round(work[p] * inv + xOnly[p] * t);
        work[p + 1] = Math.round(work[p + 1] * inv + xOnly[p + 1] * t);
        work[p + 2] = Math.round(work[p + 2] * inv + xOnly[p + 2] * t);
      }
    }
  }

  return work;
}

/** How far a material drop's paste reaches past its outline, judged stretch by stretch. One width for the
 *  whole part left a rim on a neighbour: walk out from each outline point; where the model's change ends within a few
 *  pixels it found the real edge just outside a tight outline and that is kept, where it runs on it is a spill and the
 *  paste ends at the outline. */

/** `near`: a change that has ended this many px out is the part's own edge; so is one that ends within
 *  `walk` px past a picture edge (a handle wider than its outline). `still`: the colour step (of 255) below which a pixel counts as
 *  unchanged. `soft`: the fade at a cut. A picture edge, at least `strong` steps high, up to `snap` px outside the outline
 *  that begins at the outline is cut at its outer side. `smooth`: the outline neighbourhood (px) the decision is averaged over, so no steps
 *  appear. */
export const STRETCH = { near: 5, walk: 12, still: 14, soft: 1.5, snap: 5, strong: 40, smooth: 6 };

const ramp = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** The box average of `values` around every set point of `at`. */
function around(values: Float32Array, at: number[], width: number, height: number, radius: number): Float32Array {
  const sum = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0, row = 0; x < width; x++) {
      row += values[y * width + x];
      sum[(y + 1) * (width + 1) + x + 1] = sum[y * (width + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(width * height);
  for (const i of at) {
    const x = i % width, y = (i / width) | 0;
    const x0 = Math.max(0, x - radius), x1 = Math.min(width, x + radius + 1);
    const y0 = Math.max(0, y - radius), y1 = Math.min(height, y + radius + 1);
    out[i] = sum[y1 * (width + 1) + x1] - sum[y0 * (width + 1) + x1] - sum[y1 * (width + 1) + x0] + sum[y0 * (width + 1) + x0];
  }
  return out;
}

/** The nearest outline point of every pixel (two sweeps). */
function nearest(outline: number[], width: number, height: number): Int32Array {
  const source = new Int32Array(width * height).fill(-1), best = new Float64Array(width * height).fill(Infinity);
  for (const i of outline) { source[i] = i; best[i] = 0; }
  const take = (i: number, x: number, y: number, dx: number, dy: number) => {
    const xx = x + dx, yy = y + dy;
    if (xx < 0 || yy < 0 || xx >= width || yy >= height) return;
    const s = source[yy * width + xx];
    if (s < 0) return;
    const d = (x - (s % width)) ** 2 + (y - ((s / width) | 0)) ** 2;
    if (d < best[i]) { best[i] = d; source[i] = s; }
  };
  for (const way of [1, -1]) {
    for (let k = 0; k < width * height; k++) {
      const i = way > 0 ? k : width * height - 1 - k, x = i % width, y = (i / width) | 0;
      take(i, x, y, -way, 0);
      take(i, x, y, -way, -way);
      take(i, x, y, 0, -way);
      take(i, x, y, way, -way);
    }
  }
  return source;
}

/** `alpha` (the paste as it would be), ended at the outline along every stretch where the model's change runs on.
 *  `mask` is the part (1 inside), `dist` the distance of each pixel from it. Outside what is kept the alpha is 0. */
export function stretchAlpha(o: {
  alpha: Uint8ClampedArray;
  generated: Uint8ClampedArray;
  original: Uint8ClampedArray;
  mask: Uint8Array;
  dist: Float32Array;
  width: number;
  height: number;
}): Uint8ClampedArray {
  const { alpha, generated, original, mask, dist, width, height } = o;
  const total = width * height;
  const at = (x: number, y: number) => y * width + x;
  const inImage = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height;
  const changed = (x: number, y: number) => {
    let sum = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!inImage(x + dx, y + dy)) continue;
        const p = at(x + dx, y + dy) * 4;
        sum += Math.max(Math.abs(generated[p] - original[p]), Math.abs(generated[p + 1] - original[p + 1]), Math.abs(generated[p + 2] - original[p + 2]));
        n++;
      }
    }
    return sum / n;
  };

  const outline: number[] = [];
  const counted = new Float32Array(total), found = new Float32Array(total), ends = new Float32Array(total), edge = new Float32Array(total);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = at(x, y);
      if (!mask[i] || !((x > 0 && !mask[i - 1]) || (x < width - 1 && !mask[i + 1]) || (y > 0 && !mask[i - width]) || (y < height - 1 && !mask[i + width]))) continue;
      outline.push(i);
      counted[i] = 1;
      /* Outward: away from the part's pixels around this point. */
      let nx = 0, ny = 0;
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          if (inImage(x + dx, y + dy) && mask[at(x + dx, y + dy)]) { nx -= dx; ny -= dy; }
        }
      }
      const length = Math.hypot(nx, ny);
      if (!length) continue;
      nx /= length;
      ny /= length;
      const point = (t: number): [number, number] => [Math.round(x + nx * t), Math.round(y + ny * t)];
      /* The colour step of the picture across distance t (a yellow glint on a pale wall has no step in brightness). */
      const rise = (t: number) => {
        const [ax, ay] = point(t - 1), [bx, by] = point(t + 1);
        if (!inImage(ax, ay) || !inImage(bx, by)) return 0;
        const a = at(ax, ay) * 4, b = at(bx, by) * 4;
        return Math.max(Math.abs(original[b] - original[a]), Math.abs(original[b + 1] - original[a + 1]), Math.abs(original[b + 2] - original[a + 2]));
      };
      let end = 0;
      for (let t = 1; t <= STRETCH.walk && !end; t++) {
        const [qx, qy] = point(t), [rx, ry] = point(t + 2);
        /* The picture's side, or the part again (a narrow gap): nothing to run on to. */
        if (!inImage(qx, qy) || (t > 2 && !!mask[at(qx, qy)]) || (changed(qx, qy) < STRETCH.still && (!inImage(rx, ry) || changed(rx, ry) < STRETCH.still))) end = t;
      }
      /* A picture edge on the way, past the outline's own, is the side of the part the outline missed. */
      let side = false;
      for (let t = 3; t <= end && !side; t++) side = rise(t) > STRETCH.strong;
      if (end && (end <= STRETCH.near || side)) {
        found[i] = 1;
        ends[i] = end + 1;
        continue;
      }
      /* The outer side of a picture edge that begins at the outline: the part reaches that far. */
      let t = 0;
      while (t <= 2 && rise(t) <= STRETCH.strong) t++;
      if (t > 2) continue;
      while (t < STRETCH.snap && rise(t + 1) > STRETCH.strong) t++;
      edge[i] = t;
    }
  }

  const counts = around(counted, outline, width, height, STRETCH.smooth);
  const keeps = around(found, outline, width, height, STRETCH.smooth);
  const reaches = around(ends, outline, width, height, STRETCH.smooth);
  const edges = around(edge, outline, width, height, STRETCH.smooth);
  const source = nearest(outline, width, height);
  const out = new Uint8ClampedArray(total);
  const widest = STRETCH.walk + 1;
  for (let i = 0; i < total; i++) {
    if (mask[i]) { out[i] = 255; continue; }
    const s = source[i], d = dist[i];
    if (s < 0 || d > widest + 1) continue;
    const cutAt = edges[s] / counts[s];
    const cut = 1 - ramp(cutAt, cutAt + STRETCH.soft, d);
    /* Mostly kept neighbours keep in full: a few doubtful points must not pull a wider edge back into the part. */
    const reach = cutAt + (keeps[s] ? ramp(0.15, 0.6, keeps[s] / counts[s]) * (reaches[s] / keeps[s] - cutAt) : 0);
    const kept = (alpha[i] / 255) * (1 - ramp(reach - 1, reach + 0.5, d));
    out[i] = Math.round(Math.max(cut, kept) * 255);
  }
  return out;
}

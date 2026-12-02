// CreativeField: motion chromatic aberration (user 2026-11-30: "add motion chromatic aberration effects for fast
// scenes"). Unlike "RGB split", which splits the whole frame on a curve, this one measures the movement in the picture
// below: every frame is compared with the one before it, block by block, and only what moves fast gets a colour fringe,
// pulled along its own direction. Still parts and slow shots stay clean, so the clip can sit over a whole action
// sequence and it only shows on the fast moments.
//
// It is an ordinary VFX module (vfx-runtime.js contract). The contract hands a module only the picture below frame k,
// so the module keeps the previous one itself. A render draws k = 0, 1, 2 ... in a fresh runtime, so the take is the
// same every time; in the viewer, playing and scrubbing give neighbouring frames (up to four apart), and after a jump
// the fringe waits for the next frame. The helpers below are plain functions: the module's source is made from their
// text (fn.toString()), and test-cf-vfx.mjs runs the same functions on synthetic pictures.

/** Grey values (0..255) of RGBA pixels. */
export function luma(data, n) {
  const out = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) out[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  return out;
}

/** The movement of each B x B block from grey picture a to grey picture b (both aw x ah), in pixels a frame, searched
 *  up to R pixels each way, refined below a pixel. Flat blocks (nothing to follow) count as still. */
export function motionField(a, b, aw, ah, B, R) {
  const gx = Math.max(1, Math.floor(aw / B)), gy = Math.max(1, Math.floor(ah / B));
  const ox = Math.floor((aw - gx * B) / 2), oy = Math.floor((ah - gy * B) / 2);
  const vx = new Float32Array(gx * gy), vy = new Float32Array(gx * gy);
  const side = 2 * R + 1, sad = new Float32Array(side * side);
  const at = (x, y) => a[Math.min(ah - 1, Math.max(0, y)) * aw + Math.min(aw - 1, Math.max(0, x))];
  for (let by = 0; by < gy; by++) for (let bx = 0; bx < gx; bx++) {
    const x0 = ox + bx * B, y0 = oy + by * B;
    let sum = 0, sq = 0;
    for (let y = 0; y < B; y++) for (let x = 0; x < B; x++) { const v = b[(y0 + y) * aw + x0 + x]; sum += v; sq += v * v; }
    const mean = sum / (B * B);
    if (sq / (B * B) - mean * mean < 40) continue;            // flat: no edge to follow
    let best = Infinity, bdx = 0, bdy = 0;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      let s = 0;
      for (let y = 0; y < B; y++) for (let x = 0; x < B; x++) s += Math.abs(b[(y0 + y) * aw + x0 + x] - at(x0 + x - dx, y0 + y - dy));
      if (dx === 0 && dy === 0) s *= 0.95;                      // a tie is still, not a move
      sad[(dy + R) * side + dx + R] = s;
      if (s < best) { best = s; bdx = dx; bdy = dy; }
    }
    if (!bdx && !bdy) continue;                                 // still: no sub-pixel drift either
    // Below a pixel: a parabola through the best match and its two neighbours, each way.
    const fit = (l, m, r) => { const d = l - 2 * m + r; return d > 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * d))) : 0; };
    const i = (bdy + R) * side + bdx + R;
    const sx = Math.abs(bdx) < R ? fit(sad[i - 1], sad[i], sad[i + 1]) : 0;
    const sy = Math.abs(bdy) < R ? fit(sad[i - side], sad[i], sad[i + side]) : 0;
    vx[by * gx + bx] = bdx + sx; vy[by * gx + bx] = bdy + sy;
  }
  // A little smoothing across neighbouring blocks, so block edges do not show in the fringe.
  const sm = (v) => {
    const out = new Float32Array(v.length);
    for (let y = 0; y < gy; y++) for (let x = 0; x < gx; x++) {
      let s = 0, n = 0;
      for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        const xx = x + k, yy = y + j;
        if (xx >= 0 && yy >= 0 && xx < gx && yy < gy) { s += v[yy * gx + xx] * (j || k ? 1 : 2); n += j || k ? 1 : 2; }
      }
      out[y * gx + x] = s / n;
    }
    return out;
  };
  return { gx, gy, vx: sm(vx), vy: sm(vy) };
}

/** Red pulled one way and blue the other along each block's offset (dx, dy in output pixels, gx x gy blocks, eased
 *  between block centres); green stays. smear (0..1) spreads the two colours into a short trail. */
export function splitChannels(src, out, w, h, gx, gy, dx, dy, smear) {
  const bw = w / gx, bh = h / gy, rx = new Float32Array(gx), ry = new Float32Array(gx);
  const taps = [1, 1 - smear * 0.5, 1 - smear];
  const px = (x, y) => (Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x)))) * 4;
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, (y + 0.5) / bh - 0.5), y0 = Math.min(gy - 1, Math.floor(fy)), y1 = Math.min(gy - 1, y0 + 1), ty = Math.min(1, fy - y0);
    for (let b = 0; b < gx; b++) {
      rx[b] = dx[y0 * gx + b] * (1 - ty) + dx[y1 * gx + b] * ty;
      ry[b] = dy[y0 * gx + b] * (1 - ty) + dy[y1 * gx + b] * ty;
    }
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, (x + 0.5) / bw - 0.5), x0 = Math.min(gx - 1, Math.floor(fx)), x1 = Math.min(gx - 1, x0 + 1), tx = Math.min(1, fx - x0);
      const ox = rx[x0] * (1 - tx) + rx[x1] * tx, oy = ry[x0] * (1 - tx) + ry[x1] * tx;
      const i = (y * w + x) * 4;
      out[i + 1] = src[i + 1]; out[i + 3] = 255;
      if (Math.abs(ox) + Math.abs(oy) < 0.5) { out[i] = src[i]; out[i + 2] = src[i + 2]; continue; }
      let r = 0, bl = 0;
      for (const t of taps) { r += src[px(x - ox * t, y - oy * t)]; bl += src[px(x + ox * t, y + oy * t) + 2]; }
      out[i] = r / 3; out[i + 2] = bl / 3;
    }
  }
}

const SOURCE = `export const meta = { controls: {
  amount: { type: 'number', min: 0.1, max: 2, step: 0.05, default: 0.6, label: 'Amount' },
  from: { type: 'number', min: 0, max: 1, step: 0.02, default: 0.12, label: 'Starts at speed' },
  widest: { type: 'number', min: 0.002, max: 0.03, step: 0.001, default: 0.012, label: 'Widest split' },
  smear: { type: 'number', min: 0, max: 1, step: 0.05, default: 0.5, label: 'Trail' },
} };
${luma.toString()}
${motionField.toString()}
${splitChannels.toString()}
let prev = null, prevK = -99, field = null, small = null, read = null;
export function frame(env, k) {
  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env, p = env.params;
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.filter = 'none';
  c.clearRect(0, 0, w, h);
  if (!env.below) { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); prev = null; field = null; return; }
  // The movement, measured on a small grey copy: 96 pixels wide whatever the frame size, so preview and render agree.
  const aw = 96, ah = Math.max(16, Math.round(aw * h / w));
  small = small && small.width === aw && small.height === ah ? small : new OffscreenCanvas(aw, ah);
  const sg = small.getContext('2d', { willReadFrequently: true });
  sg.drawImage(env.below, 0, 0, aw, ah);
  const cur = luma(sg.getImageData(0, 0, aw, ah).data, aw * ah);
  const gap = k - prevK;
  if (gap !== 0) {
    if (prev && prev.length === cur.length && gap >= 1 && gap <= 4) {
      const f = motionField(prev, cur, aw, ah, 8, 8);
      for (let i = 0; i < f.vx.length; i++) { f.vx[i] /= gap; f.vy[i] /= gap; }
      if (field && field.vx.length === f.vx.length) {          // rises fast, falls a little slower
        for (let i = 0; i < f.vx.length; i++) { f.vx[i] = 0.65 * f.vx[i] + 0.35 * field.vx[i]; f.vy[i] = 0.65 * f.vy[i] + 0.35 * field.vy[i]; }
      }
      field = f;
    } else field = null;
    prev = cur; prevK = k;
  }
  c.drawImage(env.below, 0, 0, w, h);
  if (!field) return;
  // Each block's split: its move a frame times Amount, only above the start speed (frame widths a second), and
  // never wider than Widest split.
  const n = field.vx.length, dx = new Float32Array(n), dy = new Float32Array(n), scale = w / aw, fps = env.fps || 24;
  const from = p.from, to = p.from * 1.6 + 0.04;
  let any = false;
  for (let i = 0; i < n; i++) {
    const len = Math.hypot(field.vx[i], field.vy[i]);
    if (!len) continue;
    const speed = len / aw * fps, t = Math.max(0, Math.min(1, (speed - from) / (to - from))), gate = t * t * (3 - 2 * t);
    const d = Math.min(len * scale * p.amount, w * p.widest) * gate;
    dx[i] = field.vx[i] / len * d; dy[i] = field.vy[i] / len * d;
    if (d >= 0.5) any = true;
  }
  if (!any) return;
  read = read && read.width === w && read.height === h ? read : new OffscreenCanvas(w, h);
  const rg = read.getContext('2d', { willReadFrequently: true });
  rg.drawImage(env.below, 0, 0, w, h);
  const src = rg.getImageData(0, 0, w, h).data, img = c.createImageData(w, h);
  splitChannels(src, img.data, w, h, field.gx, field.gy, dx, dy, p.smear);
  c.putImageData(img, 0, 0);
}
`;

export const MOTION_LOOKS = [
  { id: "motionrgb", name: "Motion aberration", group: "Motion", seconds: 3,
    about: "Chromatic aberration that follows movement: fast parts get a colour fringe along their direction, still parts stay clean",
    source: SOURCE },
];

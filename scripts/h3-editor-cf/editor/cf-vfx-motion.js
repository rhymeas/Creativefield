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
 *  up to R pixels each way via Diamond Search + early-exit SAD, refined below a pixel. Flat blocks count as still. */
export function motionField(a, b, aw, ah, B, R) {
  const gx = Math.max(1, Math.floor(aw / B)), gy = Math.max(1, Math.floor(ah / B));
  const ox = Math.floor((aw - gx * B) / 2), oy = Math.floor((ah - gy * B) / 2);
  const vx = new Float32Array(gx * gy), vy = new Float32Array(gx * gy);
  const pw = aw + 2 * R, ph = ah + 2 * R;
  const pad = new Float32Array(pw * ph);
  for (let y = 0; y < ph; y++) {
    const sy = Math.min(ah - 1, Math.max(0, y - R)) * aw;
    const dy = y * pw;
    for (let x = 0; x < pw; x++) pad[dy + x] = a[sy + Math.min(aw - 1, Math.max(0, x - R))];
  }
  const side = 2 * R + 1, seen = new Int32Array(side * side), sad = new Float32Array(side * side);
  let stamp = 0;
  const LDSP = [[0, -2], [1, -1], [2, 0], [1, 1], [0, 2], [-1, 1], [-2, 0], [-1, -1]];
  const SDSP = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const area = B * B;
  for (let by = 0; by < gy; by++) for (let bx = 0; bx < gx; bx++) {
    const x0 = ox + bx * B, y0 = oy + by * B;
    let sum = 0, sq = 0;
    for (let y = 0; y < B; y++) {
      const row = (y0 + y) * aw + x0;
      for (let x = 0; x < B; x++) { const v = b[row + x]; sum += v; sq += v * v; }
    }
    const mean = sum / area;
    if (sq / area - mean * mean < 40) continue;            // flat: no edge to follow
    stamp++;
    const evalAt = (dx, dy, best) => {
      const key = (dy + R) * side + dx + R;
      if (seen[key] === stamp) return sad[key];
      let s = 0;
      const ax0 = x0 + R - dx, ay0 = y0 + R - dy;
      for (let y = 0; y < B; y++) {
        const br = (y0 + y) * aw + x0, ar = (ay0 + y) * pw + ax0;
        for (let x = 0; x < B; x++) s += Math.abs(b[br + x] - pad[ar + x]);
        if (s >= best && dx !== 0 && dy !== 0) return Infinity;
      }
      if (dx === 0 && dy === 0) s *= 0.95;                 // a tie is still, not a move
      seen[key] = stamp;
      sad[key] = s;
      return s;
    };
    let bdx = 0, bdy = 0, best = evalAt(0, 0, Infinity);
    for (let iter = 0; iter < R + 2; iter++) {
      let moved = false, cx = bdx, cy = bdy;
      for (let k = 0; k < 8; k++) {
        const dx = cx + LDSP[k][0], dy = cy + LDSP[k][1];
        if (Math.abs(dx) > R || Math.abs(dy) > R) continue;
        const s = evalAt(dx, dy, best);
        if (s < best) { best = s; bdx = dx; bdy = dy; moved = true; }
      }
      if (!moved) break;
    }
    for (let k = 0; k < 4; k++) {
      const dx = bdx + SDSP[k][0], dy = bdy + SDSP[k][1];
      if (Math.abs(dx) > R || Math.abs(dy) > R) continue;
      const s = evalAt(dx, dy, best);
      if (s < best) { best = s; bdx = dx; bdy = dy; }
    }
    if (!bdx && !bdy) continue;                            // still: no sub-pixel drift either
    const fit = (l, m, r) => { const d = l - 2 * m + r; return d > 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * d))) : 0; };
    const sx = Math.abs(bdx) < R ? fit(evalAt(bdx - 1, bdy, Infinity), best, evalAt(bdx + 1, bdy, Infinity)) : 0;
    const sy = Math.abs(bdy) < R ? fit(evalAt(bdx, bdy - 1, Infinity), best, evalAt(bdx, bdy + 1, Infinity)) : 0;
    vx[by * gx + bx] = bdx + sx; vy[by * gx + bx] = bdy + sy;
  }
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
  const t1 = 1, t2 = 1 - smear * 0.5, t3 = 1 - smear;
  const x0L = new Int32Array(w), x1L = new Int32Array(w), txL = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const fx = Math.max(0, (x + 0.5) / bw - 0.5), x0 = Math.min(gx - 1, fx | 0);
    x0L[x] = x0; x1L[x] = Math.min(gx - 1, x0 + 1); txL[x] = Math.min(1, fx - x0);
  }
  const wm1 = w - 1, hm1 = h - 1;
  const src32 = src.buffer && !(src.byteOffset & 3) && !(out.byteOffset & 3) ? new Uint32Array(src.buffer, src.byteOffset, w * h) : null;
  const out32 = src32 ? new Uint32Array(out.buffer, out.byteOffset, w * h) : null;
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, (y + 0.5) / bh - 0.5), y0 = Math.min(gy - 1, fy | 0), y1 = Math.min(gy - 1, y0 + 1), ty = Math.min(1, fy - y0);
    const r0 = y0 * gx, r1 = y1 * gx, ity = 1 - ty;
    for (let b = 0; b < gx; b++) {
      rx[b] = dx[r0 + b] * ity + dx[r1 + b] * ty;
      ry[b] = dy[r0 + b] * ity + dy[r1 + b] * ty;
    }
    const rowPix = y * w;
    for (let x = 0; x < w; x++) {
      const a0 = x0L[x], a1 = x1L[x], tx = txL[x], itx = 1 - tx;
      const ox = rx[a0] * itx + rx[a1] * tx, oy = ry[a0] * itx + ry[a1] * tx;
      const pid = rowPix + x, i = pid * 4;
      if (Math.abs(ox) + Math.abs(oy) < 0.5) {
        if (out32) { out32[pid] = src32[pid] | 0xff000000; }
        else { out[i] = src[i]; out[i + 1] = src[i + 1]; out[i + 2] = src[i + 2]; out[i + 3] = 255; }
        continue;
      }
      out[i + 1] = src[i + 1]; out[i + 3] = 255;
      const rx1 = Math.min(wm1, Math.max(0, Math.round(x - ox * t1))), ry1 = Math.min(hm1, Math.max(0, Math.round(y - oy * t1)));
      const rx2 = Math.min(wm1, Math.max(0, Math.round(x - ox * t2))), ry2 = Math.min(hm1, Math.max(0, Math.round(y - oy * t2)));
      const rx3 = Math.min(wm1, Math.max(0, Math.round(x - ox * t3))), ry3 = Math.min(hm1, Math.max(0, Math.round(y - oy * t3)));
      const bx1 = Math.min(wm1, Math.max(0, Math.round(x + ox * t1))), by1 = Math.min(hm1, Math.max(0, Math.round(y + oy * t1)));
      const bx2 = Math.min(wm1, Math.max(0, Math.round(x + ox * t2))), by2 = Math.min(hm1, Math.max(0, Math.round(y + oy * t2)));
      const bx3 = Math.min(wm1, Math.max(0, Math.round(x + ox * t3))), by3 = Math.min(hm1, Math.max(0, Math.round(y + oy * t3)));
      out[i] = ((src[(ry1 * w + rx1) * 4] + src[(ry2 * w + rx2) * 4] + src[(ry3 * w + rx3) * 4]) / 3) | 0;
      out[i + 2] = ((src[(by1 * w + bx1) * 4 + 2] + src[(by2 * w + bx2) * 4 + 2] + src[(by3 * w + bx3) * 4 + 2]) / 3) | 0;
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
let prev = null, prevK = -99, field = null, small = null, read = null, gpu = null;
function splitGpu(below, w, h, gx, gy, dx, dy, smear) {
  try {
    if (!gpu) {
      const cv = new OffscreenCanvas(w, h);
      const gl = cv.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true });
      if (!gl) { gpu = false; return null; }
      const vs = gl.createShader(gl.VERTEX_SHADER);
      gl.shaderSource(vs, '#version 300 es\\nin vec2 p;out vec2 uv;void main(){uv=p*0.5+0.5;uv.y=1.0-uv.y;gl_Position=vec4(p,0,1);}');
      gl.compileShader(vs);
      const fs = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(fs, '#version 300 es\\nprecision highp float;uniform sampler2D tex,vel;uniform vec2 inv;uniform float smear;in vec2 uv;out vec4 o;void main(){vec2 v=texture(vel,uv).xy;vec4 g=texture(tex,uv);if(abs(v.x)+abs(v.y)<0.5){o=vec4(g.rgb,1.0);return;}vec2 d=v*inv;float t2=1.0-smear*0.5,t3=1.0-smear;float r=(texture(tex,clamp(uv-d,0.0,1.0)).r+texture(tex,clamp(uv-d*t2,0.0,1.0)).r+texture(tex,clamp(uv-d*t3,0.0,1.0)).r)/3.0;float b=(texture(tex,clamp(uv+d,0.0,1.0)).b+texture(tex,clamp(uv+d*t2,0.0,1.0)).b+texture(tex,clamp(uv+d*t3,0.0,1.0)).b)/3.0;o=vec4(r,g.g,b,1.0);}');
      gl.compileShader(fs);
      const pr = gl.createProgram();
      gl.attachShader(pr, vs); gl.attachShader(pr, fs); gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { gpu = false; return null; }
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(pr, 'p');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const tex = gl.createTexture(), vel = gl.createTexture();
      for (const [t, f] of [[tex, gl.LINEAR], [vel, gl.LINEAR]]) {
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
      }
      gl.getExtension('OES_texture_float_linear');
      gpu = { cv, gl, pr, tex, vel, rg: new Float32Array(gx * gy * 2) };
    }
    if (!gpu) return null;
    const { cv, gl, pr, tex, vel } = gpu;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    if (gpu.rg.length !== gx * gy * 2) gpu.rg = new Float32Array(gx * gy * 2);
    const rg = gpu.rg;
    for (let i = 0; i < dx.length; i++) { rg[i * 2] = dx[i]; rg[i * 2 + 1] = dy[i]; }
    gl.viewport(0, 0, w, h); gl.useProgram(pr);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, below);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, vel);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, gx, gy, 0, gl.RG, gl.FLOAT, rg);
    gl.uniform1i(gl.getUniformLocation(pr, 'tex'), 0);
    gl.uniform1i(gl.getUniformLocation(pr, 'vel'), 1);
    gl.uniform2f(gl.getUniformLocation(pr, 'inv'), 1 / w, 1 / h);
    gl.uniform1f(gl.getUniformLocation(pr, 'smear'), smear);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return cv;
  } catch (_) { gpu = false; return null; }
}
export function frame(env, k) {
  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env, p = env.params;
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.filter = 'none';
  c.clearRect(0, 0, w, h);
  if (!env.below) { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); prev = null; field = null; return; }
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
      if (field && field.vx.length === f.vx.length) {
        for (let i = 0; i < f.vx.length; i++) { f.vx[i] = 0.65 * f.vx[i] + 0.35 * field.vx[i]; f.vy[i] = 0.65 * f.vy[i] + 0.35 * field.vy[i]; }
      }
      field = f;
    } else field = null;
    prev = cur; prevK = k;
  }
  if (!field) { c.drawImage(env.below, 0, 0, w, h); return; }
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
  if (!any) { c.drawImage(env.below, 0, 0, w, h); return; }
  const drawn = splitGpu(env.below, w, h, field.gx, field.gy, dx, dy, p.smear);
  if (drawn) { c.drawImage(drawn, 0, 0, w, h); return; }
  c.drawImage(env.below, 0, 0, w, h);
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

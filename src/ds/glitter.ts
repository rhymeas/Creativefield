/* Glitter: pressing a main action sends a dot-matrix trail from the button along the box it sits in: left along a
   bar (the CommandBar), up a side panel (a panel's Generate at its foot). Sparks leave the button's edge, light the
   dots they cross, and the trail twinkles out in about a second. Canvas only, in the accent; nothing with reduced
   motion. "auto" picks the side of the button with the most room inside its box. */
export type GlitterDirection = "auto" | "left" | "up" | "burst";
const GLITTER_HOSTS = ".ds-commandbar, .ds-panel, .ds-dock, .ds-dialog, .ds-toolbar, .ds-block, aside, section, main";
const GLITTER_STUDIO_PANELS = ".ds-panel, .ds-dock";

/** Chooses the glitter pattern: Studio panels keep directional trails ("left"/"up"), whereas Canvas, Simple/Freeform and floating bars emit a 360° burst. */
export function resolveGlitterMode(direction: GlitterDirection, inStudioPanel: boolean, roomLeft: number, roomUp: number): "left" | "up" | "burst" {
  if (direction !== "auto") return direction;
  if (!inStudioPanel) return "burst";
  return roomLeft >= roomUp ? "left" : "up";
}

export function emitGlitter(button: HTMLElement | null, direction: GlitterDirection = "auto") {
  if (!button || typeof window === "undefined" || typeof document === "undefined") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const box = button.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const host = (button.parentElement?.closest(GLITTER_HOSTS) as HTMLElement | null)?.getBoundingClientRect()
    ?? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const styles = getComputedStyle(button);
  /* The trail is a glow, so it takes the glow colour (CreativeField yellow), not the blue accent. */
  const accent = styles.getPropertyValue("--brand").trim() || styles.getPropertyValue("--accent").trim() || "currentColor";
  const core = styles.getPropertyValue("--text-primary").trim() || accent;
  const scale = parseFloat(styles.getPropertyValue("--ui-scale")) || 1;
  const gap = 4 * scale, pad = 56 * scale, maxReach = 760 * scale;
  const roomLeft = box.left - host.left - gap, roomUp = box.top - host.top - gap;
  const mode = resolveGlitterMode(direction, !!button.closest(GLITTER_STUDIO_PANELS), roomLeft, roomUp);
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const step = 7 * scale;
  const smooth = (a: number, b: number, v: number) => { const k = Math.min(1, Math.max(0, (v - a) / (b - a))); return k * k * (3 - 2 * k); };

  if (mode === "burst") {
    const halfW = box.width / 2, halfH = box.height / 2;
    const cx = box.left + halfW, cy = box.top + halfH;
    const reach = 150 * scale;
    const x0 = Math.max(0, cx - halfW - reach), y0 = Math.max(0, cy - halfH - reach);
    const x1 = Math.min(window.innerWidth, cx + halfW + reach), y1 = Math.min(window.innerHeight, cy + halfH + reach);
    const rect = { left: x0, top: y0, width: x1 - x0, height: y1 - y0 };
    if (rect.width < 4 || rect.height < 4) return;
    const canvas = document.createElement("canvas");
    canvas.className = "ds-glitter";
    canvas.setAttribute("aria-hidden", "true");
    Object.assign(canvas.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    canvas.width = Math.round(rect.width * ratio);
    canvas.height = Math.round(rect.height * ratio);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    document.body.appendChild(canvas);
    const cols = Math.floor(rect.width / step), rows = Math.floor(rect.height / step);
    const ox = (rect.width - (cols - 1) * step) / 2, oy = (rect.height - (rows - 1) * step) / 2;
    const dots: Array<{ x: number; y: number; dist: number; seed: number; phase: number }> = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = ox + c * step, y = oy + r * step;
      const dx = Math.max(0, Math.abs(rect.left + x - cx) - halfW);
      const dy = Math.max(0, Math.abs(rect.top + y - cy) - halfH);
      const dist = Math.hypot(dx, dy);
      dots.push({ x, y, dist: dist <= gap * 0.5 || dist > reach ? -1 : dist, seed: Math.random(), phase: Math.random() * Math.PI * 2 });
    }
    const sparks = Array.from({ length: 64 }, (_, index) => {
      const angle = (index / 64) * Math.PI * 2 + (Math.random() - 0.5) * 0.16;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const edge = Math.min(Math.abs(cos) > 1e-4 ? (halfW + gap) / Math.abs(cos) : Infinity, Math.abs(sin) > 1e-4 ? (halfH + gap) / Math.abs(sin) : Infinity);
      return { cos, sin, edge, drift: (Math.random() - 0.5) * 18 * scale, speed: 0.55 + Math.random() * 0.6, born: Math.random() * 0.18, life: 0.42 + Math.random() * 0.33 };
    });
    const duration = 980, began = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, (now - began) / duration);
      ctx.clearRect(0, 0, rect.width, rect.height);
      const front = reach * (1 - Math.pow(1 - t, 2.5)) * 1.08, fade = 1 - smooth(0.55, 1, t);
      const lit = new Map<number, number>();
      for (const s of sparks) {
        const age = (t - s.born) / s.life;
        if (age < 0 || age > 1) continue;
        const travel = s.edge + (1 - Math.pow(1 - age, 2)) * reach * s.speed;
        const sx = cx + s.cos * travel - s.sin * s.drift * age - rect.left;
        const sy = cy + s.sin * travel + s.cos * s.drift * age - rect.top;
        const c = Math.round((sx - ox) / step), r = Math.round((sy - oy) / step);
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        const key = r * cols + c;
        lit.set(key, Math.max(lit.get(key) ?? 0, 1 - age));
      }
      for (let i = 0; i < dots.length; i++) {
        const dot = dots[i];
        if (dot.dist < 0) continue;
        const near = Math.pow(Math.max(0, 1 - dot.dist / reach), 0.8);
        const base = dot.dist < front ? 0.16 * near * fade : 0;
        const wave = dot.seed < 0.65 ? Math.exp(-(((dot.dist - front) / (step * 2.6)) ** 2)) * near * fade : 0;
        const twinkle = dot.dist < front && dot.seed > 0.72 ? (0.5 + 0.5 * Math.sin(dot.phase + t * 42)) * 0.85 * near * fade : 0;
        const a = Math.min(1, base + wave + twinkle + (lit.get(i) ?? 0) * near);
        if (a < 0.02) continue;
        const size = (1.2 + a * 1.8) * scale;
        ctx.globalAlpha = a;
        ctx.fillStyle = accent;
        ctx.fillRect(dot.x - size / 2, dot.y - size / 2, size, size);
        if (a > 0.68) { ctx.globalAlpha = (a - 0.68) * 2.4; ctx.fillStyle = core; ctx.fillRect(dot.x - scale / 2, dot.y - scale / 2, scale, scale); }
      }
      if (t < 1) requestAnimationFrame(frame);
      else canvas.remove();
    };
    requestAnimationFrame(frame);
    return;
  }

  const leftward = mode === "left";
  // With too little room inside its box, the trail runs past it for a short, fixed length.
  const room = leftward ? roomLeft : roomUp;
  const length = Math.min(room > 40 * scale ? room : 220 * scale, maxReach);
  // The trail is as wide as the button's side of the box, at most a little wider than the button.
  const c0 = leftward ? Math.max(host.top, box.top - pad) : Math.max(host.left, box.left - pad);
  const c1 = leftward ? Math.min(host.bottom, box.bottom + pad) : Math.min(host.right, box.right + pad);
  const span0 = leftward ? box.top : box.left, span1 = leftward ? box.bottom : box.right;
  const start = (leftward ? box.left : box.top) - gap;
  const rect = leftward
    ? { left: start - length, top: c0, width: length, height: c1 - c0 }
    : { left: c0, top: start - length, width: c1 - c0, height: length };
  if (rect.width < 4 || rect.height < 4) return;
  const canvas = document.createElement("canvas");
  canvas.className = "ds-glitter";
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  canvas.width = Math.round(rect.width * ratio);
  canvas.height = Math.round(rect.height * ratio);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(ratio, ratio);
  document.body.appendChild(canvas);
  const cols = Math.floor(rect.width / step), rows = Math.floor(rect.height / step);
  const ox = (rect.width - (cols - 1) * step) / 2, oy = (rect.height - (rows - 1) * step) / 2;
  // u: distance from the button along the trail; side: 1 beside the button's own span, fading to 0 past it.
  const dots: Array<{ x: number; y: number; u: number; side: number; seed: number; phase: number }> = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = ox + c * step, y = oy + r * step;
    const cross = leftward ? rect.top + y : rect.left + x;
    const off = Math.max(span0 - cross, 0, cross - span1);
    dots.push({ x, y, u: leftward ? rect.width - x : rect.height - y, side: Math.max(0, 1 - off / pad), seed: Math.random(), phase: Math.random() * Math.PI * 2 });
  }
  // Sparks start at the button's edge and run along the trail, a little scattered across it.
  const sparks = Array.from({ length: 56 }, () => ({
    across: span0 + Math.random() * (span1 - span0) - (leftward ? rect.top : rect.left),
    drift: (Math.random() - 0.5) * pad * 0.9, speed: 0.55 + Math.random() * 0.6, born: Math.random() * 0.35, life: 0.35 + Math.random() * 0.4,
  }));
  const duration = Math.min(1500, 800 + length * 0.9), began = performance.now();
  const frame = (now: number) => {
    const t = Math.min(1, (now - began) / duration);
    ctx.clearRect(0, 0, rect.width, rect.height);
    const front = length * (1 - Math.pow(1 - t, 2.4)) * 1.04, fade = 1 - smooth(0.55, 1, t);
    const lit = new Map<number, number>();
    for (const s of sparks) {
      const age = (t - s.born) / s.life;
      if (age < 0 || age > 1) continue;
      const travel = (1 - Math.pow(1 - age, 2)) * length * s.speed;
      const along = (leftward ? rect.width : rect.height) - travel, across = s.across + s.drift * age;
      const c = Math.round(((leftward ? along : across) - ox) / step), r = Math.round(((leftward ? across : along) - oy) / step);
      if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
      const key = r * cols + c;
      lit.set(key, Math.max(lit.get(key) ?? 0, 1 - age));
    }
    for (let i = 0; i < dots.length; i++) {
      const dot = dots[i];
      if (dot.side <= 0) continue;
      const near = Math.pow(Math.max(0, 1 - dot.u / length), 0.7) * dot.side;
      const base = dot.u < front ? 0.16 * near * fade : 0;
      const wave = dot.seed < 0.6 ? Math.exp(-(((dot.u - front) / (step * 3)) ** 2)) * near * fade : 0;
      const twinkle = dot.u < front && dot.seed > 0.72 ? (0.5 + 0.5 * Math.sin(dot.phase + t * 42)) * 0.85 * near * fade : 0;
      const a = Math.min(1, base + wave + twinkle + (lit.get(i) ?? 0) * dot.side);
      if (a < 0.02) continue;
      const size = (1.2 + a * 1.8) * scale;
      ctx.globalAlpha = a;
      ctx.fillStyle = accent;
      ctx.fillRect(dot.x - size / 2, dot.y - size / 2, size, size);
      if (a > 0.7) { ctx.globalAlpha = (a - 0.7) * 2.4; ctx.fillStyle = core; ctx.fillRect(dot.x - scale / 2, dot.y - scale / 2, scale, scale); }
    }
    if (t < 1) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

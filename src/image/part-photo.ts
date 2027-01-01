import {filterComponents} from "./part-clean";

/** Original-pixel coverage and hit IDs. Zero is background, one is the body,
 *  2..count+1 are the narrow branches in left-to-right order. */
export type PhotoParts = {
  width: number;
  height: number;
  alpha: Uint8ClampedArray;
  labels: Uint8Array;
  count: number;
  openings?: Uint8Array;
  /** A measured light, neutral surround continues through enclosed gaps. */
  backdrop?: boolean;
};

type Sample = [number, number, number];
type Span = {start: number; end: number; y: number};
type Track = {rows: Span[]; mean: number; tip: Span};

/** Infer a chroma axis from the photograph. Similar luminance alone is a poor
 *  cue on a polished surface, which can have both deep shadows and white glare. */
function colourModel(rgba: Uint8ClampedArray, width: number, height: number) {
  const rim: Sample[] = [];
  let meanU = 0, meanV = 0;
  const step = Math.min(6, Math.max(1, Math.floor(Math.min(width, height) / 100)));
  const capacity=Math.ceil(width/step)*Math.ceil(height/step);
  const us=new Int16Array(capacity),vs=new Int16Array(capacity);
  let inside=0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = 4 * (y * width + x);
      const r = rgba[i], g = rgba[i+1], b = rgba[i+2];
      if (x < width*.04 || x > width*.96 || y < height*.04 || y > height*.96) {
        rim.push([r-g,b-g,(r+2*g+b)/4]);
        meanU += r-g;
        meanV += b-g;
      } else {
        us[inside]=r-g;
        vs[inside++]=b-g;
      }
    }
  }
  meanU /= rim.length;
  meanV /= rim.length;
  // A thin, dark frame may occupy far less than eight percent of the
  // picture. A bright neutral rim provides a second, independent cue.
  const low = Math.floor(.01 * rim.length);
  const luminance = Float64Array.from(rim, p => p[2]).sort();
  const high = rim.length - 1 - low;
  const floor = luminance[low];
  const neutral = floor >= 175 && luminance[high] - floor <= 65 &&
    Float64Array.from(rim, ([u,v]) => Math.max(Math.abs(u), Math.abs(v), Math.abs(u-v))).sort()[high] <= 14;
  // The most distinct eight percent should agree on a direction away from
  // the surround. Conflicting colours cancel and leave the normal SAM path.
  const distances = new Float64Array(inside);
  for(let i=0;i<inside;i++)distances[i]=(us[i]-meanU)**2+(vs[i]-meanV)**2;
  const sorted = distances.slice().sort();
  const cut = sorted[Math.floor(sorted.length*.92)];
  let du = 0, dv = 0, samples = 0;
  for (let i = 0; i < inside; i++) {
    if (distances[i] < cut) continue;
    du += us[i] - meanU;
    dv += vs[i] - meanV;
    samples++;
  }
  const norm = Math.hypot(du,dv);
  if (norm < samples * 55) return neutral ? {floor} : undefined;
  du /= norm;
  dv /= norm;
  const background = Float64Array.from(rim, ([u,v]) => u*du + v*dv).sort();
  const peak = background[Math.floor(.99 * rim.length)];
  if (peak > 4 || peak - background[low] > 55) return neutral ? {floor} : undefined;
  // Allow neutral reflections inside a strongly separated subject. The
  // secondary luminance threshold includes dark tips against a bright floor.
  const threshold = .5 * Math.min(0, peak);
  return {du, dv, threshold, shadow:floor*.4, neutral};
}

function silhouette(rgba: Uint8ClampedArray, width: number, height: number) {
  const model = colourModel(rgba, width, height);
  if (!model) return;
  const dark = model.floor !== undefined;
  const labels = new Uint8Array(width*height);
  let area = 0, strong = 0;
  for (let p = 0, i = 0; p < labels.length; p++, i += 4) {
    if (rgba[i+3] !== 255) return;
    const r = rgba[i], g = rgba[i+1], b = rgba[i+2];
    if (dark) {
      // Neutral shadows can be slightly darker than the rim. Coloured
      // highlights on polished wood can be almost as bright as the wall.
      const delta = model.floor - (r+2*g+b)/4;
      const chroma = Math.max(r,g,b)-Math.min(r,g,b);
      if (delta < 26 && (chroma < 20 || Math.min(r,g,b) > model.floor-20)) continue;
      if (delta > 65 || chroma > 35) strong++;
    } else {
      const score = (r-g)*model.du + (b-g)*model.dv;
      if (score <= model.threshold && r+2*g+b >= 4*model.shadow) continue;
      if (score > model.threshold + 30) strong++;
    }
    labels[p] = 1;
    area++;
  }
  if (area < (dark ? .006 : .04)*labels.length || area > .6*labels.length || strong < .75*area) return;
  // Close pinholes in absolute photo pixels. A percentage of the subject's
  // area would also fill small real openings through which the wall is visible.
  filterComponents(labels, width, height, 0, Math.max(2, Math.round(labels.length/100000)));
  filterComponents(labels, width, height, 1, 1);
  let left = width, top = height, right = 0, bottom = 0, kept = 0;
  for (let y = 0; y < height; y++) {
    const offset = y*width;
    const row=labels.subarray(offset,offset+width);
    const first=row.indexOf(1);
    if(first<0)continue;
    const last=row.lastIndexOf(1);
    left=Math.min(left,first);
    right=Math.max(right,last);
    top=Math.min(top,y);
    bottom=y;
    for (let x = first; x <= last; x++) {
      if (!row[x]) continue;
      kept++;
    }
  }
  if (kept < area*.94 || kept < (right-left+1)*(bottom-top+1)*(dark ? .08 : .2)) return;
  if (left < .04*width || top < .04*height || right > .96*width || bottom > .96*height) return;
  // Coverage examines neighbours at most two pixels away. Outside that
  // halo all labels are zero, so every pixel would take the uniform exit.
  const bounds={x0:Math.max(0,left-2),x1:Math.min(width,right+3),
    y0:Math.max(0,top-2),y1:Math.min(height,bottom+3)};
  return {labels, backdrop:dark || model.neutral,bounds};
}

type Bounds={x0:number;x1:number;y0:number;y1:number};

/** Estimate fractional coverage in a two-pixel boundary strip. Sample the
 *  two sides along the local normal and project onto their RGB colour line.
 *  Weak or inconsistent samples keep the binary classification. */
function coverage(labels: Uint8Array, rgba: Uint8ClampedArray, w: number, h: number, backdrop: boolean, bounds:Bounds) {
  const alpha = new Uint8ClampedArray(labels.length);
  const {x0,x1,y0,y1}=bounds;
  for(let y=y0;y<y1;y++){
    for(let p=y*w+x0;p<y*w+x1;p++)alpha[p]=255*labels[p];
  }
  for (let y = Math.max(6,y0); y < Math.min(h-6,y1); y++) {
    for (let x = Math.max(6,x0); x < Math.min(w-6,x1); x++) {
      const p = y*w+x, own = labels[p];
      if (own === labels[p-2] && own === labels[p+2] &&
          own === labels[p-2*w] && own === labels[p+2*w] &&
          own === labels[p-w-1] && own === labels[p+w+1] &&
          own === labels[p-w+1] && own === labels[p+w-1]) continue;
      let dx = 0, dy = 0;
      for (let j = -4; j <= 4; j++) {
        for (let i = -4; i <= 4; i++) {
          const a = labels[p+j*w+i];
          dx += a*i;
          dy += a*j;
        }
      }
      const k = Math.hypot(dx,dy);
      if (k < 1) continue;
      const d = Math.round(5*dx/k) + w*Math.round(5*dy/k);
      if (!labels[p+d] || labels[p-d]) continue;
      let dot = 0, den = 0, dist = 0;
      for (let channel = 0; channel < 3; channel++) {
        const i = p*4+channel, bg = rgba[i-4*d];
        const a = rgba[i+4*d]-bg, o = rgba[i]-bg;
        dot += o*a;
        den += a*a;
        dist += o*o;
      }
      if (den > 900 && dist-dot*dot/den < den*.12) {
        alpha[p] = 255 * Math.min(1, Math.max(0, (dot/den - .08)/.84));
      }
    }
  }
  // A bright bevel just inside a dark outline can project onto the
  // background side of the colour line. Preserve the measured run through
  // that dip, without bridging a single pixel of actual background.
  for(let y=y0;y<y1;y++){
    for(let p=y*w+x0;p<y*w+x1;p++){
      if (backdrop && labels[p] && alpha[p] < 128 && alpha[p-1] >= 128 && alpha[p+1] >= 128)
        alpha[p] = Math.min(alpha[p-1],alpha[p+1]);
      labels[p]=alpha[p]>=128?1:0;
    }
  }
  filterComponents(labels, w, h, 0, 8);
  filterComponents(labels, w, h, 1, .002);
  for(let y=y0;y<y1;y++){
    for(let p=y*w+x0;p<y*w+x1;p++){
      if ((alpha[p] >= 128) !== Boolean(labels[p])) alpha[p] = labels[p]*255;
    }
  }
  return alpha;
}

const centre = (r: Span) => (r.end+r.start)*.5;

/** Test a gentle bend on a long rail. Sample inside both ends because
 * joins at the seat or crossbar can pull the endpoint off the centreline. */
function followsBend(rows: Span[], median: number) {
  const n = rows.length;
  if (n < 6*median) return false;
  const mid = n>>1, step = Math.floor(n*3/8);
  const a = centre(rows[mid-step]), b = centre(rows[mid]), c = centre(rows[mid+step]);
  const bend = (a+c)/2-b;
  if (Math.abs(bend) > median) return false;
  let misses = 0;
  for (let i = 0; i < n; i++) {
    const t = (i-mid)/step;
    if (Math.abs(centre(rows[i]) - (b + t*((c-a)/2 + t*bend))) > .35*median) misses++;
  }
  return misses < .08*n;
}

/** Keep only long, roughly straight runs of stable width. */
function finish(track: Track, labels: Uint8Array, w: number, h: number, allowBend: boolean) {
  let rows = track.rows, n = rows.length;
  if (n < .08*h) return;
  const widths = rows.map(r => r.end-r.start).sort((a,b) => a-b);
  const median = widths[n>>1];
  if (median < 3 || n/median < 3.5 || widths[Math.floor(n*.9)] > median*1.6) return;
  if (allowBend && rows[0].end-rows[0].start > median*1.6) {
    const start = rows.findIndex(r => r.end-r.start <= median*1.6);
    rows = rows.slice(start);
    n = rows.length;
    if (n < .08*h || n/median < 3.5) return;
  }
  const begin = centre(rows[0]), slope = (centre(rows[n-1])-begin)/(n-1);
  let misses = 0;
  for (let i = 0; i < n; i++) {
    if (Math.abs(centre(rows[i])-begin-i*slope) > .35*median) misses++;
  }
  if (misses >= .08*n && !(allowBend && followsBend(rows,median))) return;
  // A dark foot can split into several spans at the very tip.
  const toes: Span[] = [];
  for (let i = 1; i < median && rows[0].y+i < h; i++) {
    const y = rows[0].y+i, c = begin-i*slope;
    let start = w, end = 0;
    for (let j = Math.max(0, Math.floor(c-median*.65)); j < Math.min(w, Math.ceil(c+median*.65)); j++) {
      if (labels[y*w+j]) {
        start = Math.min(start,j);
        end = j+1;
      }
    }
    if (start >= end) break;
    if (allowBend && (labels[y*w+start-1] || labels[y*w+end])) break;
    toes.push({start,end,y});
  }
  return toes.reverse().concat(rows);
}

/** Follow free ends upward until they join the body. A crowded row is not
 *  the isolated subject this fast path needs. Bound work even on stripes. */
function branches(labels: Uint8Array, w: number, h: number, allowBend: boolean, bounds:Bounds) {
  let active: Track[] = [];
  const finished: Span[][] = [];
  // Include one empty row to finish the last active tracks.
  for (let y = bounds.y1-1; y >= Math.max(0,bounds.y0-1); y--) {
    const next: Track[] = [];
    for (let x = bounds.x0; x < bounds.x1;) {
      if (!labels[y*w+x]) { x++; continue; }
      const start = x;
      while (x < w && labels[y*w+x]) x++;
      const width = x-start;
      if (width > w*.18) continue;
      const children = active.filter(t => x > t.tip.start && start < t.tip.end);
      if (children.length > 1) continue;
      const tip = {start, end:x, y};
      const track = children[0] ?? {rows:[], mean:width, tip};
      if (next.includes(track) || (track.rows.length > 12 && width > 1.45*track.mean)) continue;
      track.mean = (track.mean*track.rows.length+width)/(track.rows.length+1);
      track.rows.push(tip);
      track.tip = tip;
      next.push(track);
      if (next.length > 32) return;
    }
    for (const t of active) {
      if (next.includes(t)) continue;
      const rows = finish(t, labels, w, h, allowBend);
      if (rows) finished.push(rows);
      if (finished.length > 8) return;
    }
    active = next;
  }
  if (finished.length < 2) return;
  return finished.sort((a,b) => a[a.length-1].start-b[b.length-1].start);
}

/** Conservative fast path for an opaque, upright, high-contrast subject.
 *  Returning undefined leaves the ordinary image segmentation in charge. */
export function photoParts(rgba: Uint8ClampedArray, width: number, height: number): PhotoParts | undefined {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64 ||
      width*height > 4_194_304 || rgba.length !== width*height*4) return;
  const measured = silhouette(rgba, width, height);
  if (!measured) return;
  const {labels, backdrop,bounds} = measured;
  const alpha = coverage(labels, rgba, width, height, backdrop,bounds);
  const limbs = branches(labels, width, height, backdrop,bounds);
  if (!limbs) return;
  // Measure openings after coverage corrects edge labels, so a point can never hit both sides.
  const ids=new Map<number,number>();
  let openings:Uint8Array|undefined;
  if (!backdrop) filterComponents(labels, width, height, 0, 0,(root,start,end)=>{
    if(!ids.has(root)&&ids.size<255)ids.set(root,ids.size+1);
    const id=ids.get(root);
    if(id)(openings??=new Uint8Array(labels.length)).fill(id,start,end);
  });
  limbs.forEach((rows,i) => {
    for (const {start,end,y} of rows) {
      for (let p = y*width+start; p < y*width+end; p++) {
        if (labels[p]) labels[p] = i+2;
      }
    }
  });
  return {width, height, alpha, labels, openings, count:limbs.length, backdrop};
}

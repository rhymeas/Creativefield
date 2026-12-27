// Turns a raw recording into what the films read: one picture per 30th of a second, the pointer and the named moments.
// Usage: node rec/encode.mjs <take>
import {copyFileSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {removeTree} from "../../../remove-folder.mjs";
const FPS = 30, MEDIA = process.env.JOURNAL_MEDIA_DIR, name = process.argv[2];
if (!MEDIA || !name) throw new Error("Usage: JOURNAL_MEDIA_DIR=<folder> node rec/encode.mjs <take>");
const dir = path.join(MEDIA, "raw", name), take = JSON.parse(readFileSync(path.join(dir, "take.json"), "utf8"));
const frames = take.frames.filter(f => f.t >= 0).sort((a, b) => a.t - b.t), n = Math.ceil(take.pointer.at(-1).t / 1000 * FPS);
const at = t => Math.min(n - 1, Math.round(t / 1000 * FPS)), order = [], files = [], cursor = [];
for (let i = 0, k = 0, j = 0, down = 0; i < n; i++) {
  const t = i * 1000 / FPS, p = take.pointer;
  while (k + 1 < frames.length && frames[k + 1].t <= t) k++;
  if (order.at(-1) !== frames[k].name) order.push(frames[k].name);
  files.push(order.length - 1);
  while (j + 1 < p.length && p[j + 1].t <= t) { j++; if (p[j].event === "down") down = 1; if (p[j].event === "up") down = 0; }
  cursor.push([Math.round(p[j].x * 10) / 10, Math.round(p[j].y * 10) / 10, down]);
}
const out = path.join(MEDIA, "public/takes", name);
await removeTree(out);
mkdirSync(out, {recursive: true});
order.forEach((file, i) => copyFileSync(path.join(dir, file), path.join(out, `${i}.jpg`)));
const events = take.pointer.filter(p => p.event === "down" || p.event === "up").map(p => ({f: at(p.t), e: p.event}));
const marks = Object.fromEntries((take.marks ?? []).map(m => [m.name, {f: at(m.t), ...(m.box ? {box: m.box} : {})}]));
const data = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/takes");
mkdirSync(data, {recursive: true});
writeFileSync(path.join(data, `${name}.json`), JSON.stringify({w: take.w, h: take.h, frames: n, events, marks, files, cursor}));
console.log(name, `${n} frames, ${order.length} pictures`, JSON.stringify(events), JSON.stringify(marks));

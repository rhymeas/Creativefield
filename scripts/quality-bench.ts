// Quality bench: one change at a time against today's setup, on shots that were already made in the app.
//
//   npx tsx scripts/quality-bench.ts <bench.json> [--worker http://127.0.0.1:8309] [--dry] [--sheets: rebuild the videos only] [--rescore: score the clips again] [--judge: add the learned judge] [--faces <comfy url>]
//
// bench.json:
//   {"name": "draw-size", "capability": "pi-h3-i2v", "tier": "draft",
//    "motifs": [{"name": "lighthouse", "fromRun": "965edaac"}],          // the app run's pictures, prompt and seed
//    "changes": [{"label": "0.4 MP draw", "drawPixels": 409600},          // draw size at that many pixels, same shape
//                {"label": "6 steps", "graph": [{"node": "8", "input": "steps", "value": 6}]},
//                {"label": "4B text model", "graph": [{"node": "3", "class_type": "ClipProjLoader", "inputs": {...}}]},  // swaps a node
//                {"label": "...", "controls": {"length": 4}},
//                {"label": "draft, enlarged", "tier": "draft", "upscale": {"long": 2048}}]}   // no redraw, only bigger
//
// A is always the base: the run compiled exactly as the app compiles it today (ladder sizes and tier, compileLocal).
// Every other letter is the base with ONE change. All share the motif's pictures, prompt and seed. Each clip is scored
// with the flicker score (server/video-flicker.ts) on the worker's own frames, before the app's finish, and timed from
// the worker's execution start to its end. Output: output/quality-bench/<name>/ with the clips, one labelled
// side-by-side video per motif, results.json and results.md. Judge pairs twice with the sides swapped before adopting.
// This renders on the GPU: one bench is a batch and needs the user's go (AGENTS.md).
import {mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync} from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import pg from "pg";
import {compileLocal} from "../src/capabilities/compile";
import {shapeOf, tierById, tierControls, withLadderSizes} from "../src/capabilities/video-tiers";
import type {CapabilityBundle, CapabilityManifestV2, Invocation} from "../src/capabilities/types";
import type {ApiGraph} from "../src/workflow/build";
import {flickerOf} from "../server/video-flicker";
import {pictureChecks} from "../server/video-quality";

type Change = {label: string; drawPixels?: number; controls?: Record<string, unknown>; graph?: Patch[];
  /** another tier for this letter (e.g. "draft"), and an enlargement of its clip to `long` px on the long side without redrawing */
  tier?: string; upscale?: {long: number; method?: string};
  /** then one of the app's finishing packs on the clip (e.g. relayvsr-video-upscale), before any `upscale` */
  finish?: {capability: string; controls?: Record<string, unknown>}};
/** One input of a node, or a whole node swapped for another class with its own inputs (links to it stay); a
 * class_type patch on a node id the graph does not have adds that node (e.g. "nag:model" between model and guider). */
type Patch = {node: string; input: string; value: unknown} | {node: string; class_type: string; inputs: Record<string, unknown>};
type Bench = {name: string; capability: string; tier?: string; skipBase?: boolean; motifs: Array<{name: string; fromRun: string}>; changes: Change[]};

const args = process.argv.slice(2), opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const benchFile = args.find(a => a.endsWith(".json"));
if (!benchFile) { console.error("Usage: npx tsx scripts/quality-bench.ts <bench.json> [--worker url] [--dry]"); process.exit(2); }
const bench = JSON.parse(readFileSync(benchFile, "utf8")) as Bench, worker = opt("--worker") ?? "http://127.0.0.1:8309", dry = args.includes("--dry");
const faces = (opt("--faces") ?? "http://127.0.0.1:8188").split(",").filter(Boolean);

/** Every score of one clip: flicker over the whole frame, then exposure, colour drift and the eyes. */
async function scoresOf(file: string) {
  const f = await flickerOf(file), p = await pictureChecks(file, faces);
  return {flicker: f.flicker, flickerP90: f.flickerP90, detail: f.detail, pump: f.pump, crushed: p.exposure.crushed, clipped: p.exposure.clipped,
    colourDrift: p.colourDrift, eyeFlicker: p.eyes?.flicker ?? null, eyeDetail: p.eyes?.detail ?? null};
}
const out = path.resolve("output/quality-bench", bench.name); mkdirSync(out, {recursive: true});

const env = readFileSync(".comfyfield/app.env", "utf8"), envOf = (k: string) => env.match(new RegExp(`^${k}=(.*)$`, "m"))?.[1].trim();
const db = new pg.Client({connectionString: envOf("DATABASE_URL")}); await db.connect();
const root = new URL(`../native-workflows/${bench.capability}/`, import.meta.url);
function loadBundle(id: string): CapabilityBundle {
  const dir = new URL(`../native-workflows/${id}/`, import.meta.url);
  return {manifest: JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8").replace(/^﻿/, "")), template: JSON.parse(readFileSync(new URL("template.api.json", dir), "utf8").replace(/^﻿/, ""))} as CapabilityBundle;
}
const bundle = {manifest: withLadderSizes(JSON.parse(readFileSync(new URL("manifest.json", root), "utf8").replace(/^﻿/, ""))) as CapabilityManifestV2,
  template: JSON.parse(readFileSync(new URL("template.api.json", root), "utf8").replace(/^﻿/, "")) as ApiGraph} as CapabilityBundle;

/** The same shape at about `pixels`, both sides a multiple of 32. */
const atPixels = (w: number, h: number, pixels: number) => { const s = Math.sqrt(pixels / (w * h)); return {width: Math.round(w * s / 32) * 32, height: Math.round(h * s / 32) * 32}; };

async function upload(file: string, name: string) {
  const form = new FormData();
  form.append("image", new Blob([readFileSync(file)]), name); form.append("overwrite", "true");
  const res = await fetch(`${worker}/upload/image`, {method: "POST", body: form});
  if (!res.ok) throw new Error(`upload ${name}: ${res.status}`);
  return (await res.json() as {name: string}).name;
}

/* A job the worker no longer has (ComfyUI restarted: its supervisor ends a job hung on a dead card after 4 minutes,
   scripts/supervisor-machine.mjs) is sent once more, as the app does (broken-worker.ts retryLostJob); a worker that is
   restarting is waited for; no render is waited on longer than JOB_LIMIT_MS (2026-12-06: a hung job held the bench 36 min). */
const JOB_LIMIT_MS = 60 * 60_000;
async function render(graph: ApiGraph, file: string, again = false): Promise<number> {
  const res = await fetch(`${worker}/prompt`, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({prompt: graph, client_id: "cf-quality-bench"})});
  if (!res.ok) throw new Error(`worker refused the graph: ${res.status} ${(await res.text()).slice(0, 400)}`);
  const id = (await res.json() as {prompt_id: string}).prompt_id, since = Date.now();
  let missing = 0;
  for (;;) {
    await new Promise(r => setTimeout(r, 3000));
    if (Date.now() - since > JOB_LIMIT_MS) throw new Error(`no result after ${JOB_LIMIT_MS / 60_000} minutes`);
    let h;
    try { h = (await (await fetch(`${worker}/history/${id}`)).json() as Record<string, {status?: {status_str?: string; messages?: Array<[string, {timestamp?: number}]>}; outputs?: Record<string, Record<string, Array<{filename: string; subfolder: string; type: string}>>>}>)[id]; }
    catch { missing = 0; continue; }   // restarting: no answer yet
    if (!h?.status?.status_str) {
      const queue = await fetch(`${worker}/queue`).then(r => r.json() as Promise<{queue_running?: unknown[][]; queue_pending?: unknown[][]}>).catch(() => null);
      const listed = !queue || [...queue.queue_running ?? [], ...queue.queue_pending ?? []].some(job => job?.[1] === id);
      missing = listed ? 0 : missing + 1;
      if (missing < 2) continue;   // a job finishing between the two reads shows up in history next time
      if (again) throw new Error("the worker lost the job twice (restarted)");
      console.warn(`[bench] the worker lost job ${id} (restarted); sending it once more`);
      return render(graph, file, true);
    }
    if (h.status.status_str !== "success") throw new Error(`render failed: ${JSON.stringify(h.status.messages?.slice(-1))}`);
    const media = Object.values(h.outputs ?? {}).flatMap(o => Object.values(o).flat()).find(f => f?.type === "output" && /\.(mp4|webm|mov)$/i.test(f.filename ?? ""));   // a saved result, not a preview of an input
    if (!media) throw new Error("the render saved no video");
    const q = new URLSearchParams({filename: media.filename, subfolder: media.subfolder, type: media.type});
    writeFileSync(file, Buffer.from(await (await fetch(`${worker}/view?${q}`)).arrayBuffer()));
    const at = (k: string) => h.status!.messages!.find(m => m[0] === k)?.[1].timestamp;
    const start = at("execution_start"), end = at("execution_success");
    return start && end ? (end - start) / 1000 : NaN;
  }
}

/** One drawtext per line, top left: the letter and change, then size, time and score. */
const label = (lines: string[]) => lines.map((line, i) => `drawtext=text='${line.replace(/[':\\%]/g, " ")}':x=12:y=${12 + 32 * i}:fontsize=20:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=6`).join(",");
function sheet(clips: Array<{file: string; lines: string[]}>, file: string) {
  const rows: string[] = [], per = 3, chunks = Array.from({length: Math.ceil(clips.length / per)}, (_, i) => clips.slice(i * per, i * per + per));
  const parts = clips.map((c, i) => `[${i}:v]scale=-2:540,setsar=1,${label(c.lines)}[p${i}]`);
  chunks.forEach((chunk, r) => { const ids = chunk.map((_, j) => `[p${r * per + j}]`).join(""); parts.push(chunk.length > 1 ? `${ids}hstack=${chunk.length}[r${r}]` : `${ids}null[r${r}]`); rows.push(`[r${r}]`); });
  if (rows.length > 1) parts.push(`${rows.map((r, i) => `${r}pad=iw*${per}/${chunks[i].length}:ih[q${i}]`).join(";")};${rows.map((_, i) => `[q${i}]`).join("")}vstack=${rows.length}[v]`);
  const last = rows.length > 1 ? "[v]" : rows[0];
  execFileSync("ffmpeg", ["-v", "error", "-y", ...clips.flatMap(c => ["-i", c.file]), "-filter_complex", parts.join(";"), "-map", last, "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", file]);
}

function writeResults() {
  writeFileSync(path.join(out, "results.json"), JSON.stringify({bench, tier: tierById(bench.tier).id, results}, null, 1));
  const cols = ["seconds", "flicker", "flickerP90", "detail", "pump", "crushed", "clipped", "colourDrift", "eyeFlicker", "eyeDetail", "vq", "mq", "ta", "musiq"];
  const md = [`| motif | | change | draw | ${cols.join(" | ")} |`, `|---|---|---|---|${cols.map(() => "---").join("|")}|`,
    ...results.map(r => `| ${r.motif} | ${r.letter} | ${r.change} | ${r.draw} | ${cols.map(c => r[c] ?? "-").join(" | ")} |`)];
  const legend = "flicker: share of fine detail that jumps instead of moving (lower is steadier); detail: fine-detail strength (lower is softer); pump: brightness pulsing; crushed / clipped: % of pixels in pure black / white; colourDrift: mean colour change first to last frames; eyeFlicker / eyeDetail: the same around the eyes (counts blinks and gaze too); vq / mq / ta: VideoReward visual quality, motion quality, text match (higher is better); musiq: technical picture quality (same-size clips only). Artefacts and flicker rank before detail: a sharper clip is not better on its own.";
  const table = md.join(String.fromCharCode(10)), blank = String.fromCharCode(10).repeat(2);
  writeFileSync(path.join(out, "results.md"), table + blank + legend + blank);
  console.log(blank + table + blank + out);
}

const results: Array<Record<string, unknown>> = [];

/** The learned judge (scripts/quality-judge/judge.py) over every row, after the renders: the worker is asked to unload
 *  first so the judge has the GPU. Needs QUALITY_JUDGE_DIR (its venv and VideoAlign checkout) in the env or app.env. */
async function judgeAll(rows: Array<Record<string, unknown>>) {
  const dir = process.env.QUALITY_JUDGE_DIR ?? envOf("QUALITY_JUDGE_DIR");
  if (!dir) { console.warn("judge skipped: QUALITY_JUDGE_DIR is not set"); return; }
  await fetch(`${worker}/free`, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({unload_models: true, free_memory: true})}).catch(() => undefined);
  const prompts = new Map<string, string>();
  for (const m of bench.motifs) prompts.set(m.name, String((await db.query("select invocation::jsonb->'controls'->>'prompt' p from runs where id::text like $1 || '%'", [m.fromRun])).rows[0]?.p ?? ""));
  const items = path.join(out, "judge-items.json");
  writeFileSync(items, JSON.stringify(rows.map(r => ({file: r.file, prompt: prompts.get(String(r.motif)) ?? ""}))));
  const python = path.join(dir, "venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const lines = execFileSync(python, [path.resolve("scripts/quality-judge/judge.py"), "--videoalign", path.join(dir, "VideoAlign"), "--items", items], {encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"]});
  unlinkSync(items);
  const byFile = new Map(lines.split(/\r?\n/).filter(l => l.startsWith("{")).map(l => { const j = JSON.parse(l); return [j.file, j]; }));
  for (const r of rows) { const j = byFile.get(r.file); if (j) Object.assign(r, {vq: j.vq, mq: j.mq, ta: j.ta, musiq: j.musiq}); }
}

// --rescore: score the clips of results.json again (when the judge gained a check), without rendering; --judge adds the learned judge
if (args.includes("--rescore")) {
  const saved = (JSON.parse(readFileSync(path.join(out, "results.json"), "utf8")) as {results: Array<Record<string, unknown>>}).results;
  for (const r of saved) results.push({...r, ...await scoresOf(String(r.file))});
  if (args.includes("--judge")) await judgeAll(results);
  writeResults(); await db.end(); process.exit(0);
}

// --sheets: rebuild the side-by-side videos from results.json without rendering again
if (args.includes("--sheets")) {
  type Row = {motif: string; letter: string; change: string; draw: string; seconds: number; flicker: number; file: string};
  const rows = (JSON.parse(readFileSync(path.join(out, "results.json"), "utf8")) as {results: Row[]}).results;
  for (const motif of new Set(rows.map(r => r.motif)))
    sheet(rows.filter(r => r.motif === motif).map(r => ({file: r.file, lines: [`${r.letter}  ${r.change}`, `${r.draw}  ${r.seconds} s  flicker ${r.flicker.toFixed(1)}`]})), path.join(out, `${motif}-sheet.mp4`));
  await db.end(); console.log(`sheets rebuilt in ${out}`); process.exit(0);
}

const tier = tierById(bench.tier);
for (const motif of bench.motifs) {
  const run = (await db.query("select id::text, workspace_id::text ws, invocation::jsonb inv from runs where id::text like $1 || '%'", [motif.fromRun])).rows[0];
  if (!run) throw new Error(`no run ${motif.fromRun}`);
  // a run of another engine (e.g. HyperFlow) lends its pictures, prompt and seed: keep only the ports and controls
  // this capability declares (its extra reference pictures or face options have no place here)
  const ports = new Set(bundle.manifest.inputs.map(i => i.id)), known = new Set((bundle.manifest.controls ?? []).map(c => c.id));
  run.inv.controls = Object.fromEntries(Object.entries(run.inv.controls as Record<string, unknown>).filter(([k]) => known.has(k)));
  const inputs: Record<string, string> = {};
  for (const [port, asset] of Object.entries(run.inv.inputs as Record<string, string>)) {
    if (!ports.has(port)) continue;
    const a = (await db.query("select storage_key from assets where id::text = $1", [asset])).rows[0];
    const file = path.join(envOf("STORAGE_ROOT")!, run.ws, path.basename(a.storage_key));
    inputs[port] = dry ? `comfyfield-bench-${port}.png` : await upload(file, `comfyfield-bench-${motif.name}-${port}.png`);
  }
  const shape = shapeOf(bundle.manifest, run.inv.controls)?.[0];
  const base = tierControls(bundle.manifest, {...run.inv.controls}, tier, shape);
  const variants: Array<{letter: string; label: string; controls: Record<string, unknown>; graph?: Change["graph"]; upscale?: Change["upscale"]; finish?: Change["finish"]}> = [
    {letter: "A", label: "base", controls: base},
    ...bench.changes.map((c, i) => {
      const own = c.tier ? tierControls(bundle.manifest, {...run.inv.controls}, tierById(c.tier), shape) : base;
      return {letter: String.fromCharCode(66 + i), label: c.label, graph: c.graph, upscale: c.upscale, finish: c.finish,
        controls: {...own, ...(c.drawPixels ? atPixels(Number(own.width), Number(own.height), c.drawPixels) : {}), ...c.controls}};
    })];
  const made: Array<{file: string; lines: string[]}> = [];
  for (const v of variants) {
    if (bench.skipBase && v.letter === "A") continue;   // A was rendered by another bench with the same base: compare with its clips
    const invocation = {capabilityId: bundle.manifest.id, version: bundle.manifest.version, routeId: "local", inputs, controls: v.controls, audioPolicy: "replace"} as Invocation;
    // a changed draw size is allowed for this bench only; the app's own sizes stay as they are
    const sized = {...bundle, manifest: {...bundle.manifest, resolutions: {...bundle.manifest.resolutions, bench: {width: Number(v.controls.width), height: Number(v.controls.height)}}}} as CapabilityBundle;
    const graph = compileLocal(sized, invocation);
    for (const p of v.graph ?? []) {
      if (!graph[p.node] && !("class_type" in p)) throw new Error(`${v.label}: no node ${p.node}`);
      if ("class_type" in p) graph[p.node] = {...graph[p.node], class_type: p.class_type, inputs: p.inputs as never};
      else graph[p.node].inputs[p.input] = p.value as never;
    }
    const size = `${v.controls.width}x${v.controls.height}`;
    if (dry) { console.log(motif.name, v.letter, v.label, size, Object.keys(graph).length, "nodes"); continue; }
    const file = path.join(out, `${motif.name}-${v.letter}.mp4`);
    let seconds = await render(graph, file);
    if (v.finish) {
      // the app's own finishing pack, compiled as the app compiles it, on this clip
      const started = Date.now(), pack = loadBundle(v.finish.capability), name = await upload(file, `comfyfield-bench-${motif.name}-${v.letter}.mp4`);
      const controls = {...Object.fromEntries((pack.manifest.controls ?? []).map(c => [c.id, (c as {default?: unknown}).default])), ...v.finish.controls};
      const port = pack.manifest.inputs[0].id;
      const fg = compileLocal(pack, {capabilityId: pack.manifest.id, version: pack.manifest.version, routeId: "local", inputs: {[port]: name}, controls, audioPolicy: "preserve"} as Invocation);
      await render(fg, file); seconds += (Date.now() - started) / 1000;
    }
    if (v.upscale) {
      // enlarge the finished clip without redrawing: the draft's own frames, only bigger; the sound is copied
      const started = Date.now(), small = file.replace(/\.mp4$/, "-small.mp4"), wide = Number(v.controls.width) >= Number(v.controls.height);
      renameSync(file, small);
      execFileSync("ffmpeg", ["-v", "error", "-y", "-i", small, "-vf", `scale=${wide ? v.upscale.long : -2}:${wide ? -2 : v.upscale.long}:flags=${v.upscale.method ?? "lanczos"}`,
        "-c:v", "libx264", "-crf", "14", "-preset", "fast", "-pix_fmt", "yuv420p", "-c:a", "copy", file]);
      unlinkSync(small); seconds += (Date.now() - started) / 1000;
    }
    const score = await scoresOf(file);
    // the clip's own size: a graph patch or an enlargement can make it differ from the controls' draw size
    const made_size = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", file]).toString().trim() || size;
    const row = {motif: motif.name, letter: v.letter, change: v.label, draw: made_size, seconds: Math.round(seconds), ...score, file};
    results.push(row); console.log(JSON.stringify(row));
    made.push({file, lines: [`${v.letter}  ${v.label}`, `${made_size}  ${row.seconds} s  flicker ${score.flicker.toFixed(1)}`]});
  }
  if (made.length) sheet(made, path.join(out, `${motif.name}-sheet.mp4`));
}
if (!dry && args.includes("--judge")) await judgeAll(results);
await db.end();
if (!dry) writeResults();

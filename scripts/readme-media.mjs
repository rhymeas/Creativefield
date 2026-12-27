// Records every picture loop on the GitHub front page (README.md) again, in one command:
//
//   npm run build                                       (the app as it is now, into dist/)
//   node --import tsx scripts/readme-media.mjs           all scenes
//   node --import tsx scripts/readme-media.mjs relight   only the named scenes
//
// It starts its own throwaway app (own database, data folder and free ports), so a running CreativeField is never
// touched and nothing is rendered: a stand-in worker only reports which tools are ready. App scenes are recorded in
// that app; film scenes are cut from the loops of the public journal. Needs ffmpeg and a Playwright Chromium.
// The stand-in copies its node list from .comfyfield/fixture-worker/snapshot.json (README_SNAPSHOT to point elsewhere).
// README_DIST records another build folder; README_SHOTS=<folder> also saves a still before and after each app scene.
import {execFileSync, spawn, spawnSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync} from "node:fs";
import {createServer} from "node:net";
import os from "node:os";
import path from "node:path";
import {removeTree} from "./remove-folder.mjs";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "docs/screens/creativefield/readme");
const films = path.join(root, "public/examples/journal/workspace-films");
const tiles = path.join(root, "public/examples/tiles");
const only = process.argv.slice(2);
const dist = path.resolve(process.env.README_DIST ?? path.join(root, "dist"));
const temp = mkdtempSync(path.join(os.tmpdir(), "cf-readme-"));
const wait = ms => new Promise(r => setTimeout(r, ms));

/* Scenes cut from journal loops: [name, parts]. Parts play one after the other. */
const CUTS = [
  ["how-3-generate", ["canvas-variations-2"]],
  ["animate", ["canvas-animate-2", "canvas-animate-3"]],
  ["new-view", ["canvas-view-1", "canvas-view-3"]],
  ["relight", ["light-direction-3"]],
  ["variations", ["canvas-variations-3"]],
  ["cutout", ["clean-cutout-2"]],
  ["trim", ["trim-frames-2"]],
];
/* No picture stands longer than this. */
const HOLD = 2000;

const freePort = () => new Promise(done => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const {port} = s.address(); s.close(() => done(port)); }); });

/** Frames ({file, ms}) to one looping animated WebP; lower quality until it fits 2 MB. */
function webp(name, frames, width) {
  const list = path.join(temp, `${name}.txt`), target = path.join(out, `${name}.webp`);
  writeFileSync(list, frames.map(f => `file '${f.file.replaceAll("\\", "/")}'\nduration ${(f.ms / 1000).toFixed(3)}\n`).join("") + `file '${frames.at(-1).file.replaceAll("\\", "/")}'\n`); // ffmpeg needs the last one twice to keep its time
  for (const quality of [82, 70, 58, 46]) {
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-vf", `scale=${width}:-2:flags=lanczos`, "-fps_mode", "vfr", "-c:v", "libwebp_anim", "-loop", "0", "-quality", String(quality), "-compression_level", "4", target]);
    if (statSync(target).size <= 1.9e6) break;
  }
  console.log(`${name}.webp ${(statSync(target).size / 1e6).toFixed(2)} MB`);
}

function cut(name, parts) {
  const folder = path.join(temp, name);
  mkdirSync(folder);
  const inputs = parts.flatMap(part => ["-i", path.join(films, `${part}.mp4`)]);
  /* mpdecimate drops repeated frames; showinfo tells when each kept one starts, so a long stand can be shortened. */
  const {stderr} = spawnSync("ffmpeg", ["-y", "-hide_banner", ...inputs, "-filter_complex", `${parts.map((_, i) => `[${i}:v]`).join("")}concat=n=${parts.length}:v=1,fps=10,mpdecimate,showinfo`, "-fps_mode", "vfr", path.join(folder, "%04d.png")], {encoding: "utf8", maxBuffer: 1 << 26});
  const starts = [...stderr.matchAll(/pts_time:([\d.]+)/g)].map(m => Number(m[1]) * 1000);
  if (!starts.length) throw new Error(`${name}: no frames from ${parts.join(", ")}`);
  webp(name, starts.map((t, i) => ({file: path.join(folder, `${String(i + 1).padStart(4, "0")}.png`), ms: Math.min(HOLD, Math.max(100, (starts[i + 1] ?? t + 1500) - t))})), 640);
}

/* ---- the throwaway app ---- */
async function app() {
  /* The environment comes first: the server reads its folders when it is loaded. */
  const workerPort = await freePort(), workerUrl = `http://127.0.0.1:${workerPort}`;
  Object.assign(process.env, {VITEST: "1", COMFY_URL: workerUrl, COMFYFIELD_COMFY_ORIGIN: workerUrl, COMFYFIELD_HOME: path.join(temp, "home"), SUPABASE_URL: ""});
  const {default: EmbeddedPostgres} = await import("embedded-postgres");
  const {Pool} = (await import("pg")).default;
  const {buildServer} = await import("../server/app.ts");
  const {migrate} = await import("../server/db.ts");
  const [pgPort, port] = [await freePort(), await freePort()];
  const pg = new EmbeddedPostgres({databaseDir: path.join(temp, "pg"), user: "postgres", password: "readme", port: pgPort, persistent: false, initdbFlags: ["--encoding=UTF8", "--locale=C"]});
  await pg.initialise(); await pg.start(); await pg.createDatabase("readme");
  const fixture = path.join(temp, "worker");
  mkdirSync(fixture);
  const snapshot = process.env.README_SNAPSHOT ?? path.join(root, ".comfyfield/fixture-worker/snapshot.json");
  if (existsSync(snapshot)) copyFileSync(snapshot, path.join(fixture, "snapshot.json"));
  else console.log("No node snapshot: the tools will show as not installed.");
  const worker = spawn(process.execPath, ["--import", "tsx", "server/fixture-worker.ts"], {cwd: root, stdio: "ignore",
    env: {...process.env, FIXTURE_PORT: String(workerPort), FIXTURE_ROOT: fixture, FIXTURE_REAL_COMFY: "http://127.0.0.1:9"}});
  const databaseUrl = `postgresql://postgres:readme@127.0.0.1:${pgPort}/readme`;
  const pool = new Pool({connectionString: databaseUrl});
  await migrate(pool);
  const origin = `http://127.0.0.1:${port}`;
  const {app: server} = await buildServer({databaseUrl, storageRoot: path.join(temp, "storage"), masterKey: randomBytes(32), publicOrigin: origin, host: "127.0.0.1", port, sessionTtlHours: 1, inviteTtlHours: 1, maxUploadBytes: 5e7, cookieSecure: false, localSingleUser: true, serveUi: true, uiRoot: dist}, pool);
  await server.listen({host: "127.0.0.1", port});
  return {origin, async stop() { worker.kill(); await server.close(); await pool.end().catch(() => {}); await pg.stop(); }};
}

/* ---- recording: the journal recorder, with a pointer drawn into the page ---- */
async function recorder(origin) {
  process.env.JOURNAL_MEDIA_DIR = temp;
  process.env.JOURNAL_APP = origin;
  return import("./journal-films/studio/rec/lib.mjs");
}
const POINTER = () => {
  localStorage.setItem("creativefield.welcome.v2", "dismissed");
  addEventListener("DOMContentLoaded", () => {
    const dot = document.createElement("div");
    dot.style.cssText = "position:fixed;left:-40px;top:-40px;width:22px;height:22px;margin:-11px;border-radius:50%;background:#ffffff55;border:2px solid #fff;pointer-events:none;z-index:2147483647";
    document.documentElement.append(dot);
    addEventListener("pointermove", e => { dot.style.left = `${e.clientX}px`; dot.style.top = `${e.clientY}px`; }, true);
    addEventListener("pointerdown", () => { dot.style.background = "#ffffffcc"; }, true);
    addEventListener("pointerup", () => { dot.style.background = "#ffffff55"; }, true);
  });
};

/** Own pictures and clips of this repository, so the Library and the pickers show only public material. */
async function seed(page) {
  const files = ["picture.webp", "film.webp", "keyframes.webp", "copy-moves.webp", "filmstudio.webp", "ad.webp", "talk.webp", "character.webp"]
    .map(name => ({name, type: "image/webp", data: readFileSync(path.join(tiles, name)).toString("base64")}));
  await page.evaluate(async files => {
    const call = async (url, method = "GET", body, json = true) => (await fetch("/api/v1" + url, {method, body, headers: json && body ? {"content-type": "application/json"} : {}})).json();
    const [workspace] = await call("/workspaces"), base = `/workspaces/${workspace.id}`;
    await call(base + "/onboarding", "PUT", JSON.stringify({dismissed: true, completed: true}));
    let [project] = await call(base + "/projects");
    if (!project) { await call(base + "/projects", "POST", JSON.stringify({name: "First project"})); [project] = await call(base + "/projects"); }
    for (const file of files) {
      const form = new FormData();
      form.append("file", new File([Uint8Array.from(atob(file.data), c => c.charCodeAt(0))], file.name, {type: file.type}));
      await call(`${base}/assets?projectId=${project.id}`, "POST", form, false);
    }
  }, files);
}

const visible = (page, selector, text) => page.locator(selector).filter(text ? {hasText: text} : {}).filter({visible: true}).first();
const PROMPT = "A lighthouse on a rocky coast at sunset, soft warm light";

/* App scenes: [name, address, viewport, what happens]. Nothing may stand still longer than 2.5 s. */
const APP_SCENES = [
  ["hero", "#make", [1440, 720], async () => { await wait(5000); }],
  ["how-1-pick", "#make", [1280, 720], async (lib, take) => {
    const {page} = take;
    await wait(600);
    await lib.clickOn(take, visible(page, ".ds-topbar__nav .ds-navlink", "Image"), 900);
    await wait(1800);
    await lib.clickOn(take, visible(page, ".ds-fnmenu__tile", "Make a picture"), 900);
    await wait(1300);
  }],
  ["how-2-words", "#image", [1280, 720], async (lib, take) => {
    await wait(500);
    await lib.clickOn(take, visible(take.page, "textarea"), 800);
    await lib.type(take, PROMPT, 50);
    await wait(900);
  }],
  ["phone", "#make", [390, 760], async (lib, take) => {
    const {page} = take;
    await wait(900);
    for (let i = 0; i < 24; i++) { await page.mouse.wheel(0, 45); await wait(70); }
    await wait(700);
    await lib.clickOn(take, visible(page, ".ds-bottomnav__tab", "Video"), 700);
    await wait(1900);
  }],
];

/* Waiting and typing play a little faster than they were recorded. */
const SPEED = {"how-1-pick": 0.7, "how-2-words": 0.6, phone: 0.75};

async function record(lib, origin, [name, hash, [w, h], act]) {
  const take = await lib.open({w, h});
  try {
    await take.page.addInitScript(POINTER);
    await take.page.goto(`${origin}/${hash}`);
    await take.page.locator(".ds-topbar").waitFor({timeout: 60_000});
    await wait(2500);
    if (process.env.README_SHOTS) await take.page.screenshot({path: path.join(process.env.README_SHOTS, `${name}-before.png`)});
    await lib.start(take, name);
    await act(lib, take);
    if (process.env.README_SHOTS) await take.page.screenshot({path: path.join(process.env.README_SHOTS, `${name}-after.png`)});
    await lib.stop(take);
    /* The screencast sends a frame only when something changes; keep 12 a second and each frame's real time. */
    const kept = take.frames.reduce((list, f) => (!list.length || f.t - list.at(-1).t >= 80 ? [...list, f] : list), []);
    const end = take.log.at(-1).t;
    webp(name, kept.map((f, i) => ({file: path.join(take.dir, f.name), ms: Math.min(HOLD, Math.max(60, ((kept[i + 1]?.t ?? end) - f.t) * (SPEED[name] ?? 1)))})), w < 500 ? 390 : name === "hero" ? 1200 : 1000);
  } finally { await lib.close(take); }
}

const wanted = name => !only.length || only.includes(name);
mkdirSync(out, {recursive: true});
let running;
try {
  for (const [name, parts] of CUTS) if (wanted(name)) cut(name, parts);
  const scenes = APP_SCENES.filter(([name]) => wanted(name));
  if (scenes.length) {
    if (!existsSync(path.join(dist, "index.html"))) throw new Error("Build the app first: npm run build");
    running = await app();
    const lib = await recorder(running.origin);
    const first = await lib.open();
    await first.page.addInitScript(POINTER);
    await first.page.goto(`${running.origin}/#make`);
    await first.page.locator(".ds-topbar").waitFor({timeout: 60_000});
    await seed(first.page);
    await lib.close(first);
    for (const scene of scenes) {
      try { await record(lib, running.origin, scene); }
      catch (error) { process.exitCode = 1; console.error(`${scene[0]}: ${error.message.split("\n")[0]}`); }
    }
  }
} finally {
  await running?.stop();
  await removeTree(temp, {maxRetries: 5, retryDelay: 500});
}
process.exit(process.exitCode ?? 0);

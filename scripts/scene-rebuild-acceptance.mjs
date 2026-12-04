// acceptance: every shot of a real reference gets its place rebuilt in the diorama.
//
//   node scripts/scene-rebuild-acceptance.mjs <clip.mp4> [--out <dir>] [--headful]
//
// Uploads the clip in the Film Studio (#block/film), waits for the progressive analysis to end,
// records each shot's geometry (quality, persons, set block count, set source) from the geometry
// responses, then for every shot switches the viewport to "Stage cam", jumps to the shot and saves
// the stage view next to the reference frame at the same time. The pass criterion is visual and is
// judged by the user from the side-by-side images; the script only reports the facts:
//   - every shot that is not a blank title card has a geometry with set blocks (no flat backdrop),
//   - no shot is "skipped" only because it has no person.
// Needs the app at :8787 (current dist + server), ComfyUI :8188 with MoGe-2 + SAM 3.1, Ollama d3.

import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {chromium} from "playwright-core";

const BASE = process.env.COMFYFIELD_URL ?? "http://127.0.0.1:8787";
const clip = process.argv[2];
if (!clip || !existsSync(clip)) throw new Error("usage: node scripts/scene-rebuild-acceptance.mjs <clip.mp4> [--out dir]");
const outIndex = process.argv.indexOf("--out");
const OUT = outIndex > 0 ? process.argv[outIndex + 1] : join(process.cwd(), "output", "scene-rebuild-acceptance");
const headful = process.argv.includes("--headful");
mkdirSync(OUT, {recursive: true});
const CHROME = [
  process.env.CHROME_PATH,
  `${process.env.LOCALAPPDATA}\\ms-playwright\\chromium-1246\\chrome-win64\\chrome.exe`,
  `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
].filter(Boolean).find((path) => existsSync(path));
if (!CHROME) throw new Error("no Chromium found; set CHROME_PATH");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (line) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${line}`);

const browser = await chromium.launch({executablePath: CHROME, headless: !headful, args: ["--use-angle=d3d11", "--enable-unsafe-swiftshader"]});
const context = await browser.newContext({viewport: {width: 1440, height: 900}, colorScheme: "dark"});
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 300)));
const geometries = new Map();
const skips = new Map();
let scan = null;
page.on("response", async (response) => {
  const url = response.url();
  if (response.request().method() !== "POST" || !/\/reference-analysis\//.test(url)) return;
  try {
    const body = await response.json();
    if (/\/scan$/.test(url)) scan = body;
    if (/\/geometry$/.test(url)) {
      for (const geometry of body.geometries ?? []) geometries.set(geometry.shotIndex, geometry);
      for (const error of body.errors ?? []) skips.set(error.shotIndex, error.message);
    }
  } catch {
    // Non-JSON error bodies are reported through the page state below.
  }
});

await page.goto(`${BASE}/#block/film`, {waitUntil: "domcontentloaded", timeout: 90_000});
try {
  const create = page.getByRole("button", {name: "Let's create", exact: true});
  await create.waitFor({state: "visible", timeout: 6_000});
  await create.click();
} catch {
  // No welcome dialog.
}
// A fresh browser is a new guest with no project, and the Film Studio needs one.
if (await page.getByText("No projects yet").isVisible().catch(() => false)) {
  log("no project yet: adding an acceptance project");
  await page.getByRole("button", {name: "New project"}).first().click();
  const name = page.getByLabel("Project name");
  await name.waitFor({state: "visible", timeout: 10_000});
  await name.fill(`Scene rebuild acceptance ${new Date().toISOString().slice(0, 16)}`);
  await page.getByRole("button", {name: "Add project", exact: true}).last().click();
  await sleep(2_000);
  await page.goto(`${BASE}/#block/film`, {waitUntil: "domcontentloaded", timeout: 90_000});
}
const clipTab = page.getByRole("tab", {name: "Clip", exact: true});
await clipTab.waitFor({state: "visible", timeout: 60_000});
await clipTab.click();
const input = page.locator('input[type="file"]').first();
await input.waitFor({state: "attached", timeout: 60_000});
log(`uploading ${basename(clip)}`);
await input.setInputFiles(clip);

// Wait for the progressive analysis to finish (cached, analysed, or stopped).
const started = Date.now();
let info = "";
for (;;) {
  info = await page.evaluate(() => document.querySelector(".fs-reference__analysis .ds-meta")?.innerText ?? "");
  const text = await page.evaluate(() => document.body.innerText);
  if (/Cached for the next run|Cached analysis|shots analysed|analysis cache is partial/i.test(info) || /could not be analysed|geometry stage stopped/i.test(text)) break;
  if (Date.now() - started > 3_600_000) throw new Error(`analysis did not end within 60 min: ${info}`);
  if ((Date.now() - started) % 60_000 < 2_000) log(`waiting: ${info.replace(/\s+/g, " ").slice(0, 140)}`);
  await sleep(2_000);
}
log(`analysis ended: ${info.replace(/\s+/g, " ")}`);
await sleep(1_500);

// Stage cam per shot, next to the reference frame at the shot's middle.
await page.getByRole("tab", {name: "Stage cam"}).click().catch(() => undefined);
const shots = scan?.shots ?? [];
const rows = [];
const tags = page.locator('[aria-label="Jump to a shot"] button');
const tagCount = await tags.count();
for (let index = 0; index < shots.length; index++) {
  const shot = shots[index];
  const geometry = geometries.get(shot.index);
  const number = String(index + 1).padStart(2, "0");
  if (index < tagCount) {
    await tags.nth(index).click();
    await sleep(900);
  }
  const stagePath = join(OUT, `shot-${number}-stage.png`);
  await page.locator(".fs-viewport").screenshot({path: stagePath});
  const middle = (shot.startSec + shot.endSec) / 2;
  const referencePath = join(OUT, `shot-${number}-reference.jpg`);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String(middle), "-i", clip, "-frames:v", "1", "-vf", "scale=640:-2", referencePath]);
  const sidePath = join(OUT, `shot-${number}-side-by-side.jpg`);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", referencePath, "-i", stagePath, "-filter_complex", "[1:v]scale=-2:360[s];[0:v]scale=-2:360[r];[r][s]hstack", sidePath]);
  rows.push({
    shot: index + 1,
    window: [shot.startSec, shot.endSec],
    quality: geometry ? geometry.quality ?? "measured" : null,
    persons: geometry?.persons?.length ?? 0,
    setBlocks: geometry?.set?.length ?? 0,
    setSource: geometry?.setSource ?? null,
    camera: geometry ? {heightM: geometry.camera.heightM, pitchDeg: geometry.camera.pitchDeg, lensMm: geometry.camera.lensMm} : null,
    skip: skips.get(shot.index) ?? null,
    sideBySide: sidePath,
  });
  log(`#${number} ${rows[rows.length - 1].quality ?? "no geometry"} · ${rows[rows.length - 1].persons} person(s) · ${rows[rows.length - 1].setBlocks} set blocks (${rows[rows.length - 1].setSource ?? "-"})${rows[rows.length - 1].skip ? ` · skip: ${rows[rows.length - 1].skip}` : ""}`);
}
// One contact sheet: every shot, reference left and stage cam right.
const sheet = join(OUT, "contact-sheet.jpg");
if (rows.length) {
  const inputs = rows.flatMap((row) => ["-i", row.sideBySide]);
  execFileSync("ffmpeg", ["-v", "error", "-y", ...inputs, "-filter_complex", `${rows.map((_, index) => `[${index}:v]scale=1280:-2[v${index}];`).join("")}${rows.map((_, index) => `[v${index}]`).join("")}vstack=inputs=${rows.length}`, sheet]);
}
const facts = {
  at: new Date().toISOString(),
  clip: basename(clip),
  shots: rows.length,
  withSet: rows.filter((row) => row.setBlocks > 0).length,
  backdropOnly: rows.filter((row) => row.setSource === "background-estimate").length,
  noPersonSkips: rows.filter((row) => row.skip && /no person|no usable person/.test(row.skip) && !/blank/.test(row.skip)).length,
  analysisInfo: info,
  pageErrors,
  rows,
  contactSheet: sheet,
};
writeFileSync(join(OUT, "receipt.json"), JSON.stringify(facts, null, 2));
log(`${facts.withSet}/${facts.shots} shots with a rebuilt set · ${facts.backdropOnly} backdrop-only · ${facts.noPersonSkips} no-person skips · page errors ${pageErrors.length}`);
await browser.close();

// Stage cam versus reference, per shot, for an analysed YouTube section.
//
//   node scripts/youtube-stage-compare.mjs --video=<id> --start=<seconds> [--out=<dir>]
//
// Opens the Film Studio with the section link (the analysis must be cached already, e.g. by
// youtube-capture-acceptance.mjs), switches to Stage cam, screenshots every shot and puts it next
// to the captured reference still of that shot (the middle keyframe). Judged by eye: the question
// is whether the camera, the people and the set sit where they sit in the reference.
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";
import {chromium} from "playwright-core";

const option = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const VIDEO = option("video", "xoXEXZ0Cnwc");
const START = option("start", "45");
const OUT = option("out", join("output", `stage-compare-${VIDEO}-${START}`));
const BASE = option("base", "http://127.0.0.1:8787");
mkdirSync(OUT, {recursive: true});
const CHROME = [process.env.CHROME_PATH, `${process.env.LOCALAPPDATA}/ms-playwright/chromium-1246/chrome-win64/chrome.exe`].filter(Boolean).find((path) => existsSync(path));

const browser = await chromium.launch({executablePath: CHROME, args: ["--use-angle=d3d11", "--enable-unsafe-swiftshader"]});
const page = await (await browser.newContext({viewport: {width: 1440, height: 900}, colorScheme: "dark"})).newPage();
await page.goto(`${BASE}/#block/film`, {waitUntil: "domcontentloaded"});
await page.getByRole("button", {name: "Let's create", exact: true}).click({timeout: 6000}).catch(() => {});
await page.getByRole("tab", {name: "YouTube", exact: true}).click({timeout: 60000});
await page.getByLabel("YouTube link").fill(`https://www.youtube.com/watch?v=${VIDEO}&t=${START}`);
await page.getByRole("button", {name: "Use this link"}).click();
for (let index = 0; index < 60; index++) {
  const info = await page.evaluate(() => document.querySelector(".fs-reference__analysis .ds-meta")?.innerText ?? "");
  if (/Cached analysis/i.test(info)) break;
  await page.waitForTimeout(1000);
}
await page.getByRole("tab", {name: "Stage cam"}).click();
const tags = page.locator('[aria-label="Jump to a shot"] button');
const count = await tags.count();
// The newest capture folder of this video holds the stills of the section just analysed.
const root = join(".comfyfield", "analysis");
const workspaces = readdirSync(root).filter((name) => name.startsWith("workspace-"));
const folders = workspaces.flatMap((workspace) => {
  const video = join(root, workspace, `youtube-${VIDEO}`);
  return existsSync(video) ? readdirSync(video).map((name) => join(video, name)) : [];
}).sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs);
const stills = join(folders[0], "stills");
const rows = [];
for (let index = 0; index < count; index++) {
  await tags.nth(index).click();
  await page.waitForTimeout(900);
  const stage = join(OUT, `shot-${index + 1}-stage.png`);
  await page.locator(".fs-viewport").screenshot({path: stage});
  const middle = readdirSync(stills).find((name) => name.startsWith(`shot-${index}-middle`)) ?? readdirSync(stills).find((name) => name.startsWith(`shot-${index}-kf-1`));
  if (!middle) continue;
  const pair = join(OUT, `shot-${index + 1}-pair.jpg`);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", join(stills, middle), "-i", stage, "-filter_complex", "[0:v]scale=-2:300[r];[1:v]scale=-2:300[s];[r][s]hstack", pair]);
  rows.push(pair);
}
if (rows.length) {
  execFileSync("ffmpeg", ["-v", "error", "-y", ...rows.flatMap((row) => ["-i", row]), "-filter_complex", `${rows.map((_, index) => `[${index}:v]scale=1200:-2[v${index}];`).join("")}${rows.map((_, index) => `[v${index}]`).join("")}vstack=inputs=${rows.length}`, join(OUT, "compare.jpg")]);
}
console.log(`${rows.length} shots compared -> ${join(OUT, "compare.jpg")}`);
await browser.close();

// Records the running app for the journal films: a real Chromium, DevTools screencast at twice the CSS size, and a log
// of every pointer move, so the film draws its own pointer. Raw frames stay outside the repository (JOURNAL_MEDIA_DIR).
import {chromium} from "playwright-core";
import {mkdirSync, readdirSync, writeFileSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import {hold, letGo} from "../lock.mjs";
import {removeTree} from "../../../remove-folder.mjs";

export const APP = process.env.JOURNAL_APP ?? "http://127.0.0.1:8787";
export const MEDIA = process.env.JOURNAL_MEDIA_DIR ?? "";
if (!MEDIA) throw new Error("Set JOURNAL_MEDIA_DIR to a folder outside the repository.");
export const SIZE = {w: 1440, h: 810};

function chrome() {
  if (process.env.JOURNAL_CHROME) return process.env.JOURNAL_CHROME;
  const root = path.join(os.homedir(), "AppData/Local/ms-playwright");
  const newest = readdirSync(root).filter(n => /^chromium-\d+$/.test(n)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))[0];
  return path.join(root, newest, "chrome-win64/chrome.exe");
}

export async function open({w = SIZE.w, h = SIZE.h} = {}) {
  const context = await chromium.launchPersistentContext(process.env.JOURNAL_PROFILE ?? path.join(MEDIA, "profile"), {executablePath: chrome(), headless: true,
    viewport: {width: w, height: h}, deviceScaleFactor: 2,
    // The emulated scale alone gives a screencast at CSS size; this flag makes the frames twice as sharp.
    args: ["--force-device-scale-factor=2", "--ignore-gpu-blocklist", "--enable-gpu-rasterization", "--hide-scrollbars"]});
  const page = context.pages()[0] ?? await context.newPage(), cdp = await context.newCDPSession(page);
  const take = {page, cdp, context, w, h, x: w / 2, y: h / 2, log: [], frames: [], marks: [], t0: 0, dir: "", recording: false};
  cdp.on("Page.screencastFrame", async ({data, metadata, sessionId}) => {
    cdp.send("Page.screencastFrameAck", {sessionId}).catch(() => {});
    if (!take.recording) return;
    const name = `f${String(take.frames.length).padStart(5, "0")}.jpg`;
    writeFileSync(path.join(take.dir, name), Buffer.from(data, "base64"));
    take.frames.push({name, t: metadata.timestamp * 1000 - take.t0});
  });
  return take;
}
export const close = take => take.context.close();

export async function start(take, name) {
  await hold();
  take.dir = path.join(MEDIA, "raw", name);
  await removeTree(take.dir);
  mkdirSync(take.dir, {recursive: true});
  Object.assign(take, {frames: [], log: [], marks: [], t0: Date.now(), recording: true});
  await take.cdp.send("Page.startScreencast", {format: "jpeg", quality: 90, everyNthFrame: 1});
  log(take, "start");
}
export async function stop(take) {
  log(take, "stop");
  await wait(300);
  take.recording = false;
  await take.cdp.send("Page.stopScreencast").catch(() => {});
  letGo();
  writeFileSync(path.join(take.dir, "take.json"), JSON.stringify({w: take.w, h: take.h, frames: take.frames, pointer: take.log, marks: take.marks}));
}

/** Stops the clock while the app works on a result, so others can record and no idle minutes are stored. */
export async function pause(take) {
  await wait(300);
  take.recording = false; take.held = Date.now();
  await take.cdp.send("Page.stopScreencast").catch(() => {});
  letGo();
}
export async function resume(take) {
  await hold();
  take.t0 += Date.now() - take.held; take.recording = true;
  log(take, "resume");
  await take.cdp.send("Page.startScreencast", {format: "jpeg", quality: 90, everyNthFrame: 1});
}

export const wait = ms => new Promise(r => setTimeout(r, ms));
const log = (take, event) => take.log.push({t: Date.now() - take.t0, x: take.x, y: take.y, event});
/** Names a moment ("lit", "done") and, with a locator, where it was on screen, so a film can point its camera at it. */
export async function mark(take, name, locator) {
  const box = locator ? await locator.boundingBox() : null;
  take.marks.push({name, t: Date.now() - take.t0, ...(box ? {box: {x: box.x, y: box.y, w: box.width, h: box.height}} : {})});
  return box;
}
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Moves the pointer like a person: eased, with a slight arc. */
export async function glide(take, x, y, ms = 700) {
  const x0 = take.x, y0 = take.y, arc = Math.hypot(x - x0, y - y0) * 0.05, t0 = Date.now();
  for (let k = 0; k < 1;) {
    k = Math.min(1, (Date.now() - t0) / ms);
    const e = ease(k);
    take.x = x0 + (x - x0) * e; take.y = y0 + (y - y0) * e - Math.sin(Math.PI * e) * arc;
    await take.page.mouse.move(take.x, take.y);
    log(take, "move");
    await wait(10);
  }
}
export const centre = box => [box.x + box.width / 2, box.y + box.height / 2];
/** Moves onto an element and clicks it. */
export async function clickOn(take, locator, ms = 700) {
  await glide(take, ...centre(await locator.boundingBox()), ms);
  await wait(220);
  await click(take);
}
export async function press(take) { await take.page.mouse.down(); log(take, "down"); }
export async function release(take) { await take.page.mouse.up(); log(take, "up"); }
export async function click(take) { await press(take); await wait(90); await release(take); }
/** Types like a person, a steady rhythm without random pauses. */
export async function type(take, text, ms = 45) { for (const c of text) { await take.page.keyboard.type(c); await wait(ms); } }
export const shot = (take, file) => take.page.screenshot({path: file});

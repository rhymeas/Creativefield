// Photographs a journal article at several widths: node rec/look.mjs <url> <out prefix> 1440 390
import {chromium} from "playwright-core";
import {readdirSync} from "node:fs"; import os from "node:os"; import path from "node:path";
const [,, url, out, ...widths] = process.argv, root = path.join(os.homedir(), "AppData/Local/ms-playwright");
const exe = path.join(root, readdirSync(root).filter(n => /^chromium-\d+$/.test(n)).sort().at(-1), "chrome-win64/chrome.exe");
const b = await chromium.launch({executablePath: exe, headless: true});
for (const w of widths.map(Number)) {
  const c = await b.newContext({viewport: {width: w, height: w < 500 ? 844 : 900}, deviceScaleFactor: w < 500 ? 2 : 1, isMobile: w < 500, hasTouch: w < 500}), p = await c.newPage();
  p.on("pageerror", e => console.log("ERR", e.message));
  await p.goto(url); await p.locator(".ds-article").waitFor(); await p.waitForTimeout(1500);
  const h = await p.evaluate(() => document.querySelector(".ds-article").getBoundingClientRect().bottom + scrollY);
  for (let y = 0; y < h; y += 500) { await p.evaluate(y => scrollTo(0, y), y); await p.waitForTimeout(250); }
  await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(2500);
  console.log(w, await p.evaluate(() => ({over: document.documentElement.scrollWidth - innerWidth, videos: [...document.querySelectorAll(".ds-article video")].map(v => [v.src.split("/").pop(), v.videoWidth, v.paused])})));
  await p.screenshot({path: `${out}-${w}.png`, fullPage: true});
  await c.close();
}
await b.close();

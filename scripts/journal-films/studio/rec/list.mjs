// Photographs the journal list at several widths: node rec/list.mjs <base url> <out prefix> 1440 390
import {chromium} from "playwright-core";
import {readdirSync} from "node:fs"; import os from "node:os"; import path from "node:path";
const [,, url, out, ...widths] = process.argv, root = path.join(os.homedir(), "AppData/Local/ms-playwright");
const exe = path.join(root, readdirSync(root).filter(n => /^chromium-\d+$/.test(n)).sort().at(-1), "chrome-win64/chrome.exe");
const b = await chromium.launch({executablePath: exe, headless: true});
for (const w of widths.map(Number)) {
  const c = await b.newContext({viewport: {width: w, height: w < 500 ? 844 : 1000}, deviceScaleFactor: w < 500 ? 2 : 1, isMobile: w < 500, hasTouch: w < 500}), p = await c.newPage();
  p.on("pageerror", e => console.log("ERR", e.message));
  await p.goto(`${url}/#home/journal`); const list = p.locator(".ds-sitesection[data-page]"); await list.waitFor(); await p.waitForTimeout(1500);
  const box = await list.evaluate(e => ({y: e.getBoundingClientRect().top + scrollY, h: e.offsetHeight}));
  for (let y = 0; y < box.h; y += 500) { await p.evaluate(y => scrollTo(0, y), box.y + y); await p.waitForTimeout(200); }
  console.log(w, "overflow", await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), "height", box.h);
  await list.screenshot({path: `${out}-${w}.png`}); await c.close();
}
await b.close();

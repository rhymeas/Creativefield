// The person first, the garment second: a woman tries on a wine red jacket with the Try on block. The real run.
// Usage: node rec/takes/virtual-fitting.mjs <board id>   (a board with the person on the left, the jacket beside her)
import {APP, clickOn, close, glide, mark, open, pause, resume, start, stop, wait} from "../lib.mjs";
const DRY = process.env.JOURNAL_DRY;
const t = await open(), {page} = t;
await page.goto(`${APP}/#canvas/${process.argv[2]}`);
await page.evaluate(() => { localStorage.setItem("creativefield.welcome.v2", "dismissed"); localStorage.setItem("cf.canvas.tip.material-drop", "1"); });
await page.reload();
const pictures = page.locator("img.ds-wb-media"); await pictures.first().waitFor(); await wait(5000);
await page.mouse.move(1350, 500); await page.mouse.wheel(330, 0); await wait(1200);
const person = pictures.nth(0), jacket = pictures.nth(1);
await glide(t, 900, 700, 200);
await start(t, "virtual-fitting");
await mark(t, "person", person); await mark(t, "jacket", jacket); await wait(500);
await clickOn(t, person, 700); await mark(t, "first"); await wait(1000);
await page.keyboard.down("Shift"); await clickOn(t, jacket, 800); await page.keyboard.up("Shift"); await mark(t, "second"); await wait(1100);
const insert = page.locator('.ds-wb-tool[aria-label="Insert"]');
await mark(t, "insert", insert); await clickOn(t, insert, 700); await wait(900);
const item = page.getByText("Try on", {exact: true}).first();
await mark(t, "item", item); await clickOn(t, item, 600); await wait(1100);
const block = page.getByRole("group", {name: "Try on"}).first();
await mark(t, "block", block); await wait(1200);
if (DRY) { await page.screenshot({path: DRY}); await stop(t); await close(t); process.exit(0); }
const go = page.getByRole("button", {name: "Generate"});
await mark(t, "go", go); await clickOn(t, go, 600); await mark(t, "started");
await glide(t, 1330, 720, 800); await wait(1800);
await pause(t);
await page.waitForFunction(() => { const a = [...document.querySelectorAll("img.ds-wb-media")]; return a.length >= 3 && a.every(i => i.complete && i.naturalWidth > 0); }, null, {timeout: 900000, polling: 1000});
await wait(1500);
await resume(t);
await wait(1500); await mark(t, "done");
for (const [i, img] of (await pictures.all()).entries()) await mark(t, `picture${i}`, img);
console.log((await pictures.evaluateAll(a => a.map(e => e.src.split("/assets/")[1]))).join("\n"));
await stop(t); await close(t);

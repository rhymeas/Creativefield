// One sentence changes one part: a brass desk lamp gets a black shade through a Modify block. The real run.
// Usage: node rec/takes/canvas-modify.mjs <board id>   (a board that holds only the lamp)
import {APP, clickOn, close, glide, mark, open, pause, resume, start, stop, type, wait} from "../lib.mjs";
const DRY = process.env.JOURNAL_DRY;
const t = await open(), {page} = t;
await page.goto(`${APP}/#canvas/${process.argv[2]}`);
// A returning person: no welcome and no one-time tip.
await page.evaluate(() => { localStorage.setItem("creativefield.welcome.v2", "dismissed"); localStorage.setItem("cf.canvas.tip.material-drop", "1"); });
await page.reload();
const lamp = page.locator("img.ds-wb-media").first(); await lamp.waitFor(); await wait(4000);
// Room on the right for the block and its result.
await page.mouse.move(1350, 500); await page.mouse.wheel(330, 0); await wait(1200);
await glide(t, 900, 640, 200);
await start(t, "canvas-modify");
await mark(t, "lamp", lamp); await wait(500);
await clickOn(t, lamp, 700); await wait(900);
// Every picture has a plus handle; the one that shows belongs to the selected picture.
const pluses = page.getByRole("button", {name: "Connect to a block"});
const plus = pluses.nth(Math.max(0, await pluses.evaluateAll(a => a.findIndex(e => getComputedStyle(e).opacity === "1"))));
await mark(t, "plus", plus); await clickOn(t, plus, 600); await wait(900);
const item = page.getByText("Modify", {exact: true}).first();
await mark(t, "item", item); await clickOn(t, item, 600); await wait(1100);
const block = page.getByRole("group", {name: "Modify"}).first(), field = page.locator("textarea").last();
await mark(t, "block", block);
await clickOn(t, field, 500); await wait(300);
await mark(t, "typing"); await type(t, "Make only the lamp shade matte black. Keep everything else.", 45); await mark(t, "typed"); await wait(700);
await mark(t, "blockTyped", block);
if (DRY) { await page.screenshot({path: DRY}); await stop(t); await close(t); process.exit(0); }
const go = page.getByRole("button", {name: "Generate"});
await mark(t, "go", go); await clickOn(t, go, 600); await mark(t, "started");
await glide(t, 1330, 660, 800); await wait(1800);
await pause(t);
await page.waitForFunction(() => { const a = [...document.querySelectorAll("img.ds-wb-media")]; return a.length >= 2 && a.every(i => i.complete && i.naturalWidth > 0); }, null, {timeout: 900000, polling: 1000});
await wait(1500);
await resume(t);
await wait(1500); await mark(t, "done");
await clickOn(t, {boundingBox: async () => ({x: 1340, y: 640, width: 2, height: 2})}, 500); await wait(1500);
for (const [i, img] of (await page.locator("img.ds-wb-media").all()).entries()) await mark(t, `picture${i}`, img);
console.log((await page.locator("img.ds-wb-media").evaluateAll(a => a.map(e => e.src.split("/assets/")[1]))).join("\n"));
await stop(t); await close(t);

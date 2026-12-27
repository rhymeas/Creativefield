// A sentence becomes the first picture of an empty board: Insert, Create, type, Generate. The real run.
// Usage: node rec/takes/canvas-create.mjs <board id>   (an empty board)
import {APP, clickOn, close, glide, mark, open, pause, resume, start, stop, type, wait} from "../lib.mjs";
const DRY = process.env.JOURNAL_DRY;
const t = await open(), {page} = t;
await page.goto(`${APP}/#canvas/${process.argv[2]}`);
await page.evaluate(() => { localStorage.setItem("creativefield.welcome.v2", "dismissed"); localStorage.setItem("cf.canvas.tip.material-drop", "1"); });
await page.reload();
const insert = page.locator('.ds-wb-tool[aria-label="Insert"]'); await insert.waitFor(); await wait(4000);
await glide(t, 900, 640, 200);
await start(t, "canvas-create");
await wait(500);
await mark(t, "insert", insert); await clickOn(t, insert, 700); await wait(900);
const item = page.getByText("Create", {exact: true}).first();
await mark(t, "item", item); await clickOn(t, item, 600); await wait(1100);
const block = page.getByRole("group", {name: "Create"}).first(), field = page.locator("textarea").last();
await mark(t, "block", block);
await clickOn(t, field, 500); await wait(300);
await mark(t, "typing"); await type(t, "A white teapot on dark stone beside a window, side view, soft morning light.", 45); await mark(t, "typed"); await wait(700);
// A wide picture for a wide subject.
const format = block.getByRole("button", {name: /1\.5K/});
await mark(t, "format", format); await clickOn(t, format, 600); await wait(900);
const tile = page.getByTitle("3:2 (Photo)");
await mark(t, "tile", tile); await clickOn(t, tile, 600); await wait(1000);
await clickOn(t, format, 500); await wait(700);
await mark(t, "blockTyped", block);
if (DRY) { await page.screenshot({path: DRY}); await stop(t); await close(t); process.exit(0); }
const go = page.getByRole("button", {name: "Generate"});
await mark(t, "go", go); await clickOn(t, go, 600); await mark(t, "started");
await glide(t, 1300, 700, 800); await wait(1800);
await pause(t);
await page.waitForFunction(() => { const a = [...document.querySelectorAll("img.ds-wb-media")]; return a.length >= 1 && a.every(i => i.complete && i.naturalWidth > 0); }, null, {timeout: 900000, polling: 1000});
await wait(1500);
await resume(t);
await wait(1500); await mark(t, "done");
for (const [i, img] of (await page.locator("img.ds-wb-media").all()).entries()) await mark(t, `picture${i}`, img);
console.log((await page.locator("img.ds-wb-media").evaluateAll(a => a.map(e => e.src.split("/assets/")[1]))).join("\n"));
await stop(t); await close(t);

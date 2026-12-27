// One board around one original: another colour above, a real place below, and live, a new angle. The real run. A second,
// still take shows the same board with its cards moved close together, for the tall phone film.
// Usage: node rec/takes/canvas-workbench.mjs <board id>   (a board with the backpack and two finished Modify branches)
import {APP, clickOn, close, glide, mark, open, pause, resume, start, stop, wait} from "../lib.mjs";
const DRY = process.env.JOURNAL_DRY;
const t = await open({w: 1920, h: 900}), {page} = t;
await page.goto(`${APP}/#canvas/${process.argv[2]}`);
await page.evaluate(() => { localStorage.setItem("creativefield.welcome.v2", "dismissed"); localStorage.setItem("cf.canvas.tip.material-drop", "1"); });
await page.reload();
const original = page.locator('img[alt="Trail backpack"]').first(); await original.waitFor(); await wait(5000);
// Room on the right for the new view and its result.
await glide(t, 1500, 780, 200);
await start(t, "canvas-workbench");
await mark(t, "original", original);
for (const [i, img] of (await page.locator("img.ds-wb-media").all()).entries()) await mark(t, `before${i}`, img);
await wait(700);
await clickOn(t, original, 800); await wait(900);
// Close on the chosen picture (Zoom to selection), with room to its right for the new branch.
await page.keyboard.press("Shift+2"); await wait(900);
await page.mouse.move(1500, 450); await page.mouse.wheel(330, 0); await wait(900);
await mark(t, "near", original);
// Every picture has a plus handle; the one that shows belongs to the selected picture.
const pluses = page.getByRole("button", {name: "Connect to a block"});
const plus = pluses.nth(Math.max(0, await pluses.evaluateAll(a => a.findIndex(e => getComputedStyle(e).opacity === "1"))));
await mark(t, "plus", plus); await clickOn(t, plus, 600); await wait(900);
const item = page.getByText("New view", {exact: true}).first();
await mark(t, "item", item); await clickOn(t, item, 600); await wait(1200);
const one = page.getByText("One view", {exact: true});
await mark(t, "one", one); await clickOn(t, one, 700); await wait(900);
const pick = page.getByRole("group", {name: "New view"}).getByText("Front", {exact: true});
await mark(t, "select", pick); await clickOn(t, pick, 700); await wait(900);
const option = page.getByText("Left side", {exact: true}).last();
await mark(t, "option", option); await clickOn(t, option, 600); await wait(900);
await mark(t, "block", page.getByRole("group", {name: "New view"}).first());
if (DRY) { await page.screenshot({path: DRY}); await stop(t); await close(t); process.exit(0); }
const go = page.getByRole("button", {name: "Generate"}).last();
await mark(t, "go", go); await clickOn(t, go, 600); await mark(t, "started");
await glide(t, 1750, 800, 800); await wait(1800);
await pause(t);
const have = await page.locator("img.ds-wb-media").count();
await page.waitForFunction(n => { const a = [...document.querySelectorAll("img.ds-wb-media")]; return a.length > n && a.every(i => i.complete && i.naturalWidth > 0); }, have, {timeout: 900000, polling: 1000});
await wait(1500);
await resume(t);
await wait(1500); await mark(t, "done"); await mark(t, "made", page.locator("img.ds-wb-media").last());
await clickOn(t, {boundingBox: async () => ({x: 1800, y: 800, width: 2, height: 2})}, 600); await wait(600);
await page.keyboard.press("Shift+1"); await wait(1800); await mark(t, "all");
for (const [i, img] of (await page.locator("img.ds-wb-media").all()).entries()) await mark(t, `picture${i}`, img);
console.log((await page.locator("img.ds-wb-media").evaluateAll(a => a.map(e => e.alt + " " + e.src.split("/assets/")[1]))).join("\n"));
await stop(t);
// The same board, its cards moved close together by the board's own save, so the pictures are large in the tall frame.
const url = await page.evaluate(async id => `/api/v1/workspaces/${(await (await fetch("/api/v1/workspaces")).json())[0].id}/threads/${id}/board`, process.argv[2]);
const board = await page.evaluate(async url => (await fetch(url)).json(), url);
const items = board.document.items, to = (item, x, y, w, h) => Object.assign(item, {x, y, ...(w ? {w, h} : {})});
const pack = items.find(i => i.name === "Trail backpack"), blocks = items.filter(i => i.kind === "block").sort((a, b) => a.y - b.y);
to(pack, 0, 370, 420, 420);
blocks.forEach((block, i) => {
  to(block, 480, i * 400 + 40);
  to(items.find(item => item.id === board.document.edges.find(edge => edge.from === block.id).to), 790, i * 400, 370, 370);
});
await page.evaluate(([url, body]) => fetch(url, {method: "PUT", headers: {"Content-Type": "application/json"}, body}), [url, JSON.stringify({revision: board.revision, document: board.document})]);
await page.setViewportSize({width: 1200, height: 1500}); Object.assign(t, {w: 1200, h: 1500});
await page.reload(); await page.locator("img.ds-wb-media").first().waitFor(); await wait(3000);
await page.keyboard.press("Shift+1"); await wait(1800);
await start(t, "canvas-workbench-board");
for (const [i, img] of (await page.locator("img.ds-wb-media").all()).entries()) await mark(t, `picture${i}`, img);
for (const [i, card] of (await page.getByRole("group", {name: /Modify|New view/}).all()).entries()) await mark(t, `card${i}`, card);
await wait(600); await stop(t); await close(t);

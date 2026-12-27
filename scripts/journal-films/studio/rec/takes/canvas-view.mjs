// A sneaker on the canvas gets two more views with the New view block: its back, then its other side. The real runs.
// Usage: node rec/takes/canvas-view.mjs <board id>   (a board that holds only the sneaker)
import {APP, close, glide, mark, open, pause, resume, clickOn, centre, start, stop, wait} from "../lib.mjs";
const t = await open({w: 1920, h: 900}), {page} = t;
await page.goto(`${APP}/#canvas/${process.argv[2]}`);
// A returning person: no welcome and no one-time tip.
await page.evaluate(() => { localStorage.setItem("creativefield.welcome.v2", "dismissed"); localStorage.setItem("cf.canvas.tip.material-drop", "1"); });
await page.reload();
const shoe = page.locator('img[src*="ce36fbad"]').first(); await shoe.waitFor(); await wait(4000);
// Make room on the right for the block and its results.
await page.mouse.move(1500, 750); await page.mouse.wheel(500, 0); await wait(1200);
const results = page.locator('img[src*="content?w=640"]');
await glide(t, 700, 760, 200);
await start(t, "canvas-view");
const s = await mark(t, "shoe", shoe);
await wait(700);
await glide(t, s.x + s.width * 0.62, s.y + s.height * 0.3, 700); await wait(200);
await page.mouse.down(); await wait(90); await page.mouse.up(); t.log.push({t: Date.now() - t.t0, x: t.x, y: t.y, event: "down"}, {t: Date.now() - t.t0 + 90, x: t.x, y: t.y, event: "up"});
await wait(900);
const plus = page.getByRole("button", {name: "Connect to a block"});
await mark(t, "plus", plus); await clickOn(t, plus, 700); await wait(1100);
const item = page.getByText("New view", {exact: true}).first();
await mark(t, "item", item); await clickOn(t, item, 700); await wait(1500);
const one = page.getByText("One view", {exact: true});
await mark(t, "one", one); await clickOn(t, one, 700); await wait(900);
const block = page.getByRole("button", {name: /^View/}).first();

async function view(name, n) {
  await mark(t, `select${n}`, block); await clickOn(t, block, 700); await wait(900);
  const option = page.getByText(name, {exact: true}).last();
  await mark(t, `option${n}`, option); await clickOn(t, option, 600); await wait(900);
  const go = page.getByRole("button", {name: "Generate"});
  const before = await results.count();
  await mark(t, `go${n}`, go); await clickOn(t, go, 600); await mark(t, `started${n}`);
  await glide(t, t.x + 30, t.y + 130, 700); await wait(1800);
  await mark(t, `waiting${n}`);
  await pause(t);
  for (let i = 0; i < 600 && !(await results.count() > before && await results.last().evaluate(e => e.complete && e.naturalWidth > 0)); i++) await wait(1000);
  await wait(1500);
  await resume(t);
  await wait(1700);
  await mark(t, `result${n}`, results.last());
}
await view("Back", 1);
await view("Left side", 2);
await glide(t, 900, 790, 900); await wait(1500);
await mark(t, "end");
for (const [i, img] of (await results.all()).entries()) await mark(t, `picture${i}`, img);
await mark(t, "shoeEnd", shoe);
await page.screenshot({path: process.env.JOURNAL_MEDIA_DIR + "/work/canvas-view-end.png"});
console.log(await results.evaluateAll(a => a.map(e => e.src.split("/assets/")[1])));
await stop(t); await close(t);

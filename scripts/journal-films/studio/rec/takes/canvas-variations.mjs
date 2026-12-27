// A brass lamp on the canvas goes through the Variate block twice: first new colours, then new shapes. The real runs.
// Usage: node rec/takes/canvas-variations.mjs <board id>   (a board that holds only the lamp)
import {APP, close, glide, mark, open, pause, resume, clickOn, start, stop, wait} from "../lib.mjs";
const t = await open({w: 1920, h: 1200}), {page} = t;
await page.goto(`${APP}/#canvas/${process.argv[2]}`);
// A returning person: no welcome and no one-time tip.
await page.evaluate(() => { localStorage.setItem("creativefield.welcome.v2", "dismissed"); localStorage.setItem("cf.canvas.tip.material-drop", "1"); });
await page.reload(); await wait(9000);
const lamp = page.locator('img[src*="4a937e5b"][src*="w=1280"]').first();
// Make room for the block on the right and a second row of results below.
await page.mouse.move(1600, 1000); await page.mouse.wheel(500, 160); await wait(1200);
const results = page.locator('img[src*="content?w=640"]');
await glide(t, 800, 1040, 200);
await start(t, "canvas-variations");
const s = await mark(t, "lamp", lamp);
await wait(700);
await glide(t, s.x + s.width * 0.75, s.y + s.height * 0.3, 700); await wait(200);
await clickOn(t, lamp, 100); await wait(900);
const plus = page.getByRole("button", {name: "Connect to a block"});
await mark(t, "plus", plus); await clickOn(t, plus, 700); await wait(1100);
const item = page.getByText("Variate", {exact: true}).first();
await mark(t, "item", item); await clickOn(t, item, 700); await wait(1500);
const facts = page.getByRole("button", {name: /Same as Picture/}).first();
const go = page.getByRole("button", {name: "Generate"});

async function run(n) {
  const before = await results.count();
  await mark(t, `go${n}`, go); await clickOn(t, go, 700); await mark(t, `started${n}`);
  await glide(t, t.x + 40, t.y + 150, 700); await wait(1800);
  await mark(t, `waiting${n}`);
  await pause(t);
  const ready = () => results.evaluateAll(a => a.filter(e => e.complete && e.naturalWidth > 0).length);
  for (let i = 0; i < 900 && !(await ready() >= before + 2); i++) await wait(1000);
  await wait(1500);
  await resume(t);
  await wait(2000);
  await mark(t, `result${n}`, results.last());
}
await run(1);
// The second pass: the settings line holds Color or Form.
await mark(t, "facts", facts); await clickOn(t, facts, 800); await wait(1100);
const form = page.getByText("Form", {exact: true}).first();
await mark(t, "form", form); await clickOn(t, form, 700); await wait(900);
await mark(t, "direction", page.getByText("More organic", {exact: true}).first());
await wait(900);
await run(2);
await glide(t, 900, 1100, 900); await wait(1500);
await mark(t, "end");
for (const [i, img] of (await results.all()).entries()) await mark(t, `picture${i}`, img);
await mark(t, "lampEnd", lamp);
await page.screenshot({path: process.env.JOURNAL_MEDIA_DIR + "/work/canvas-variations-end.png"});
console.log(await results.evaluateAll(a => a.map(e => e.src.split("/assets/")[1])));
await stop(t); await close(t);

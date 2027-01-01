// A picture of a red teapot becomes a 3D card through the Make 3D block, which is then turned in the 3D view. The real
// run takes two minutes, so the film cuts it: one take up to the Make 3D button, one with the finished card.
// Usage: node rec/takes/canvas-model.mjs start <board id>   (a board that holds only the teapot; the run is started
// by hand or with `run`), then node rec/takes/canvas-model.mjs turn <board id>   (the same board with its finished card)
import {APP, centre, clickOn, close, glide, mark, open, press, release, start, stop, wait} from "../lib.mjs";
const [part, board] = process.argv.slice(2);
const t = await open(), {page} = t;
await page.goto(`${APP}/#canvas/${board}`);
await page.evaluate(() => { localStorage.setItem("creativefield.welcome.v2", "dismissed"); localStorage.setItem("cf.canvas.tip.material-drop", "1"); });
await page.reload();
const pictures = page.locator("img.ds-wb-media"); await pictures.first().waitFor(); await wait(6000);
await page.mouse.move(1350, 500); await page.mouse.wheel(300, 0); await wait(1500);
await glide(t, 900, 660, 200);
if (part === "start") {
  const pot = pictures.first();
  await start(t, "canvas-model-start");
  await mark(t, "pot", pot); await wait(300);
  await clickOn(t, pot, 600); await wait(700);
  // Every picture has a plus handle; the one that shows belongs to the selected picture.
  const pluses = page.getByRole("button", {name: "Connect to a block"});
  const plus = pluses.nth(Math.max(0, await pluses.evaluateAll(a => a.findIndex(e => getComputedStyle(e).opacity === "1"))));
  await mark(t, "plus", plus); await clickOn(t, plus, 500); await wait(800);
  const item = page.getByText("Make 3D", {exact: true}).first();
  await mark(t, "item", item); await clickOn(t, item, 500); await wait(1000);
  const block = page.getByRole("group", {name: "Make 3D"}).first(), go = block.getByRole("button", {name: "Make 3D", exact: true});
  await mark(t, "block", block); await mark(t, "go", go);
  await glide(t, ...centre(await go.boundingBox()), 600); await mark(t, "over"); await wait(900);
} else {
  const items = page.locator("[data-item] > :first-child"), model = items.last();
  await start(t, "canvas-model");
  await mark(t, "pot", items.first()); await mark(t, "model", model); await wait(1500);
  await glide(t, ...centre(await model.boundingBox()), 600); await wait(200);
  await page.mouse.dblclick(t.x, t.y); await mark(t, "opened");
  const spin = page.getByRole("button", {name: "Spin turntable"}); await spin.waitFor({timeout: 60000});
  const canvas = page.locator("canvas").filter({visible: true}).last();
  await wait(3000);
  const box = await mark(t, "viewer", canvas), y = box.y + box.height * 0.45;
  // Turned by hand, slowly: one long drag to the side, then back further.
  await glide(t, box.x + box.width * 0.72, y, 600); await wait(200);
  await mark(t, "drag"); await press(t); await glide(t, box.x + box.width * 0.34, y, 2600); await release(t); await wait(500);
  await press(t); await glide(t, box.x + box.width * 0.66, y - 14, 2600); await release(t); await wait(400);
  await mark(t, "spin", spin); await clickOn(t, spin, 600); await mark(t, "spinning");
  await glide(t, box.x + box.width * 0.94, box.y + box.height * 0.6, 600); await wait(6000);
}
await mark(t, "done");
await stop(t); await close(t);

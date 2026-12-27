// The Relight tool on a portrait in flat light: the key light is dragged to the left, a take is made, then to the right.
// Usage: node rec/takes/light-direction.mjs <project id> <portrait file>   (an empty project, so the feed shows only this)
import {APP, click, close, glide, mark, open, pause, press, release, resume, start, stop, wait} from "../lib.mjs";
const [, , project, portrait] = process.argv;
const PROMPT = "Low warm sunlight hits her from one side only. The other half of her face is in deep shadow. Keep her face, hair, jacket and the plain wall.";
const t = await open(), {page} = t;
await page.goto(`${APP}/#image/flux2-klein-relight`); await wait(2000);
// A returning person has seen the welcome; the project is this film's own.
await page.evaluate(id => {
  localStorage.setItem("creativefield.welcome.v2", "dismissed");
  for (const key of Object.keys(localStorage)) if (key.startsWith("comfyfield.project:v1:")) localStorage.setItem(key, id);
}, project);
await page.reload(); await wait(4000);
await page.locator("input[type=file]").first().setInputFiles(portrait);
await page.getByLabel("Edit prompt").first().fill(PROMPT);
await wait(5000);
await page.mouse.move(900, 500); await page.mouse.wheel(0, 478); await wait(2000);
const tiles = () => page.evaluate(() => [...document.querySelectorAll('img[src*="/assets/"]')]
  .map(i => ({r: i.getBoundingClientRect(), ok: i.complete && i.naturalWidth > 0, src: i.src}))
  .filter(i => i.ok && i.r.x > 340 && i.r.width > 200).map(i => ({x: i.r.x, y: i.r.y, w: i.r.width, h: i.r.height, src: i.src})));
/** Where the pictures of the feed are now, newest first. */
const markTiles = async name => (await tiles()).slice(0, 3).forEach((b, i) => t.marks.push({name: `${name}${i}`, t: Date.now() - t.t0, box: {x: b.x, y: b.y, w: b.w, h: b.h}}));
const stage = page.locator(".ds-flashlight__stage"), generate = page.getByRole("button", {name: "Generate image"});
const at = async (x, y) => { const b = await stage.boundingBox(); return [b.x + b.width * x, b.y + b.height * y]; };
await glide(t, 330, 420, 100);
await start(t, "light-direction");
await markTiles("start"); await mark(t, "source", page.locator(".cf-image-input").first()); await mark(t, "prompt", page.getByLabel("Edit prompt").first());
await wait(1500);
await glide(t, 210, 560, 600);
// Scroll the tool panel to the light, as a person does with the wheel.
for (let i = 0; i < 90 && (await stage.boundingBox()).y + (await stage.boundingBox()).height > 660; i++) { await page.mouse.wheel(0, 14); await wait(25); }
await wait(700);
await mark(t, "guide", stage);
await glide(t, ...await at(0.5, 0.5), 600); await wait(200);
await press(t); await mark(t, "grab");
await glide(t, ...await at(0.1, 0.5), 1100); await release(t); await mark(t, "leftSet");
await wait(900);
const run = async (name, count) => {
  await glide(t, ...await generate.boundingBox().then(b => [b.x + b.width / 2, b.y + b.height / 2]), 800); await wait(300);
  await mark(t, `${name}Press`); await click(t);
  await wait(500); await glide(t, 334, 640, 500); await wait(900);
  await pause(t);
  for (let i = 0; (await tiles()).length < count; i++) { if (i > 900) throw new Error("No result"); await wait(1000); }
  await wait(1500);
  await resume(t); await wait(700);
  await mark(t, `${name}Done`); await markTiles(name); await wait(2000);
};
await run("left", 2);
await glide(t, ...await at(0.1, 0.5), 800); await wait(200);
await press(t); await mark(t, "grab2");
await glide(t, ...await at(0.9, 0.5), 1400); await release(t); await mark(t, "rightSet");
await wait(900);
await run("right", 3);
await wait(1000);
console.log((await tiles()).slice(0, 3).map(i => i.src.match(/assets\/([0-9a-f-]+)/)[1]).join(" "));
await stop(t); await close(t);

// A corduroy sample is dragged from the tray onto the seat of an armchair; the real run, wait included.
// Usage: node rec/takes/material-swap.mjs <board id>
import {APP, close, glide, mark, open, press, release, clickOn, centre, start, stop, wait} from "../lib.mjs";
const t = await open(), {page} = t;
await page.goto(`${APP}/#canvas/${process.argv[2]}`);
const sample = page.locator('[aria-label^="Yellow corduroy"]').first(), chair = page.locator('img[src*="85a22f81"]').first();
await sample.waitFor();
// The one-time tip has done its work on this board; a returning person does not see it.
await page.evaluate(() => localStorage.setItem("cf.canvas.tip.material-drop", "1")); await page.reload(); await sample.waitFor(); await wait(4000);
// The app reads the picture's parts once; carry the sample over it before the recording, so the take has no waiting.
const seat = await chair.boundingBox();
await glide(t, ...centre(await sample.boundingBox()), 200); await press(t);
await glide(t, seat.x + seat.width * 0.4, seat.y + seat.height * 0.57, 400); await wait(9000);
await glide(t, 1250, 660, 300); await release(t); await wait(800);
await page.keyboard.press("Escape"); await wait(500);
await glide(t, 980, 660, 200);
await start(t, "material-swap");
const from = await mark(t, "sample", sample);
await mark(t, "chair", chair); await wait(500);
await glide(t, ...centre(from), 800); await wait(350);
await press(t);
const c = await chair.boundingBox(), at = (x, y) => [c.x + c.width * x, c.y + c.height * y];
await glide(t, centre(from)[0] + 14, centre(from)[1] - 60, 350);
await glide(t, ...at(0.4, 0.57), 1000);
await wait(400);
for (let i = 0; i < 60 && await page.getByText("Analyzing image").count(); i++) { t.x += i % 2 ? 1 : -1; await page.mouse.move(t.x, t.y); await wait(500); }
await mark(t, "lit"); await wait(1600);
await release(t); await mark(t, "dropped");
await wait(900);
const apply = page.getByRole("button", {name: /^apply$/i}).first();
await apply.waitFor({timeout: 30000});
const whole = page.getByText("Whole", {exact: true}).first();
await mark(t, "whole", whole); await clickOn(t, whole, 700); await wait(900);
await mark(t, "apply", apply); await clickOn(t, apply, 600);
await mark(t, "started");
await glide(t, 1010, 640, 900);
const busy = page.getByText(/Waiting for GPU|Analyzing|Reading part|Applying|Blending/).first();
for (let i = 0, quiet = 0; i < 240 && quiet < 3; i++) { await wait(1000); quiet = await busy.count() ? 0 : quiet + 1; }
await mark(t, "done"); await wait(2500);
for (const [i, img] of (await page.locator(".ds-workbench img, [class*=workbench] img").all()).entries()) if ((await img.boundingBox())?.width > 150) await mark(t, `picture${i}`, img);
await stop(t); await close(t);

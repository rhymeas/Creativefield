// A green velvet sample is dragged from the tray onto the shade of a brass desk lamp; the real run, wait cut out.
// Usage: node rec/takes/material-swap.mjs <board id>   (a board that holds only the lamp)
import {APP, clickOn, close, centre, glide, mark, open, pause, press, release, resume, start, stop, wait} from "../lib.mjs";
const DRY = process.env.JOURNAL_DRY;
const t = await open(), {page} = t;
await page.goto(`${APP}/#canvas/${process.argv[2]}`);
// The one-time tips have done their work on this board; a returning person does not see them.
await page.evaluate(() => { localStorage.setItem("creativefield.welcome.v2", "dismissed"); localStorage.setItem("cf.canvas.tip.material-drop", "1"); });
await page.reload();
const sample = page.locator('[aria-label^="Green velvet:"]').first(), lamp = page.locator("img.ds-wb-media").first();
await lamp.waitFor(); await wait(4000);
await page.mouse.move(1350, 500); await page.mouse.wheel(360, 0); await wait(1200);
// The app reads the picture's parts once; carry the sample over it before the recording, so the take has no waiting.
const seat = await lamp.boundingBox(), shade = () => [seat.x + seat.width * 0.38, seat.y + seat.height * 0.3];
await glide(t, ...centre(await sample.boundingBox()), 200); await press(t);
await glide(t, ...shade(), 400); await wait(12000);
await glide(t, 1350, 640, 300); await release(t); await wait(800);
await page.keyboard.press("Escape"); await wait(800);
await glide(t, 900, 660, 200);
await start(t, "material-swap");
const from = await mark(t, "sample", sample);
await mark(t, "lamp", lamp); await wait(500);
await glide(t, ...centre(from), 800); await wait(350);
await press(t);
await glide(t, centre(from)[0] + 14, centre(from)[1] - 60, 350);
await glide(t, ...shade(), 1000);
await wait(400);
for (let i = 0; i < 60 && await page.getByText("Analyzing image").count(); i++) { t.x += i % 2 ? 1 : -1; await page.mouse.move(t.x, t.y); await wait(500); }
await mark(t, "lit"); await wait(1600);
await release(t); await mark(t, "dropped");
await wait(900);
const apply = page.getByRole("button", {name: /^apply$/i}).first(), part = page.getByText("Part", {exact: true}).first();
await apply.waitFor({timeout: 30000});
await mark(t, "part", part); await wait(1200);
if (DRY) { await page.screenshot({path: DRY}); await stop(t); await close(t); process.exit(0); }
await mark(t, "apply", apply); await clickOn(t, apply, 700);
await mark(t, "started");
await glide(t, 1330, 660, 800); await wait(1800);
await pause(t);
const busy = page.getByText(/Waiting for GPU|Analyzing|Reading part|Applying|Blending|Generating|Queued/).first();
for (let i = 0, quiet = 0; i < 600 && quiet < 4; i++) { await wait(1000); quiet = await busy.count() ? 0 : quiet + 1; }
await wait(1500);
await resume(t);
await wait(2500); await mark(t, "done");
for (const [i, img] of (await page.locator("img.ds-wb-media").all()).entries()) await mark(t, `picture${i}`, img);
console.log((await page.locator("img.ds-wb-media").evaluateAll(a => a.map(e => e.src.split("/assets/")[1]))).join("\n"));
await stop(t); await close(t);

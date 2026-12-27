// Remove background on a portrait with loose hair: select the photo on the canvas, press the scissors, wait for the run.
// Usage: node rec/takes/clean-cutout.mjs <board id>   (a board with the one photo)
import {APP, centre, click, close, glide, mark, open, pause, resume, start, stop, wait} from "../lib.mjs";
const t = await open(), {page} = t;
await page.goto(`${APP}/#canvas/${process.argv[2]}`);
// A returning person has seen the welcome and the canvas tip.
await page.evaluate(() => { localStorage.setItem("creativefield.welcome.v2", "dismissed"); localStorage.setItem("cf.canvas.tip.material-drop", "1"); });
await page.reload();
const photo = page.locator('img[src*="9a1842e7"]').first();
await photo.waitFor(); await wait(5000);
await glide(t, 1180, 640, 200);
await start(t, "clean-cutout");
await mark(t, "photo", photo); await wait(600);
const p = await photo.boundingBox();
await glide(t, p.x + p.width * 0.72, p.y + p.height * 0.62, 800); await wait(250);
await click(t); await mark(t, "selected"); await wait(1100);
const cut = page.getByRole("button", {name: "Remove background"}).first();
await mark(t, "scissors", cut);
await glide(t, ...centre(await cut.boundingBox()), 900); await wait(900);
await mark(t, "press"); await click(t); await mark(t, "started");
await wait(700);
await glide(t, 1150, 600, 800); await wait(1200);
await pause(t);
await page.waitForFunction(() => document.querySelectorAll("img.ds-wb-media").length >= 2 && [...document.querySelectorAll("img.ds-wb-media")].every(i => i.complete && i.naturalWidth > 0), null, {timeout: 900000, polling: 1000});
await resume(t);
await wait(1500); await mark(t, "done");
// A click on the empty canvas puts the tool bars away, so the two pictures stand alone.
await glide(t, 1200, 650, 500); await click(t); await mark(t, "cleared"); await wait(1500);
for (const [i, img] of (await page.locator("img.ds-wb-media").all()).entries()) await mark(t, `picture${i}`, img);
await wait(1500);
await stop(t); await close(t);

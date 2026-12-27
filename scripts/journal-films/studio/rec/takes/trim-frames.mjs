// A car jump is cut with Video > Trim: the In handle goes to just before the landing, the Out handle just after it,
// then the real cut runs. Every step of a drag is marked with the frame under the handle, so the film can show it.
// Usage: node rec/takes/trim-frames.mjs   (project "CreativeField heist v4", the dune jump clip)
import {APP, clickOn, close, centre, glide, mark, open, pause, press, release, resume, start, stop, wait} from "../lib.mjs";
const PROJECT = "704d3ac6-a0e0-4b8d-8ef3-01f9935b2caa", CLIP = "5862981d-ef02-4565-95e1-2a5dbfb83533", FRAMES = 107, IN = 12, OUT = 48;
const t = await open({w: 1440, h: 900}), {page} = t;
await page.goto(`${APP}/#video`);
await wait(3000);
const close_ = page.getByRole("button", {name: /let's create/i});
if (await close_.count()) { await page.getByRole("button", {name: /close/i}).first().click(); await wait(1500); }
await page.evaluate(([id]) => {
  for (const key of Object.keys(localStorage)) if (key.startsWith("comfyfield.project:v1:")) localStorage.setItem(key, id);
}, [PROJECT]);
await page.goto(`${APP}/#video/trim/${CLIP}`); await page.reload();
const track = page.locator(".ds-trim__track"), video = page.locator(".ds-trim__stage video");
await track.waitFor({timeout: 60000});
await page.locator(".ds-trim__strip img").nth(11).waitFor({timeout: 60000}); await wait(2500);
await glide(t, 1250, 640, 200);
await start(t, "trim-frames");
const box = await mark(t, "preview", video), bar = await mark(t, "track", track);
await mark(t, "readout", page.locator(".ds-trim__range-readout"));
await mark(t, "button", page.getByRole("button", {name: "Trim video", exact: true}));
await wait(900);
const x = frame => bar.x + bar.width * frame / FRAMES, y = bar.y + bar.height / 2;
const value = async label => Number(await page.getByRole("slider", {name: label}).getAttribute("aria-valuenow"));
/** Drags a handle frame by frame and marks "<name>:<step>:<frame under the handle>" after each step. */
const drag = async (name, label, from, to, by, ms) => {
  const handle = page.getByRole("slider", {name: label});
  await glide(t, ...centre(await handle.boundingBox()), 800); await wait(300);
  await mark(t, `${name}-grab`); await press(t);
  for (let v = from, i = 0; v !== to; i++) {
    v = to > from ? Math.min(to, v + by) : Math.max(to, v - by);
    await glide(t, x(v), y, ms); await wait(40);
    await mark(t, `${name}:${i}:${await value(label)}`);
  }
  await wait(500);
  await release(t); await mark(t, name, page.locator(".ds-trim__range-readout"));
};
await drag("in", "In point", 0, IN, 1, 90);
// One arrow key moves a handle by one frame: make the readout show exactly the frame.
const exact = async (label, want) => { await page.getByRole("slider", {name: label}).focus(); for (let v = await value(label), i = 0; v !== want && i < 20; v = await value(label), i++) { await page.keyboard.press(v < want ? "ArrowRight" : "ArrowLeft"); await wait(160); } };
await exact("In point", IN); await mark(t, "in-exact"); await wait(3000);
await drag("out", "Out point", FRAMES, OUT, 2, 60);
await exact("Out point", OUT); await mark(t, "out-exact"); await wait(1500);
await glide(t, x(IN), y - 140, 500);
const button = page.getByRole("button", {name: "Trim video", exact: true});
await clickOn(t, button, 900); await mark(t, "started"); await wait(700);
await pause(t);
await page.getByText("Trimmed video").first().waitFor({timeout: 120000}); await wait(3000);
await resume(t);
await glide(t, 1300, 800, 700); await wait(1500);
await mark(t, "result", page.locator("video[controls]").first());
await mark(t, "resultReadout", page.getByText("Trimmed video").first());
await wait(2000);
console.log(await page.locator("video[controls]").first().getAttribute("src"));
await stop(t); await close(t);

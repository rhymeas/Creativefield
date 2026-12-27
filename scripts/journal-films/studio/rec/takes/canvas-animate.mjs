// A still of a lighthouse gets one movement with the Animate block on a canvas board; the real local run, wait cut out.
// Usage: node rec/takes/canvas-animate.mjs <board id>   (a board with one picture card "Lighthouse" at 0,0, 420 x 420)
import {APP, clickOn, close, glide, mark, open, pause, resume, start, stop, type, wait} from "../lib.mjs";
const board = process.argv[2], t = await open({w: 1440, h: 900}), {page} = t;
await page.goto(`${APP}/#canvas/${board}`);
const still = page.locator('[aria-label="Lighthouse"]').first();
await still.waitFor(); await wait(5000);
await glide(t, 1250, 760, 200);
await start(t, "canvas-animate");
await mark(t, "still", still); await wait(900);
await clickOn(t, still, 800); await wait(700);
const insert = page.getByRole("button", {name: /^insert/i}).first();
await mark(t, "insert", insert); await clickOn(t, insert, 700); await wait(700);
const tile = page.getByRole("menuitem", {name: /^animate/i}).or(page.locator('[role=menu] button, .ds-wb-menu button').filter({hasText: /^Animate$/})).first();
await mark(t, "tile", tile); await clickOn(t, tile, 700); await wait(1200);
const field = page.locator("textarea").last(), block = page.locator('[aria-label="Animate"]').first();
await mark(t, "field", field); await clickOn(t, field, 700); await wait(300);
await type(t, "Waves hit the rocks and the clouds drift.", 55); await wait(900);
const pill = page.getByRole("button", {name: /5 s/}).last();
await mark(t, "pill", pill); await clickOn(t, pill, 700); await wait(900);
const length = page.getByRole("button", {name: /length/i}).last();
await mark(t, "length", length); await clickOn(t, length, 600); await wait(700);
const three = page.getByRole("option", {name: /3 s/}).or(page.getByRole("menuitemradio", {name: /3 s/})).or(page.getByRole("menuitem", {name: /3 s/})).or(page.getByText("3 s", {exact: true})).last();
await mark(t, "three", three); await clickOn(t, three, 500); await wait(900);
const shorter = page.getByRole("button", {name: /3 s/}).first();
await mark(t, "pill3", shorter); await clickOn(t, shorter, 600); await wait(700);
const send = page.getByRole("button", {name: /^animate$/i}).last();
await mark(t, "send", send); await clickOn(t, send, 700);
await mark(t, "started"); await glide(t, 1250, 760, 900); await wait(3500);
await mark(t, "busy", page.getByRole("group", {name: "Generating"}).first());
await pause(t);
const done = () => page.evaluate(async id => {
  const ws = "51cdde46-e5f3-467d-a6fc-2e468846d39f", b = await (await fetch(`/api/v1/workspaces/${ws}/threads/${id}/board`)).json();
  return b.document.items.some(item => item.kind === "video");
}, board);
for (let i = 0; i < 1200 && !await done(); i++) await wait(2000);
if (!await done()) throw new Error("No clip landed.");
await page.mouse.click(1300, 700); await page.keyboard.press("Escape"); await wait(6000);
await resume(t);
await wait(2500);
await mark(t, "block", page.getByText("Animate", {exact: true}).first().locator("xpath=ancestor::*[contains(@class,'ds-wb-frame')][1]"));
const made = page.locator(".ds-wb-frame--media").filter({has: page.locator("video, img")}).last();
await mark(t, "clip", made); await wait(3000);
await stop(t);
// The board once more, for the last shot: move the clip beside the still first (still and clip side by side, block
// below), then open it fresh so the app fits them into view.
await page.evaluate(async id => {
  const url = `/api/v1/workspaces/51cdde46-e5f3-467d-a6fc-2e468846d39f/threads/${id}/board`;
  const {revision, document} = await (await fetch(url)).json();
  for (const item of document.items) Object.assign(item, item.kind === "video" ? {x: 444, y: 0, w: 420, h: 420} : item.kind === "image" ? {x: 0, y: 0, w: 420, h: 420} : {x: 308, y: 478});
  delete document.view;
  const saved = await fetch(url, {method: "PUT", headers: {"content-type": "application/json"}, body: JSON.stringify({revision, document})});
  if (!saved.ok) throw new Error(`Board not saved: ${saved.status}`);
}, board);
await page.goto(`${APP}/#library`); await wait(1000); await page.goto(`${APP}/#canvas/${board}`);
const card = page.locator(".ds-wb-frame--media");
await wait(9000);
await start(t, "canvas-animate-board");
await mark(t, "still", page.locator('[aria-label="Lighthouse"]').first());
await mark(t, "clip", card.filter({has: page.locator("video, img")}).last());
await mark(t, "block", page.locator(".ds-wb-frame").filter({hasText: "Waves hit"}).first());
await wait(2000); await stop(t); await close(t);

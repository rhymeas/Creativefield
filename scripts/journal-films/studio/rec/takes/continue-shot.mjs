// The clip gets the Extend video block, one sentence and its length. The pointer rests on Generate without pressing:
// the run behind the film was made once, and the second take (mode "after") films its board.
// Usage: node rec/takes/continue-shot.mjs ask <board with one video card "Lighthouse storm" at 0,0, 420 x 420>
//        node rec/takes/continue-shot.mjs after <board where the longer clip has landed>
import {APP, centre, clickOn, close, glide, mark, open, start, stop, type, wait} from "../lib.mjs";
const [mode, board] = process.argv.slice(2), t = await open({w: 1440, h: 900}), {page} = t;
await page.goto(`${APP}/#canvas/${board}`);
const clip = page.locator('[aria-label="Lighthouse storm"]').first();
await clip.waitFor(); await wait(5000);
await glide(t, 1250, 760, 200);
if (mode === "ask") {
await start(t, "continue-shot-ask");
await mark(t, "source", clip); await wait(1200);
await clickOn(t, clip, 800); await wait(700);
const insert = page.getByRole("button", {name: /^insert/i}).first();
await mark(t, "insert", insert); await clickOn(t, insert, 700); await wait(700);
const tile = page.getByRole("menuitem", {name: /^extend video/i}).or(page.locator('[role=menu] button, .ds-wb-menu button').filter({hasText: /^Extend video$/})).first();
await mark(t, "tile", tile); await clickOn(t, tile, 700); await wait(1200);
const field = page.locator("textarea").last();
await mark(t, "field", field); await clickOn(t, field, 700); await wait(300);
await type(t, "The next wave breaks over the rocks.", 55); await wait(900);
const pill = page.getByRole("button", {name: /5 s/}).last();
await mark(t, "pill", pill); await clickOn(t, pill, 700); await wait(900);
const length = page.getByRole("button", {name: /extend by/i}).or(page.getByRole("combobox", {name: /extend by/i})).last();
await mark(t, "length", length); await clickOn(t, length, 600); await wait(800);
const three = page.getByRole("option", {name: /3 s/}).or(page.getByRole("menuitemradio", {name: /3 s/})).or(page.getByRole("menuitem", {name: /3 s/})).or(page.getByText("3 s", {exact: true})).last();
await mark(t, "three", three); await clickOn(t, three, 500); await wait(900);
const send = page.getByRole("button", {name: /^generate$/i}).last();
await mark(t, "send", send); await glide(t, ...centre(await send.boundingBox()), 700); await wait(1500);
await stop(t);
} else {
const made = page.locator('[aria-label="video"]').first();
await made.waitFor();
await start(t, "continue-shot");
await mark(t, "source", clip); await mark(t, "clip", made); await wait(800);
await glide(t, ...centre(await made.boundingBox()), 900);
await wait(600);
const play = page.getByRole("button", {name: /^play /i}).last();
await mark(t, "play", play); await clickOn(t, play, 500); await wait(6500);
await stop(t);
}
await close(t);

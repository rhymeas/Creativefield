// Exercise the real showcase without a database, worker, or user profile.
import assert from "node:assert/strict";
import {existsSync, realpathSync} from "node:fs";
import {chromium} from "playwright-core";
import {createServer} from "vite";

const server = await createServer({
  logLevel: "error",
  server: {
    host: "127.0.0.1", port: 0, open: false, hmr: false, proxy: {},
    // A linked worktree can share dependencies with another checkout.
    fs: {allow: [process.cwd(), realpathSync("node_modules/@fontsource")]},
  },
});
let browser;
try {
  await server.listen();
  const chrome = process.env.COMFYFIELD_CHROME;
  browser = await chromium.launch(chrome ? {executablePath: chrome} :
    process.platform === "win32" && !existsSync(chromium.executablePath()) ? {channel: "chrome"} : {});
  const page = await browser.newPage({reducedMotion: "reduce"});
  page.setDefaultTimeout(45000);
  const base = server.resolvedUrls.local[0];
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(base).origin || /^\/(api|comfy)\//.test(url.pathname)) return route.abort();
    return route.continue();
  });
  await page.goto(base + "#ds", {waitUntil:"domcontentloaded"});
  const open = page.getByRole("button", {name:"Open dialog", exact:true}).first();
  const dialog = page.getByRole("dialog", {name:"Choose a model"});
  const row = dialog.getByRole("radio");
  const done = dialog.getByRole("button", {name:"Done", exact:true});
  for (const width of [1440, 2400, 390]) {
    const phone = width === 390;
    await page.setViewportSize({width, height: phone ? 844 : 900});
    await open.click();
    await row.waitFor();
    await dialog.evaluate(async el => {
      await document.fonts.ready;
      await Promise.all(el.getAnimations().map(a => a.finished));
    });
    const box = await row.boundingBox();
    const action = await done.boundingBox();
    assert(box && action, "Model and footer actions must be visible");
    const expected = phone ? 348 : 411;
    assert(Math.abs(box.width - expected) < 1, width + "px viewport: model choice " + box.width + "px, expected " + expected);
    assert(action.width <= 100 && action.height >= (phone ? 44 : 32), "Keep Done compact and tappable");
    assert(await dialog.evaluate(el => [el, ...el.querySelectorAll(".ds-dialog__body, .ds-option__main, footer")]
      .every(part => part.scrollWidth <= part.clientWidth)), "Dialog content overflows horizontally");
    await done.click();
    await dialog.waitFor({state:"detached"});
    console.log("Dialog at " + width + "px: choice " + box.width + "px, Done " + action.width + "px, no overflow");
  }
} finally {
  await browser?.close();
  await server.close();
}

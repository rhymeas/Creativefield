/** The two pages the phone door serves: the Connect page before pairing (self-contained, the server's
 *  one static page) and, after it, the built app marked as a phone's view. */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { staticPage } from "./static-page";

export const CONNECT_POLICY = "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export const APP_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** `ended`: this phone sent a cookie that no longer counts (removed, 30 days unused, or the door was turned off). */
export function connectPage(ended: boolean): string {
  return staticPage({
    tone: "needs",
    title: ended ? "This phone is no longer connected" : "Scan the code on your computer",
    text: ended ? "On your computer, open Settings, choose Connect a phone and scan the new code." : "On your computer, open Settings, turn on Use on my phone and choose Connect a phone.",
    button: "Connect",
    script: "/connect.js",
  });
}

export const CONNECT_SCRIPT = `(function () {
  var code = location.hash.slice(1), button = document.getElementById("page-action");
  var title = document.querySelector("h1"), text = document.querySelector("main p");
  if (!button || !/^[A-Za-z0-9_-]{22}$/.test(code)) return;
  title.textContent = "Connect this phone";
  text.textContent = "You can look at your projects and files from here. Use it at home, not on public Wi-Fi.";
  button.hidden = false;
  button.addEventListener("click", function () {
    button.disabled = true; button.textContent = "Connecting";
    fetch("/pair", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: code }) })
      .then(function (response) {
        if (response.ok) { history.replaceState(null, "", "/"); location.reload(); return; }
        return response.json().then(function (problem) { title.textContent = problem.title; text.textContent = problem.error; button.hidden = true; });
      })
      .catch(function () {
        text.textContent = "Your computer did not answer. Check that it is on and on the same Wi-Fi.";
        button.disabled = false; button.textContent = "Try again";
      });
  });
})();
`;

/** The built app, told it is a phone's view. No manifest: there is no offline install over plain http. */
export async function phoneAppPage(uiRoot: string): Promise<string> {
  const source = await readFile(path.join(uiRoot, "index.html"), "utf8");
  return source
    .replace(/<link\s[^>]*rel="(?:manifest|apple-touch-icon)"[^>]*>/gi, "")
    .replace(/<meta\s[^>]*name="(?:mobile-web-app-capable|apple-mobile-web-app-[a-z-]+)"[^>]*>/gi, "")
    .replace(/<head(?:\s[^>]*)?>/i, head => `${head}<meta name="creativefield-door" content="phone">`);
}

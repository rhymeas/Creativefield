/* The one small page for the places where the app cannot draw itself: the pages are being rebuilt, the embedded editor
   cannot be reached, an unknown address. One sentence, one action, raw text behind Details. Nothing inline but the
   style and no request to another site (it works under every CSP the server sets), phone width first. The React app is not running here, so the
   colours repeat src/ds/tokens.css (test/static-page.test.ts keeps them equal). */
import type { FastifyReply, FastifyRequest } from "fastify";
import brand from "../src/ds/brand.json";

export const PAGE_COLORS = {
  "--surface-page": "#0f1113",
  "--surface-control": "#1c1e20",
  "--surface-subtle": "rgba(255, 255, 255, 0.05)",
  "--surface-hover": "rgba(255, 255, 255, 0.08)",
  "--text-primary": "#f7f7f8",
  "--text-secondary": "#898a8b",
  "--line-hairline": "rgba(255, 255, 255, 0.06)",
  "--accent": "#2fa8ff",
  "--status-danger": "#e8b46a",
  "--brand": brand.color,
  "--text-on-brand": brand.ink,
} as const;

export type StaticPage = {
  /** amber = failed, blue = needs something, sparkle = working. */
  tone: "failed" | "needs" | "working";
  title: string;
  text: string;
  /** An empty href opens the same address again. `top` leaves an embedding frame. */
  action?: { label: string; href: string; top?: boolean };
  details?: string;
  /** A button the page's script reveals and answers (the phone's Connect page): that page's main action. */
  button?: string;
  /** A script of this server, for a page that opens itself again. (A meta refresh does not reload an address with a #.) */
  script?: string;
};

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ENTITIES[char]);
const BADGE = { failed: "!", needs: "i", working: "&#10022;" };

export function staticPage({ tone, title, text, action, details, script, button }: StaticPage): string {
  const colors = Object.entries(PAGE_COLORS).map(([name, value]) => `${name}:${value}`).join(";");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">${script ? `<script defer src="${escapeHtml(script)}"></script>` : ""}
<title>${escapeHtml(title)}</title><style>
:root{color-scheme:dark;${colors}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;background:var(--surface-page);color:var(--text-primary);font:14px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
main{width:100%;max-width:420px;display:flex;flex-direction:column;align-items:center;gap:12px;padding:28px 24px;border-radius:18px;background:var(--surface-control);border:1px solid var(--line-hairline);text-align:center;overflow-wrap:anywhere;animation:in .16s ease-out}
@keyframes in{from{opacity:0;transform:translateY(4px)}}
@media (prefers-reduced-motion:reduce){main{animation:none}}
.badge{display:grid;place-items:center;width:40px;height:40px;border-radius:999px;background:var(--surface-subtle);color:var(--accent);font-size:18px;font-weight:600}
.badge.failed{color:var(--status-danger)}
h1{margin:0;font-size:17px;font-weight:500}
p{margin:0;color:var(--text-secondary)}
a,button{margin-top:6px;border:0;font:inherit;cursor:pointer;min-height:44px;display:inline-flex;align-items:center;padding:9px 18px;border-radius:999px;background:var(--surface-hover);color:var(--text-primary);font-weight:600;text-decoration:none}
a:hover,button:hover{filter:brightness(1.25)}
button{background:var(--brand);color:var(--text-on-brand)}
button[hidden]{display:none}
a:focus-visible,button:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
details{max-width:100%;font-size:12px;color:var(--text-secondary)}
summary{cursor:pointer}
details p{margin-top:8px;font-size:12px}
</style></head><body><main${script ? ' style="animation:none"' : ""}>
<div class="badge ${tone}" aria-hidden="true">${BADGE[tone]}</div>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(text)}</p>
${action ? `<a href="${escapeHtml(action.href)}"${action.top ? ' target="_top"' : ""}>${escapeHtml(action.label)}</a>` : ""}
${button ? `<button type="button" id="page-action" hidden>${escapeHtml(button)}</button>\n` : ""}${details ? `<details><summary>Details</summary><p>${escapeHtml(details)}</p></details>` : ""}
</main></body></html>`;
}

/** A person's browser opening an address, not an API call or a file request. */
export function wantsPage(request: { method?: string; headers: FastifyRequest["headers"] }): boolean {
  return (request.method === "GET" || request.method === "HEAD") && String(request.headers.accept ?? "").includes("text/html");
}

/** The headers of a static page. `frameAncestors` names who may show it in a frame (nobody by default). */
export const pagePolicy = (frameAncestors = "'none'") => `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors ${frameAncestors}`;

export function sendPage(reply: FastifyReply, status: number, page: StaticPage, frameAncestors?: string) {
  // A route that already set its own policy keeps it.
  if (!reply.hasHeader("Content-Security-Policy")) reply.header("Content-Security-Policy", pagePolicy(frameAncestors));
  return reply.code(status).header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff")
    .type("text/html; charset=utf-8").send(staticPage(page));
}

/** An embedded editor (node editor, film editor) that did not open. `appOrigin` is the studio that frames it. */
export function sendEditorProblem(reply: FastifyReply, status: number, appOrigin: string, details?: string) {
  const page: StaticPage = status >= 500
    ? { tone: "failed", title: "The editor is not reachable", text: "ComfyUI may still be starting, so try again in a moment.", action: { label: "Try again", href: "" }, details }
    : { tone: "needs", title: "The editor did not open", text: "Open it again from your workspace in CreativeField.", action: { label: "Open CreativeField", href: `${appOrigin}/`, top: true }, details };
  return sendPage(reply, status, page, `'self' ${appOrigin}`);
}

/** Addresses nothing answers: a person gets a page with the way back, a program keeps Fastify's JSON answer. */
export function unknownAddress(appOrigin: string) {
  return (request: FastifyRequest, reply: FastifyReply) => {
    if (wantsPage(request) && !request.url.startsWith("/api/"))
      return sendPage(reply, 404, { tone: "needs", title: "This page does not exist", text: "The address does not lead anywhere in CreativeField.", action: { label: "Open CreativeField", href: `${appOrigin}/` } });
    return reply.code(404).send({ message: `Route ${request.method}:${request.url} not found`, error: "Not Found", statusCode: 404 });
  };
}

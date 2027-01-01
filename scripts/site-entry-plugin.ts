import type {Plugin} from "vite";
import {blogEntries} from "./journal-entries";

/** Keep the article list and anchor geometry, without shipping all the article bodies.
 * Vite watches these data imports as config dependencies. */
export function siteEntry(): Plugin {
  const id = "virtual:journal-index";
  return {
    name: "creativefield-site-entry",
    resolveId(name) { if (name === id) return "\0" + id; },
    load(name) {
      if (name !== "\0" + id) return;
      return "export default " + JSON.stringify(blogEntries());
    },
    /* The server's sitemap lists the same articles as the blog (server/site-index.ts). */
    generateBundle() {
      this.emitFile({type: "asset", fileName: "journal-pages.json", source: JSON.stringify(blogEntries().map(({slug, date}) => ({slug, date})))});
    },
    transformIndexHtml(_html, context) {
      // The hash belongs to this build. A hint never fetches an older shell by guessing its URL.
      for (const file of Object.values(context.bundle ?? {})) {
        if (file.type === "chunk" && file.moduleIds.some(id => id.replaceAll("\\", "/").endsWith("/src/team/TeamShell.tsx"))) {
          return [{tag:"meta", attrs:{name:"creativefield-studio", content:"/" + file.fileName}, injectTo:"head"}];
        }
      }
    },
  };
}

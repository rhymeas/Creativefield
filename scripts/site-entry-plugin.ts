import type {Plugin} from "vite";
import {JOURNAL} from "../src/team/journal";
import {workspaceGuides} from "../src/team/journal/workspace-list";

/** Keep the article list and anchor geometry, without shipping all the article bodies.
 * Vite watches these data imports as config dependencies. */
export function siteEntry(): Plugin {
  const summaries = JOURNAL.map(({slug, title, lead, thumb, kind, loop}) => ({slug, title, lead, thumb, kind, loop}));
  const id = "virtual:journal-index";
  return {
    name: "creativefield-site-entry",
    resolveId(name) { if (name === id) return "\0" + id; },
    load(name) {
      if (name !== "\0" + id) return;
      const areas=Object.fromEntries(workspaceGuides.map(g=>[g.slug,g.area]));
      return "export const areas="+JSON.stringify(areas)+"; export default " + JSON.stringify(summaries);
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

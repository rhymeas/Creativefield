/* What ComfyUI itself lists in its model folders, asked over HTTP. A models folder on a network drive is never looked at
   from here (paths.ts localFolder), but what ComfyUI lists there is still there: it is not offered or downloaded again.
   Only for a ComfyUI on this computer; an unanswered folder counts as empty. */
import {FOLDER_FALLBACK, onThisComputer} from "./model-install";

const clean = (name: string) => name.replace(/\\/g, "/");

export function listedModels(origin: string) {
  const asked = new Map<string, Promise<Set<string> | undefined>>();
  const list = (folder: string | undefined): Promise<Set<string> | undefined> => {
    if (!folder || !onThisComputer(origin)) return Promise.resolve(undefined);
    let found = asked.get(folder);
    if (!found) {
      found = fetch(`${origin}/models/${encodeURIComponent(folder)}`, {signal: AbortSignal.timeout(15_000), redirect: "error"})
        .then(async response => {
          const files: unknown = response.ok ? await response.json() : undefined;
          return Array.isArray(files) ? new Set(files.filter(file => typeof file === "string").map(clean)) : undefined;
        }).catch(() => undefined);
      asked.set(folder, found);
    }
    return found;
  };
  return {
    has: async (folder: string, name: string) => !!(await list(folder))?.has(clean(name)) || !!(await list(FOLDER_FALLBACK[folder]))?.has(clean(name)),
    /** ComfyUI has a folder of this kind, wherever it is. */
    knows: async (folder: string) => !!(await list(folder)) || !!(await list(FOLDER_FALLBACK[folder])),
  };
}

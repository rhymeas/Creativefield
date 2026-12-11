/* The app's side of the word search (server/picture-concepts.ts,): masks for words such as "person" or
   "text" on one picture, from the worker's warm SAM 3 helper (about 0.2 s per word once the picture is read).
   Every tool that splits or selects shares this one asker. */
import {workspacePath} from "../team/api";

/** Masks found for `prompt` (asked whole, a comma list included): with `union`, one mask holding them all (black when none),
 *  otherwise one per instance. null when no worker here has the word search; the caller then uses its own route. */
export type ConceptAsker = (sourceAssetId: string, prompt: string, options?: {union?: boolean; threshold?: number}) => Promise<string[] | null>;

/** `workerId` prefers that worker; the masks are kept in the picture's own project. */
export function conceptAsker(workspaceId: string, workerId?: string, fetcher: typeof fetch = fetch): ConceptAsker {
  let missing = false; // a worker without the word search answers 404 once; later questions skip straight to the caller's route
  return async (sourceAssetId, prompt, options = {}) => {
    if (missing) return null;
    const response = await fetcher(`/api/v1${workspacePath(workspaceId, "part-grid/concepts")}`, {
      method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({assetId: sourceAssetId, ...(workerId ? {workerId} : {}), prompts: [prompt],
        ...(options.threshold !== undefined ? {threshold: options.threshold} : {}), ...(options.union ? {union: true} : {})}),
    }).catch(() => undefined);
    if (response?.status === 404) missing = true;
    if (!response?.ok) return null;
    const answer = await response.json().catch(() => undefined) as {union?: string; masks?: {assetId: string}[]} | undefined;
    if (options.union) return typeof answer?.union === "string" ? [answer.union] : null;
    return Array.isArray(answer?.masks) ? answer.masks.map(mask => mask.assetId).filter(id => typeof id === "string") : null;
  };
}

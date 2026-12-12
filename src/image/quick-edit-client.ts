/* The app's side of warm edges and fill (server/picture-quick.ts,): BiRefNet's soft edges and LaMa's fill from
   the worker's warm helper, about 0.4 s each instead of a 4-5 s queued run. Every tool that splits a picture shares it
   through the layer blocks (layer-blocks.ts). */
import {workspacePath} from "../team/api";

export type Box = {x: number; y: number; w: number; h: number};

/** null means "run your queued workflow": the helper is starting, missing or failed. */
export type QuickEditor = {
  /** With `box`, the edges of that part of the stored picture: the server cuts it, the browser sends nothing. */
  matte: (sourceAssetId: string, box?: Box) => Promise<string | null>;
  fill: (sourceAssetId: string, maskAssetId: string) => Promise<string | null>;
  /** Start the helper now, so it is ready by the time the split needs edges and fill. */
  warm: () => void;
};

/** `workerId` prefers that worker; results are kept in the picture's own project. */
export function quickEditor(workspaceId: string, workerId?: string, fetcher: typeof fetch = fetch): QuickEditor {
  let missing = false; // a worker without the helper answers 404 once; later questions go straight to the queue
  const ask = async (verb: "matte" | "fill" | "warm", body: Record<string, unknown>): Promise<string | null> => {
    if (missing) return null;
    const response = await fetcher(`/api/v1${workspacePath(workspaceId, `part-grid/quick/${verb}`)}`, {
      method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({...body, ...(workerId ? {workerId} : {})}),
    }).catch(() => undefined);
    if (response?.status === 404) missing = true;
    if (!response?.ok) return null;
    const answer = await response.json().catch(() => undefined) as {assetId?: unknown} | undefined;
    return typeof answer?.assetId === "string" ? answer.assetId : null;
  };
  return {
    matte: (sourceAssetId, box) => ask("matte", {assetId: sourceAssetId, ...(box ? {box} : {})}),
    fill: (sourceAssetId, maskAssetId) => ask("fill", {assetId: sourceAssetId, maskId: maskAssetId}),
    warm: () => { void ask("warm", {}); },
  };
}

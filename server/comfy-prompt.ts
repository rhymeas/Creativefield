// Every prompt this app sends to a ComfyUI outside a run: marked as ours (a frozen worker is restarted only while no
// other program's job is there, worker-restart.ts) and taken back when its caller gives up on it.

/** The body of POST /prompt; `name` says which part of the app asked. */
export const ownPrompt = (graph: unknown, name: string) => ({prompt: graph, client_id: `comfyfield-${name}`, extra_data: {comfyfield: {own: name}}});

/** Takes one prompt of ours back, by its id only: deleted while it waits, then ComfyUI's per-job cancel, which stops
 *  that job alone. An older ComfyUI has no such route and reads any interrupt as "stop whatever runs": no interrupt. */
export async function removeOwnPrompt(base: string, id: string, fetchImpl: typeof fetch = fetch) {
  const call = (url: string, body?: unknown) => fetchImpl(url, {method: "POST", signal: AbortSignal.timeout(5_000),
    ...(body ? {headers: {"content-type": "application/json"}, body: JSON.stringify(body)} : {})});
  const quiet = () => undefined, cancel = `/jobs/${encodeURIComponent(id)}/cancel`;
  await call(`${base}/queue`, {delete: [id]}).catch(quiet);
  /* Native ComfyUI has this route under /api, also where queue and history are served without a prefix. */
  const bare = new URL(base).pathname === "/";
  const response = await call(`${base}${bare ? "/api" : ""}${cancel}`).catch(quiet);
  if (bare && (response?.status === 404 || response?.status === 405)) await call(`${base}${cancel}`).catch(quiet);
}

/** Waits for one prompt of ours. `wait` calls `over` once ComfyUI shows the job has ended; ending any other way
 *  (timeout, abort, error) takes the job back. */
export async function ownJob<T>(base: string, id: string, fetchImpl: typeof fetch, wait: (over: () => void) => Promise<T>): Promise<T> {
  let over = false;
  try { return await wait(() => { over = true; }); }
  finally { if (!over) await removeOwnPrompt(base, id, fetchImpl); }
}

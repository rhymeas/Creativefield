/** ComfyUI's /system_stats, asked under /api: ComfyUI 0.50 logs that the bare address will be removed. A 404 means an
 *  older server (or a stand-in) that only has the bare one. `base` is the worker's origin, with or without "/api".
 *  A worker that is reached under "/api" (a proxy, a hosted ComfyUI) is never asked outside it: its 404 is the answer. */
export async function systemStats(base, get) {
  const prefixed = /\/api$/.test(base), root = base.replace(/\/api$/, "");
  const response = await get(`${root}/api/system_stats`);
  return response.status === 404 && !prefixed ? get(`${root}/system_stats`) : response;
}

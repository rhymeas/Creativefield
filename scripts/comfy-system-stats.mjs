/** ComfyUI's /system_stats, asked under /api: ComfyUI 0.50 logs that the bare address will be removed. `base` is the
 *  worker's origin, with or without "/api". Without it, the bare address is asked when the /api answer is no stats
 *  answer: a 404 (an older server or a stand-in), or something in front that keeps /api for itself (401, 403, 405, a
 *  page instead of JSON). A worker that is reached under "/api" (a proxy, a hosted ComfyUI) is never asked outside it.
 *  Only headers are read here, so the caller can still read the body of what comes back. */
const noStats = response => [401, 403, 404, 405].includes(response.status)
  || (response.status === 200 && !/json/i.test(response.headers?.get("content-type") ?? "json"));

export async function systemStats(base, get) {
  const prefixed = /\/api$/.test(base), root = base.replace(/\/api$/, "");
  const response = await get(`${root}/api/system_stats`);
  if (prefixed || !noStats(response)) return response;
  const bare = await get(`${root}/system_stats`);
  /* Neither has them: a refusal or a sign-in page says more than the bare address's own miss. */
  return response.status === 404 || !(noStats(bare) || bare.status >= 400) ? bare : response;
}

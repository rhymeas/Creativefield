/* A hosted guest's files stay in their own browser. Every picture, clip and sound the app asks for
   is answered from this browser's copy first; the first request stores it. Nothing here runs on a
   local install, which registers no worker. Cached by asset id, so a copy outlives the guest's
   server workspace. */
const CACHE = "creativefield-library-v1";
const CONTENT = /^\/api\/v1\/workspaces\/([^/]+)\/assets\/([0-9a-f-]{36})\/content$/i;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  const match = url.origin === self.location.origin && url.pathname.match(CONTENT);
  if (match) event.respondWith(serve(event.request, url, match[2].toLowerCase(),match[1]));
});

async function serve(request, url, id, workspace) {
  const cache = await caches.open(CACHE), key = `/browser-library/file/${id}`;
  let stored = await cache.match(key);
  if (stored) {
    const record=await cache.match("/browser-library/record/"+id);
    const owner=record && (await record.json()).workspaceId;
    const linked=await cache.match("/browser-library/linked/"+workspace);
    const otherLinked=owner && owner!==workspace && await cache.match("/browser-library/linked/"+owner);
    // Never answer from a previous account. Ordinary guest recovery still works.
    if(otherLinked || (linked && owner && owner!==workspace))return fetch(request);
    if(linked && !await canRead(workspace))return new Response(null,{status:403});
  }
  if (!stored) {
    /* Always the whole file: the Cache API refuses a partial answer, and a video asks in ranges. */
    const fresh = await fetch(url.pathname, { credentials: "same-origin" });
    if (!fresh.ok) return fresh;
    const fallbackFresh = () => {
      if (request.headers.has("range")) { void fresh.body?.cancel?.().catch(() => {}); return fetch(request); }
      if (!url.searchParams.has("download")) return fresh;
      const h = new Headers(fresh.headers);
      h.set("Content-Disposition", (h.get("Content-Disposition") ?? "attachment").replace(/^inline/, "attachment"));
      return new Response(fresh.body, { status: fresh.status, statusText: fresh.statusText, headers: h });
    };
    try { await cache.put(key, fresh.clone()); stored = await cache.match(key); } catch { return fallbackFresh(); }
    if (!stored) return fallbackFresh();
    void fresh.body?.cancel?.().catch(() => {});
  }
  const headers = new Headers(stored.headers);
  if (url.searchParams.has("download")) headers.set("Content-Disposition", (headers.get("Content-Disposition") ?? "attachment").replace(/^inline/, "attachment"));
  headers.set("Accept-Ranges", "bytes");
  const range = request.headers.get("range");
  if (!range) return new Response(stored.body, { status: 200, headers });
  try {
    const blob = await stored.blob(), size = blob.size, parts = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    const suffix = parts && !parts[1] && parts[2] ? Number(parts[2]) : 0;
    const start = parts ? (suffix ? Math.max(size - suffix, 0) : Number(parts[1] || 0)) : NaN;
    const end = parts && parts[1] && parts[2] ? Math.min(Number(parts[2]), size - 1) : size - 1;
    if (!(start <= end) || start >= size) { headers.set("Content-Range", `bytes */${size}`); headers.delete("Content-Length"); return new Response(null, { status: 416, headers }); }
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(blob.slice(start, end + 1), { status: 206, headers });
  } catch {
    return fetch(request);
  }
}

// Share only the in-flight read. Never keep a permission result across sign-outs.
let memberships;
async function canRead(workspace) {
  memberships??=fetch("/api/v1/workspaces",{credentials:"same-origin",cache:"no-store"})
    .then(response=>response.ok?response.json():[]).catch(()=>[]).finally(()=>{memberships=undefined;});
  const rows=await memberships;
  return Array.isArray(rows)&&rows.some(row=>row.id===workspace);
}

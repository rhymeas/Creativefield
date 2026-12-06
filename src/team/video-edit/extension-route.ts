/* Which local workflow continues a clip in the Edit video screen (user 2026-12-05, option 1 of the extension plan):
   the workflow that declares `continuesVideo` (H3, 24 fps, with sound) when a worker is ready for it, else the older
   16 fps route. The requirements are asked for that worker, so the screen shows the engine that will really run. */
export function videoExtensionRoute<T>(catalogue: readonly {id: string; continuesVideo?: string}[], routeFor: (id: string) => T | undefined): T | undefined {
  const continuation = catalogue.find(manifest => !!manifest.continuesVideo);
  return (continuation ? routeFor(continuation.id) : undefined) ?? routeFor("video-edit");
}

export const videoEditRequirementsPath = (path: string, workerId?: string) => workerId ? `${path}?workerId=${encodeURIComponent(workerId)}` : path;

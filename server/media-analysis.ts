/* The analysis service (, user 2026-12-04: "not only the eyes but everything we want to address"): one warm
   process on a local worker (the part grid sidecar, scripts/part-grid/analyzers.py) reads a picture or every frame of a
   clip with tiny ONNX analyzers on the CPU, so analysis runs while the GPU renders and costs no torch start.

   Ask it with `analyzeMedia(origins, file, ["face"], {...})`; it answers one result per frame in full-size pixels, or
   undefined when no worker here has the service or that analyzer (the caller keeps its own path).

   Stall rule (CONVE-2997): sign of life = the sidecar's port (askSidecar restarts a gone sidecar once and waits for its
   /health); limit = `limitMs` per request (default 120 s); when exceeded the request is dropped and the caller goes on
   without the analysis. Nothing is deleted or restarted beyond the sidecar askSidecar already looks after. */
import {readFile} from "node:fs/promises";
import {askSidecar} from "./picture-parts";

export type FaceResult = {score: number; box: [number, number, number, number]; points: Array<[number, number]> | Array<Array<[number, number]>>};
export type AnalyzerResults = {face: FaceResult[]};
export type Analysis<N extends keyof AnalyzerResults> = {width: number; height: number; fps: number; frames: number; results: {[K in N]: Array<AnalyzerResults[K]>}};
export type AnalysisParams = {/** Decode width (smaller is faster; results stay in full-size pixels). */ width?: number; /** A named point group ("eyes") instead of every point. */ points?: string; /** Video: median over +-n frames. */ smooth?: number};

/** Which local worker answered last; asked first next time. */
let preferred: string | undefined;

export async function analyzeMedia<N extends keyof AnalyzerResults>(origins: string[], file: string | Buffer, analyzers: N[], params: AnalysisParams = {},
  o: {limitMs?: number; fetcher?: typeof fetch} = {}): Promise<Analysis<N> | undefined> {
  const query = new URLSearchParams({analyzers: analyzers.join(",")});
  for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value));
  const body = typeof file === "string" ? await readFile(file) : file;   // a path, or a picture already in memory
  const until = Date.now() + (o.limitMs ?? 120_000);
  const ordered = preferred && origins.includes(preferred) ? [preferred, ...origins.filter(origin => origin !== preferred)] : origins;
  for (const origin of ordered) {
    const left = until - Date.now();
    if (left <= 0) break;
    const answer = await askSidecar({origin, api_prefix: ""}, `/analyze?${query}`,
      () => ({method: "POST", body, headers: {"Content-Type": "application/octet-stream"}, signal: AbortSignal.timeout(left), redirect: "error"}),
      {fetcher: o.fetcher}).catch(() => undefined);
    if (!answer) continue;                    // no sidecar on this worker
    if (answer.status === 404) continue;      // a sidecar without this analyzer (its ONNX files are missing)
    if (!answer.ok) {
      console.warn(`[analysis] ${analyzers.join(",")} failed on ${origin}: ${answer.status} ${(await answer.text().catch(() => "")).slice(0, 200)}`);
      return undefined;
    }
    preferred = origin;
    return await answer.json() as Analysis<N>;
  }
  return undefined;
}

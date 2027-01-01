/* The example films this app version offers (engine/film-demos.json), and for a developer one local zip:
   COMFYFIELD_FILM_DEMO_LOCAL_ZIP=<path> offers a "Local test" example, so the real path can be tried before anything
   is published. Only in the app on one's own computer, never on a hosted site, and nothing sets it by itself. */
import {createHash} from "node:crypto";
import {closeSync, openSync, readFileSync, readSync, statSync} from "node:fs";
import path from "node:path";
import {z} from "zod";
import {appRoot} from "./engine/own-packs";
import {allowedSource} from "./model-install";

export const FILM_DEMO = "film-demo:";
export const demoSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/), title: z.string().min(1).max(120),
  seconds: z.number().positive(), shots: z.number().int().positive(), film: z.string(), poster: z.string(),
  /** The zip's file name: a plain name, never a path. */
  file: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,120}\.zip$/),
  url: z.string().refine(allowedSource, "not an allowed download address"),
  bytes: z.number().int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/), unpackedBytes: z.number().int().positive(),
  license: z.object({name: z.string().min(1), url: z.string().url()}).strict(),
}).strict();
/** `local`: the developer's own zip on this computer, copied instead of downloaded. */
export type FilmDemo = Omit<z.infer<typeof demoSchema>, "license"> & {license?: {name: string; url: string}; local?: string};

/** The downloaded zip's name. The sum in it: an older version of the same file is never taken for this one. */
export const zipName = (demo: Pick<FilmDemo, "sha256" | "file">) => `${demo.sha256.slice(0, 12)}-${demo.file}`;

let summed: {key: string; sha256: string} | undefined;
function localTestDemo(env: NodeJS.ProcessEnv): FilmDemo[] {
  const file = env.COMFYFIELD_FILM_DEMO_LOCAL_ZIP?.trim();
  if (!file || env.LOCAL_SINGLE_USER !== "1" || env.GUEST_PER_BROWSER === "1") return [];
  try {
    const {size, mtimeMs} = statSync(file), key = `${file}:${size}:${mtimeMs}`;
    if (summed?.key !== key) {
      const hash = createHash("sha256"), block = Buffer.alloc(1 << 20), handle = openSync(file, "r");
      try { for (let read; (read = readSync(handle, block)) > 0;) hash.update(block.subarray(0, read)); } finally { closeSync(handle); }
      summed = {key, sha256: hash.digest("hex")};
    }
    return [{id: "local-test", title: "Local test", seconds: 1, shots: 1, film: "", poster: "", file: path.basename(file), url: "",
      bytes: size, sha256: summed.sha256, unpackedBytes: size, local: file}];
  } catch (error) {
    console.warn(`== the local test example was not read: ${(error as Error).message}`);
    return [];
  }
}

/** The demos on offer; a broken entry or file offers nothing. */
export function loadFilmDemos(file = path.join(appRoot(), "engine", "film-demos.json"), env = process.env): FilmDemo[] {
  let listed: FilmDemo[] = [];
  try { listed = (JSON.parse(readFileSync(file, "utf8")) as unknown[]).flatMap(entry => demoSchema.safeParse(entry).data ?? []); }
  catch { /* nothing is offered */ }
  return [...listed, ...localTestDemo(env)];
}

/** A zip packed with --local-test carries this as its first entry (scripts/film-demo-pack.py). */
const LOCAL_TEST_MARKER = "files/LOCAL-TEST-not-for-publishing.txt";
export function isLocalTestZip(zip: string) {
  const head = Buffer.alloc(30 + LOCAL_TEST_MARKER.length), handle = openSync(zip, "r");
  try { readSync(handle, head, 0, head.length, 0); } finally { closeSync(handle); }
  return head.readUInt32LE(0) === 0x04034b50 && head.readUInt16LE(26) === LOCAL_TEST_MARKER.length && head.toString("utf8", 30) === LOCAL_TEST_MARKER;
}

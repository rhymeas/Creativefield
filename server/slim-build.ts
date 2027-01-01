/* The smaller copies CreativeField Slim makes of some model files (scripts/ideogram-slim/slim-files.json), made while a
   tool is being set up instead of during the person's first picture. ComfyUI's own Python runs the pack's
   slim_build.py as a separate process. A copy that cannot be made now is no error: the install still ends done, the node
   tries once more on first use and otherwise runs with the original file.

   state, per file       when                                                  shows
   not needed            copy there already, or not enough room                nothing
   building              first try                                             the job's "Getting it ready"
   retrying              the first try failed or crashed, or its half-built    the same
                         file did not grow for 10 minutes (stopped)
   done                  either try made the copy                              nothing
   gave up               the second try failed the same way                    SLIM_GAVE_UP: server log, job notice,
                                                                               the setup's later download steps
   A press on Stop ends it at once: no second try, nothing said. Each try has its own 10 minute stall limit. */
import {spawn} from "node:child_process";
import {existsSync, readFileSync, statSync} from "node:fs";
import {rm, stat, statfs} from "node:fs/promises";
import path from "node:path";
import {fileState} from "./model-files";

export type SlimFile = {suffix: string; plan: string; node: string;
  /** The ready-made copy: Install downloads it instead of the int8 file. */ finished?: {url: string; bytes: number; sha256: string};
  /** The int8 file Install downloads only to make the copy; slim_build.py deletes it afterwards. */ dropOriginal?: boolean;
  /** About how large the copy made here is; said before the download. */ copyBytes?: number};
/** Beside an int8 file that Install brought only for its copy (slim_build.py MARKER). */
export const SOURCE_MARKER = ".creativefield";
const PACK = "creativefield_ideogram_slim";
const SILENT_MS = 600_000, SPARE_BYTES = 5e9, TRIES = 2;
export const SLIM_GAVE_UP = "The faster copy of the model could not be prepared, so the first picture will take longer.";

export function slimFiles(file = path.resolve("scripts", "ideogram-slim", "slim-files.json")): Record<string, SlimFile> {
  try { return (JSON.parse(readFileSync(file, "utf8")) as {files: Record<string, SlimFile>}).files; } catch { return {}; }
}

/** The smaller copy's own name. */
export const slimName = (name: string, entry: SlimFile) => path.basename(name, path.extname(name)) + entry.suffix;
/** Prebuilt copies have an exact download size. Locally built ones have an estimate
 *  that lets fileState reject stubs and check the length declared by their header. */
export const slimBytes = (entry: SlimFile) => entry.finished?.bytes ?? entry.copyBytes;
/** What a tool with these nodes uses in place of this int8 file, if anything. */
export function slimFor(name: string, nodes: readonly string[], files = slimFiles()): SlimFile | undefined {
  const entry = files[name];
  return entry && nodes.includes(entry.node) ? entry : undefined;
}

export type SlimJob = {source: string; copy: string; plan: string};
/** The copies still to make for these files, for a tool that uses their Slim node. */
export function slimJobs(sources: string[], nodes: readonly string[], files = slimFiles()): SlimJob[] {
  return sources.flatMap(source => {
    const entry = files[path.basename(source)];
    if (!entry || !nodes.includes(entry.node) || !existsSync(source)) return [];
    const copy = path.join(path.dirname(source), path.basename(source, path.extname(source)) + entry.suffix);
    const present = entry.copyBytes ? fileState(copy, entry.copyBytes) === "usable" : existsSync(copy);
    return present && statSync(copy).mtimeMs >= statSync(source).mtimeMs ? [] : [{source, copy, plan: entry.plan}];
  });
}

async function build(job: SlimJob, script: string, python: string, signal: AbortSignal, silentMs: number) {
  const part = `${job.copy}.app${process.pid}.part`;
  const child = spawn(python, [script, job.source, job.copy, job.plan, part], {windowsHide: true, stdio: "ignore", env: {...process.env, PYTHONNOUSERSITE: "1"}});
  const ended = new Promise<number | null>(resolve => { child.once("error", () => resolve(null)); child.once("exit", code => resolve(code)); });
  const stop = () => { child.kill(); };
  signal.addEventListener("abort", stop, {once: true});
  if (signal.aborted) stop();
  let size = -1, moved = Date.now();
  const watch = setInterval(() => void stat(part).then(info => info.size, () => -1).then(now => {
    if (now !== size) { size = now; moved = Date.now(); } else if (Date.now() - moved > silentMs) stop();
  }), Math.min(2000, silentMs / 4));
  try { return await ended === 0 && existsSync(job.copy); }
  finally { clearInterval(watch); signal.removeEventListener("abort", stop); await rm(part, {force: true, maxRetries: 5, retryDelay: 200}).catch(() => undefined); }
}

/** Makes the copies, one after another; returns how many are there now. Never throws. `gaveUp`: a copy failed twice. */
export async function buildSlimCopies(jobs: SlimJob[], options: {customNodes: string; python?: string; signal: AbortSignal; silentMs?: number; gaveUp?: () => void}): Promise<number> {
  const script = path.join(options.customNodes, PACK, "slim_build.py");
  if (!options.python || !existsSync(script)) return 0;
  let made = 0;
  for (const job of jobs) {
    if (options.signal.aborted) break;
    let built = false;
    for (let attempt = 0; attempt < TRIES && !built && !options.signal.aborted; attempt++) {
      try {
        const disk = await statfs(path.dirname(job.copy));
        if (disk.bavail * disk.bsize < statSync(job.source).size * 0.65 + SPARE_BYTES) break;
        built = await build(job, script, options.python, options.signal, options.silentMs ?? SILENT_MS);
      } catch { /* a failed try like any other */ }
      if (!built && attempt === TRIES - 1 && !options.signal.aborted) {
        console.warn(`== Slim: ${SLIM_GAVE_UP} (${path.basename(job.copy)}, ${TRIES} tries)`);
        options.gaveUp?.();
      }
    }
    if (built) made++;
  }
  return made;
}

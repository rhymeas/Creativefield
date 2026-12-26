/* The smaller copies CreativeField Slim makes of some model files (scripts/ideogram-slim/slim-files.json), made while a
   tool is being set up instead of during the person's first picture. ComfyUI's own Python runs the pack's
   slim_build.py as a separate process. A copy that cannot be made now is no error: the node tries once more on first use
   and otherwise runs with the original file.

     files downloaded --> per file with a smaller copy: copy there already --> next
                          not enough room --> next          build --> done | failed | silent for 10 minutes (stopped) --> next */
import {spawn} from "node:child_process";
import {existsSync, readFileSync, statSync} from "node:fs";
import {rm, stat, statfs} from "node:fs/promises";
import path from "node:path";

export type SlimFile = {suffix: string; plan: string; node: string;
  /** The ready-made copy: Install downloads it instead of the int8 file. */ finished?: {url: string; bytes: number; sha256: string};
  /** The int8 file Install downloads only to make the copy; slim_build.py deletes it afterwards. */ dropOriginal?: boolean;
  /** About how large the copy made here is; said before the download. */ copyBytes?: number};
/** Beside an int8 file that Install brought only for its copy (slim_build.py MARKER). */
export const SOURCE_MARKER = ".creativefield";
const PACK = "creativefield_ideogram_slim";
const SILENT_MS = 600_000, SPARE_BYTES = 5e9;

export function slimFiles(file = path.resolve("scripts", "ideogram-slim", "slim-files.json")): Record<string, SlimFile> {
  try { return (JSON.parse(readFileSync(file, "utf8")) as {files: Record<string, SlimFile>}).files; } catch { return {}; }
}

/** The smaller copy's own name. */
export const slimName = (name: string, entry: SlimFile) => path.basename(name, path.extname(name)) + entry.suffix;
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
    return existsSync(copy) && statSync(copy).mtimeMs >= statSync(source).mtimeMs ? [] : [{source, copy, plan: entry.plan}];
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

/** Makes the copies, one after another; returns how many are there now. Never throws. */
export async function buildSlimCopies(jobs: SlimJob[], options: {customNodes: string; python?: string; signal: AbortSignal; silentMs?: number}): Promise<number> {
  const script = path.join(options.customNodes, PACK, "slim_build.py");
  if (!options.python || !existsSync(script)) return 0;
  let made = 0;
  for (const job of jobs) {
    if (options.signal.aborted) break;
    try {
      const disk = await statfs(path.dirname(job.copy));
      if (disk.bavail * disk.bsize < statSync(job.source).size * 0.65 + SPARE_BYTES) continue;
      if (await build(job, script, options.python, options.signal, options.silentMs ?? SILENT_MS)) made++;
    } catch { /* the node makes it on first use */ }
  }
  return made;
}

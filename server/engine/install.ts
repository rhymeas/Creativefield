// The engine installer (,): sets up CreativeField's own ComfyUI from engine/engine-manifest.json
// on a computer that has none, with no git, Python or command line for the person.
//
// States (Current state: desktop-install):
//   idle | failed | ready --install--> installing(uv -> python -> source -> packages -> check)
//   installing(check) --ComfyUI answers and no node pack failed to load--> ready
//   (source places the pinned packs, then CreativeField's own packs from the app: own-packs.ts, then the Film Studio:
//   film-studio-pack.ts; without it the engine still installs, and the next app start or Film Studio's Install adds it)
//   installing(any)   --error, no sign of life for 10 min, or stop--> failed (no limit on the whole: a slow drive may take hours)
// Folders (<engine> = server/paths.ts engineRoot):
//   tools/uv, python/ (uv's own Pythons), cache/, data/{input,output,user} (kept across engine versions)
//   runtimes/<engine id>.partial while installing, renamed to runtimes/<engine id> once the check passes
//   engine.json {active, previous}: going back is switching the two (rollback.ts); only runtimes older than
//   the previous one are deleted, so at most two runtimes stay on disk (pointer.ts)
// ComfyUI/models inside a runtime is a link to the shared models folder, so every model, whatever folder a node
// pack invents, lands outside the engine and survives an engine update.
import {spawn, type ChildProcess} from "node:child_process";
import {createHash} from "node:crypto";
import {createWriteStream, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync, statfsSync} from "node:fs";
import net from "node:net";
import path from "node:path";

import {UTF8_PYTHON} from "../comfy-install";
import {watchWritten} from "./process-bytes";
import {lifeOf, untilAnswers} from "./alive";
import type {Gpu} from "./hardware";
import type {EngineManifest, TorchTarget} from "./manifest";
import {ensureFilmStudio} from "./film-studio-pack";
import {isLink, placeOwnPacks} from "./own-packs";
import {modelRoot as sharedModels} from "../paths";
import {onlyOurs} from "../../scripts/plain-path.mjs";
import {checkedLaunch, extraModelArgs, writeExtraModels} from "./extra-models";
import {afterInstall, staleRuntimes, type Pointer} from "./pointer";
import {removeTree} from "../../scripts/remove-folder.mjs";

export type EngineStep = "uv" | "python" | "source" | "packages" | "check";
export const STEPS: EngineStep[] = ["uv", "python", "source", "packages", "check"];
export type EngineState =
  | {state: "idle"}
  | {
      state: "installing";
      step: EngineStep;
      detail: string;
      engine: string;
      phaseIndex?: number;
      totalPhases?: number;
      label?: string;
      sublabel?: string;
      bytesDone?: number;
      bytesTotal?: number;
      etaSeconds?: number;
      /** Bytes the step has written so far, measured on the drive. */
      bytesWritten?: number;
      bytesPerSecond?: number;
      startedAt?: number;
    }
  | {state: "ready"; engine: string; runtime: string}
  | {state: "failed"; step: EngineStep; reason: string; details?: string};

/** No output, no downloaded byte for this long: the step is stuck (the project's stall rule). */
export const STALL_MS = 10 * 60_000;
const STEP_TEXT: Record<EngineStep, string> = {
  uv: "Getting the installer", python: "Setting up Python", source: "Getting ComfyUI and its add-ons",
  packages: "Installing PyTorch and the rest (the big part)", check: "Starting it once to check",
};
const STEP_LABEL: Record<EngineStep, string> = {
  uv: "Setting up the AI engine",
  python: "Setting up the AI engine",
  source: "Getting ComfyUI and add-ons",
  packages: "Preparing your graphics card",
  check: "Checking everything starts cleanly",
};
export const stepText = (step: EngineStep) => STEP_TEXT[step];

/** The download sizes uv announces for large packages ("Downloading torch (2.4GiB)") and which of them have arrived
 *  ("Downloaded torch"): the only real byte counts the package step has. */
export function packageBytes() {
  const sizes = new Map<string, number>(), arrived = new Set<string>();
  const unit: Record<string, number> = {KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3};
  return (line: string) => {
    const coming = /^\s*Downloading (\S+) \(([\d.]+)(KiB|MiB|GiB)\)/.exec(line), there = /^\s*Downloaded (\S+)/.exec(line);
    if (coming) sizes.set(coming[1], Number(coming[2]) * unit[coming[3]]);
    if (there && sizes.has(there[1])) arrived.add(there[1]);
    const total = [...sizes.values()].reduce((sum, bytes) => sum + bytes, 0);
    return total ? {bytesTotal: total, bytesDone: [...arrived].reduce((sum, name) => sum + sizes.get(name)!, 0)} : {};
  };
}

const ETA_MAX_SECONDS = 86_400;

/** Estimates remaining seconds from cumulative bytes and elapsed time; undefined when too early, invalid, or complete. */
export function computeEtaSeconds(bytesDone: number, bytesTotal: number, elapsedMs: number): number | undefined {
  if (!Number.isFinite(bytesDone) || !Number.isFinite(bytesTotal) || !Number.isFinite(elapsedMs)) return undefined;
  if (bytesTotal <= 0 || bytesDone <= 0 || elapsedMs < 500 || bytesDone >= bytesTotal) return undefined;
  const rate = bytesDone / (elapsedMs / 1000);
  if (!Number.isFinite(rate) || rate <= 0) return undefined;
  const remaining = (bytesTotal - bytesDone) / rate;
  if (!Number.isFinite(remaining)) return undefined;
  return Math.min(ETA_MAX_SECONDS, Math.max(1, Math.round(remaining)));
}

const INSTALL_ERROR_RULES: Array<[RegExp, string]> = [
  [/\bENOSPC\b|disk full|no space left/i, "Not enough free disk space to finish setup. Free up some space and try again."],
  [/\b(?:EPERM|EBUSY|EACCES)\b|permission denied|being used by another process/i, "Another program is holding one of the setup files. Close any conflicting apps and try again."],
  [/download failed \((?:401|403)\)|\bHTTP\s*(?:401|403)\b|\bunauthorized\b|\bforbidden\b/i, "Access to a required download was denied. Check your connection or try again later."],
  [/download failed \(404\)|\bHTTP\s*404\b/i, "A required setup file could not be found. Check for an app update and try again."],
  [/\b(?:ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND)\b|\bnetwork\s+(?:error|timeout|unreachable)\b|fetch failed|download interrupted|stopped moving/i, "The connection dropped while downloading setup files. Check your internet and try again."],
  [/driver[^\n]{0,40}(?:<|below|older|minimum|required)[^\n]{0,20}580|driver[^\n]{0,30}\b5[0-7]\d\.\d+/i, "Your graphics driver needs an update before local rendering can start. Update it and try again."],
];

/** Maps raw installer/network/OS errors to a calm, plain-language one-sentence message. */
export function friendlyInstallError(raw: string): string {
  return matchFriendlyInstallError(raw) ?? "Something interrupted setup. Try again, and if it keeps happening, open Details.";
}

function matchFriendlyInstallError(raw: string): string | undefined {
  for (const [pattern, message] of INSTALL_ERROR_RULES) {
    if (pattern.test(raw)) return message;
  }
  return undefined;
}

/** Which engine build fits this computer; null means no local engine (no supported graphics card): use the cloud. */
export function torchTarget(platform: NodeJS.Platform, arch: string, gpus: Gpu[]): TorchTarget | null {
  if (platform === "darwin" && arch === "arm64") return "darwin-arm64";
  if (!gpus.some(gpu => gpu.vendor === "nvidia")) return null;
  return platform === "win32" ? "win32-nvidia" : platform === "linux" ? "linux-nvidia" : null;
}

export function enginePaths(root: string, engine: string) {
  const runtime = path.join(root, "runtimes", engine), partial = `${runtime}.partial`;
  const python = (base: string) => process.platform === "win32" ? path.join(base, "venv", "Scripts", "python.exe") : path.join(base, "venv", "bin", "python");
  return {
    root, runtime, partial, python, data: path.join(root, "data"), cache: path.join(root, "cache"), pythons: path.join(root, "python"),
    uv: path.join(root, "tools", process.platform === "win32" ? "uv.exe" : "uv"), state: path.join(root, "engine.json"),
  };
}

/** uv's surroundings: its Pythons and cache stay inside the engine folder. */
export const uvEnv = (paths: ReturnType<typeof enginePaths>): NodeJS.ProcessEnv =>
  ({...process.env, UV_PYTHON_INSTALL_DIR: paths.pythons, UV_CACHE_DIR: paths.cache, UV_PYTHON_PREFERENCE: "only-managed", UV_NO_PROGRESS: "1"});

/** How to install Python packages into a runtime: with uv (the engine's venv has no pip), under its constraints. */
export function runtimePython(root: string, engine: string) {
  const paths = enginePaths(root, engine);
  return {python: paths.python(paths.runtime), uv: paths.uv, env: uvEnv(paths), constraints: path.join(paths.runtime, "constraints.txt")};
}

/** The engine runtime a ComfyUI folder belongs to (<root>/runtimes/<engine>/ComfyUI), if it is one. */
export function runtimeOf(root: string, comfyFolder: string): string | undefined {
  const relative = path.relative(path.join(root, "runtimes"), path.resolve(comfyFolder)).split(path.sep);
  return relative.length === 2 && relative[1] === "ComfyUI" && relative[0] && !relative[0].startsWith("..") && !relative[0].endsWith(".partial") ? relative[0] : undefined;
}

export const readPointer = (file: string): Pointer => { try { return JSON.parse(readFileSync(file, "utf8")) as Pointer; } catch { return {}; } };

/** The arguments a runtime starts with: data folders outside the version folder, and the shared models folder where the
 *  drive cannot hold a link to it (`linkModels`). */
export function engineArgs(root: string, comfy: string, models = sharedModels()) {
  const data = path.join(root, "data");
  return ["--input-directory", path.join(data, "input"), "--output-directory", path.join(data, "output"), "--user-directory", path.join(data, "user"),
    ...(isLink(path.join(comfy, "models")) ? [] : ["--models-directory", models]), ...extraModelArgs(root)];
}

/** Links ComfyUI/models to the shared models folder. A drive formatted as exFAT (many external drives, seen 2026-12-22)
 *  cannot hold a link: then nothing is there and engineArgs names the folder at every start. */
export function linkModels(models: string, link: string, log: (line: string) => void, make: typeof symlinkSync = symlinkSync) {
  try { make(models, link, "junction"); }
  catch (error) { log(`models folder not linked on this drive (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}); ComfyUI is told where it is instead`); }
}

const UV_ASSET: Record<TorchTarget, string> = {
  "win32-nvidia": "uv-x86_64-pc-windows-msvc.zip", "linux-nvidia": "uv-x86_64-unknown-linux-gnu.tar.gz", "darwin-arm64": "uv-aarch64-apple-darwin.tar.gz",
};

/** Windows' own tar (it also opens zip files); another tar earlier on the PATH may not. Called with -m: it cannot set a
    file's old date on an exFAT drive and would end with an error although everything was unpacked. */
const TAR = process.platform === "win32" && process.env.SystemRoot
  ? path.join(process.env.SystemRoot, "System32", "tar.exe")
  : "tar";

/** Windows' tar cannot open a path with, say, Japanese characters, but works inside such a folder: it is run beside
    the archive and given relative names. */
const besideArchive = (archive: string, into: string) => ({cwd: path.dirname(archive), file: path.basename(archive), into: path.relative(path.dirname(archive), into) || "."});

class StepError extends Error { constructor(message: string, readonly details?: string) { super(message); } }

/** Windows' "file in use" and "access denied" for a moment, in uv's own words. */
/** Whether files on this drive can be linked: uv then keeps one copy of a package, otherwise two. */
export function canLink(folder: string, link: (from: string, to: string) => void = linkSync) {
  const from = path.join(folder, ".link-probe"), to = `${from}-2`;
  try { writeFileSync(from, ""); link(from, to); return true; }
  catch { return false; }
  finally { rmSync(from, {force: true}); rmSync(to, {force: true}); }
}
export const heldByAnotherProgram = (output = "") => /\(os error (5|32|33)\)/.test(output);

/** Whether the drive's free space moved since the last look: a silent program that still writes is at work. uv says
 *  nothing while it unpacks PyTorch, 9.5 minutes on a slow external drive (2026-12-22). */
export function diskMoves(folder: string, free: (folder: string) => number = place => { const disk = statfsSync(place); return disk.bfree * disk.bsize; }) {
  let last: number | undefined;
  return () => {
    let now: number;
    try { now = free(folder); } catch { return false; }
    const moved = last !== undefined && Math.abs(now - last) > 1e6;
    last = now;
    return moved;
  };
}

/** Runs a program, ends it when it prints nothing for STALL_MS and `folder`'s drive stands still too, and keeps its last
 *  lines for the reason. Only silence ends it, never the time in total: a slow drive may take hours. Once the program's
 *  own written bytes are counted, the drive's free space no longer counts for it (other programs move that too). */
export function watched(command: string, args: string[], options: {cwd?: string; env?: NodeJS.ProcessEnv; signal: AbortSignal; log: (line: string) => void; onLine?: (line: string) => void; folder?: string; stallMs?: number; /** Told the bytes the program has written; more of them is a sign of life. */ onWritten?: (bytes: number) => void; writes?: typeof watchWritten}) {
  if (options.signal.aborted) return Promise.reject(new StepError("Stopped."));
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {cwd: options.cwd, env: options.env ?? process.env, windowsHide: true});
    const tail: string[] = [];
    let timer: NodeJS.Timeout;
    const moved = options.folder ? diskMoves(options.folder) : undefined, look = moved && setInterval(() => { if (moved() && !wrote) alive(); }, 30_000);
    /* The program we end exits with a code too; the reason it was ended is the one to report. */
    let stopped = false;
    const onAbort = () => stop(new StepError("Stopped."));
    const cleanupAbort = () => options.signal.removeEventListener("abort", onAbort);
    const stop = (error: Error) => {
      if (stopped) return;
      stopped = true;
      cleanupAbort();
      clearTimeout(timer);
      clearInterval(look);
      unwatch?.();
      void killTree(child).then(() => reject(error));
    };
    let wrote = 0;
    const unwatch = options.onWritten && child.pid ? (options.writes ?? watchWritten)(child.pid, bytes => { if (bytes > wrote + 1e6) { wrote = bytes; alive(); } options.onWritten!(bytes); }) : undefined;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop(new StepError("No progress for 10 minutes, so it was stopped.", tail.join("\n"))), options.stallMs ?? STALL_MS); };
    const read = (chunk: Buffer | string) => { alive(); for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) { options.log(line); options.onLine?.(line); tail.push(line); if (tail.length > 30) tail.shift(); } };
    (child.stdout as NodeJS.ReadableStream | null)?.on("data", read); (child.stderr as NodeJS.ReadableStream | null)?.on("data", read);
    options.signal.addEventListener("abort", onAbort, {once: true});
    child.on("error", error => {
      cleanupAbort();
      stop(new StepError(matchFriendlyInstallError(error.message) ?? `${path.basename(command)} could not start: ${error.message}`, error.message));
    });
    child.on("exit", code => {
      cleanupAbort();
      clearTimeout(timer);
      clearInterval(look);
      unwatch?.();
      if (stopped) return;
      if (code === 0) return resolve();
      const details = tail.join("\n");
      const fallback = command === TAR ? "The downloaded files could not be unpacked." : `${path.basename(command)} ended with code ${code}.`;
      reject(new StepError(matchFriendlyInstallError(details) ?? fallback, details));
    });
    moved?.();
    alive();
  });
}

/** Ends a program and its children; resolves once it has exited (at most 15 s), so its files can be deleted. */
function killTree(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  const exited = new Promise<void>(resolve => { child.once("exit", () => resolve()); setTimeout(resolve, 15_000).unref(); });
  if (process.platform === "win32") spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {windowsHide: true});
  else child.kill("SIGKILL");
  return exited;
}

/** Renames a folder that was just written: Windows (virus scanner, search indexer) can hold it for a few seconds. */
async function renameWhenFree(from: string, to: string) {
  for (let attempt = 0; ; attempt++) {
    try { renameSync(from, to); return; }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 30 || !["EPERM", "EBUSY", "EACCES"].includes(code ?? "")) throw new StepError("The finished engine could not be moved into place; another program is holding its files.", (error as Error).message);
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
}

/** Deletes a folder, retrying while Windows still holds a file in it; never throws (a leftover is retried next install). */
export async function removeQuietly(folder: string, log: (line: string) => void) {
  try { await removeTree(folder, {maxRetries: 10, retryDelay: 1000}); }
  catch (error) { log(`could not remove ${folder} yet: ${(error as Error).message}`); }
}

/** Downloads with a stall rule and an optional SHA-256 check into a .part file before moving into place. */
async function download(url: string, file: string, signal: AbortSignal, sha256?: string, onBytes?: (done: number, total: number) => void) {
  mkdirSync(path.dirname(file), {recursive: true});
  const part = `${file}.part`;
  const stall = new AbortController();
  let timer = setTimeout(() => stall.abort(), STALL_MS);
  let response: Response;
  try {
    response = await fetch(url, {signal: AbortSignal.any([signal, stall.signal]), redirect: "follow"});
  } catch (error) {
    clearTimeout(timer);
    if (signal.aborted && !stall.signal.aborted) throw new StepError("Stopped.");
    const raw = (error as Error).message;
    throw new StepError(stall.signal.aborted ? "The download stopped moving for 10 minutes. Check your connection and try again." : friendlyInstallError(raw), raw);
  }
  if (!response.ok || !response.body) {
    clearTimeout(timer);
    const raw = `Download failed (${response.status}) for ${new URL(url).hostname}.`;
    throw new StepError(friendlyInstallError(raw), raw);
  }
  const total = Number(response.headers.get("content-length")) || 0, hash = createHash("sha256"), out = createWriteStream(part);
  let streamError: Error | undefined;
  out.on("error", err => { streamError = err; });
  let done = 0;
  let ok = false;
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      if (streamError) throw streamError;
      clearTimeout(timer); timer = setTimeout(() => stall.abort(), STALL_MS);
      hash.update(chunk); done += chunk.length; onBytes?.(done, total);
      if (!out.write(chunk)) {
        await new Promise<void>((resolve, reject) => {
          if (streamError) return reject(streamError);
          const onDrain = () => { out.off("error", onErr); resolve(); };
          const onErr = (err: Error) => { out.off("drain", onDrain); reject(err); };
          out.once("drain", onDrain);
          out.once("error", onErr);
        });
      }
    }
    if (streamError) throw streamError;
    ok = true;
  } catch (error) {
    if (signal.aborted && !stall.signal.aborted) throw new StepError("Stopped.");
    const raw = (error as Error).message;
    throw new StepError(stall.signal.aborted ? "The download stopped moving for 10 minutes. Check your connection and try again." : friendlyInstallError(raw), raw);
  } finally {
    clearTimeout(timer);
    await new Promise<void>(resolve => {
      if (out.destroyed || out.writableEnded) return resolve();
      out.once("error", () => resolve());
      out.end(resolve);
    });
    if (!ok) rmSync(part, {force: true});
  }
  if (sha256 && hash.digest("hex") !== sha256) {
    rmSync(part, {force: true});
    throw new StepError("The download did not match its checksum, so it was not used.");
  }
  rmSync(file, {force: true});
  renameSync(part, file);
}

export const GITHUB_REPO = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/;

const fileHash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** Whether archives kept in `downloads` may be used again: nobody else can write there. Asked once, when first needed;
 *  never true on a drive without rights. */
export function keepsArchives(root: string, downloads: string) {
  let ours: boolean | undefined;
  return () => ours ??= process.platform === "win32" && onlyOurs([root, downloads]);
}

async function downloadRepoArchive(
  repo: string,
  commit: string,
  downloads: string,
  signal: AbortSignal,
  onBytes?: (done: number, total: number) => void,
  keeps: () => boolean = () => false,
): Promise<string> {
  if (!GITHUB_REPO.test(repo) || !/^[0-9a-f]{40}$/.test(commit)) throw new StepError("Only a GitHub repository at a full commit can be fetched.");
  const archive = path.join(downloads, `${path.basename(repo)}-${commit}.tar.gz`);
  /* GitHub's archives have no pinned checksum. What arrived over HTTPS is written down beside it and counts while the
     folder is only ours (`keeps`); anywhere else it is fetched again. */
  const record = `${archive}.sha256`;
  if (existsSync(archive) && existsSync(record) && readFileSync(record, "utf8") === fileHash(archive) && keeps()) return archive;
  rmSync(record, {force: true});
  await download(`${repo.replace("https://github.com/", "https://codeload.github.com/")}/tar.gz/${commit}`, archive, signal, undefined, onBytes);
  writeFileSync(record, fileHash(archive));
  return archive;
}

export async function unpackRepoArchive(archive: string, into: string, signal: AbortSignal, log: (line: string) => void = () => undefined): Promise<void> {
  mkdirSync(into, {recursive: true});
  const at = besideArchive(archive, into);
  await watched(TAR, ["-xmzf", at.file, "-C", at.into, "--strip-components=1"], {cwd: at.cwd, signal, log});
}

/** uv from a download that matches the pinned checksum, also when a uv is there already: a program or an archive
 *  that is merely lying in the folder is never run. */
export async function ensureUv({paths, manifest, target, downloads, signal, log, onBytes}: {paths: Pick<ReturnType<typeof enginePaths>, "uv">; manifest: Pick<EngineManifest, "uv" | "uvSha256">;
  target: TorchTarget; downloads: string; signal: AbortSignal; log: (line: string) => void; onBytes?: (done: number, total: number) => void}) {
  const archive = path.join(downloads, UV_ASSET[target]), sha256 = manifest.uvSha256[target];
  if (!existsSync(archive) || fileHash(archive) !== sha256)
    await download(`https://github.com/astral-sh/uv/releases/download/${manifest.uv}/${UV_ASSET[target]}`, archive, signal, sha256, onBytes);
  const unpack = path.join(downloads, "uv");
  await removeTree(unpack); mkdirSync(unpack, {recursive: true});
  const beside = besideArchive(archive, unpack);
  await watched(TAR, ["-xmf", beside.file, "-C", beside.into], {cwd: beside.cwd, signal, log});
  const binary = readdirSync(unpack, {recursive: true}).map(String).find(name => path.basename(name) === path.basename(paths.uv));
  if (!binary) throw new StepError("The installer download did not contain uv.");
  const fresh = path.join(unpack, binary);
  /* The same program stays (it may be running); any other is replaced. */
  if (!existsSync(paths.uv) || !readFileSync(paths.uv).equals(readFileSync(fresh))) {
    mkdirSync(path.dirname(paths.uv), {recursive: true});
    rmSync(paths.uv, {force: true});
    renameSync(fresh, paths.uv);
  }
  await removeTree(unpack);
}

async function runWithConcurrency<T>(items: T[], limit: number, signal: AbortSignal, worker: (item: T, index: number, localSignal: AbortSignal) => Promise<void>): Promise<void> {
  let cursor = 0;
  let failed = false;
  let firstError: unknown;
  const local = new AbortController();
  const combined = AbortSignal.any([signal, local.signal]);
  const count = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({length: count}, async () => {
    while (!failed && !combined.aborted) {
      const index = cursor++;
      if (index >= items.length) return;
      try {
        await worker(items[index], index, combined);
      } catch (error) {
        if (!failed) {
          failed = true;
          firstError = error;
          local.abort();
        }
        return;
      }
    }
  }));
  if (failed) throw firstError;
  if (signal.aborted) throw new StepError("Stopped.");
}

/** A GitHub repository at one commit, unpacked into `into`, without git (the engine and setup files use it). */
export async function fetchRepoAt(repo: string, commit: string, into: string, downloads: string, signal: AbortSignal, log: (line: string) => void = () => undefined, keeps?: () => boolean) {
  const archive = await downloadRepoArchive(repo, commit, downloads, signal, undefined, keeps);
  await unpackRepoArchive(archive, into, signal, log);
}

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = net.createServer().listen(0, "127.0.0.1", () => { const port = (server.address() as net.AddressInfo).port; server.close(() => resolve(port)); }).on("error", reject);
});

export type InstallOptions = {root: string; modelRoot: string; manifest: EngineManifest; target: TorchTarget; signal: AbortSignal;
  onState: (state: EngineState) => void; log: (line: string) => void};

/** Installs the engine of the manifest; resolves with the runtime folder, or throws a StepError with a plain reason. */
export async function installEngine({root, modelRoot, manifest, target, signal, onState, log}: InstallOptions): Promise<string> {
  const paths = enginePaths(root, manifest.engine);
  let stopped = false;
  const at = (
    step: EngineStep,
    detail = stepText(step),
    extra?: {sublabel?: string; bytesDone?: number; bytesTotal?: number; etaSeconds?: number; bytesWritten?: number; bytesPerSecond?: number},
  ) => {
    if (stopped || signal.aborted) return;
    onState({
      state: "installing",
      step,
      detail,
      engine: manifest.engine,
      phaseIndex: STEPS.indexOf(step) + 1,
      totalPhases: STEPS.length,
      label: STEP_LABEL[step],
      ...extra,
    });
  };
  const env = uvEnv(paths);
  /* A virus scanner can hold a file uv has just written (seen 2026-12-22: "being used by another process" ended a whole
     install). uv keeps what it downloaded and installs the rest, so asking again takes seconds. */
  const run = async (args: string[], cwd?: string, onLine?: (line: string) => void, onWritten?: (bytes: number) => void) => {
    for (let attempt = 1; ; attempt++) {
      try { return await watched(paths.uv, args, {cwd, env, signal, log, onLine, onWritten, folder: root}); }
      catch (error) {
        if (attempt >= 5 || signal.aborted || !heldByAnotherProgram((error as StepError).details)) throw error;
        log(`a file was held by another program; trying again (${attempt})`);
        await new Promise(resolve => setTimeout(resolve, 3000 * attempt));
      }
    }
  };
  const downloads = path.join(root, "downloads");
  await removeQuietly(paths.partial, log);

  at("uv");
  const uvStartedAt = Date.now();
  let lastUvEmit = 0;
  await ensureUv({paths, manifest, target, downloads, signal, log, onBytes: (done, total) => {
    const now = Date.now();
    if (now - lastUvEmit < 500 && (total <= 0 || done < total)) return;
    lastUvEmit = now;
    const etaSeconds = computeEtaSeconds(done, total, now - uvStartedAt);
    at("uv", stepText("uv"), {
      bytesDone: done,
      ...(total > 0 ? {bytesTotal: total} : {}),
      ...(etaSeconds !== undefined ? {etaSeconds} : {}),
    });
  }});

  at("python");
  /* Only inside the engine folder: no python.exe in the user's bin folder, no Windows registry entry (uv 0.8+ does both by default). */
  await run(["python", "install", manifest.python, "--no-bin", "--no-registry"]);
  await run(["venv", path.join(paths.partial, "venv"), "--python", manifest.python]);

  at("source", stepText("source"), {sublabel: "Downloading ComfyUI and add-on archives"});
  const comfy = path.join(paths.partial, "ComfyUI");
  const packs = manifest.nodes.filter(node => !node.only || node.only.includes(target));
  const reposToFetch = [
    {name: "ComfyUI", repo: manifest.comfyui.repo, commit: manifest.comfyui.commit, into: comfy},
    ...packs.map(node => ({name: node.name, repo: node.repo, commit: node.commit, into: path.join(comfy, "custom_nodes", node.name)})),
  ];
  const archives = new Array<string>(reposToFetch.length);
  const sourceBytes = new Map<number, {done: number; total: number}>();
  const sourceStartedAt = Date.now();
  let lastSourceEmit = 0;
  let downloadedCount = 0;
  const emitSourceBytes = (force = false) => {
    const now = Date.now();
    if (!force && now - lastSourceEmit < 500) return;
    lastSourceEmit = now;
    let bytesDone = 0;
    let bytesTotal = 0;
    let allTotalsKnown = sourceBytes.size > 0;
    for (const entry of sourceBytes.values()) {
      bytesDone += entry.done;
      if (entry.total > 0) bytesTotal += entry.total;
      else allTotalsKnown = false;
    }
    const etaSeconds = allTotalsKnown ? computeEtaSeconds(bytesDone, bytesTotal, now - sourceStartedAt) : undefined;
    at("source", `${stepText("source")} (${downloadedCount} of ${reposToFetch.length} downloaded)`, {
      sublabel: `Downloaded ${downloadedCount} of ${reposToFetch.length} archives`,
      ...(bytesDone > 0 ? {bytesDone} : {}),
      ...(allTotalsKnown && bytesTotal > 0 ? {bytesTotal} : {}),
      ...(etaSeconds !== undefined ? {etaSeconds} : {}),
    });
  };
  const keeps = keepsArchives(root, downloads);
  try {
    await runWithConcurrency(reposToFetch, 4, signal, async (item, index, localSignal) => {
      archives[index] = await downloadRepoArchive(item.repo, item.commit, downloads, localSignal, (done, total) => {
        sourceBytes.set(index, {done, total});
        emitSourceBytes();
      }, keeps);
      downloadedCount += 1;
      emitSourceBytes(true);
    });
  } catch (error) {
    stopped = true;
    throw error;
  }
  for (const [index, item] of reposToFetch.entries()) {
    at("source", `${stepText("source")} (${index + 1} of ${reposToFetch.length})`, {
      sublabel: `Unpacking ${index + 1} of ${reposToFetch.length}`,
    });
    await unpackRepoArchive(archives[index], item.into, signal, log);
  }
  // CreativeField's own packs ship inside the app (own-packs.ts); placed here so the requirements step and the
  // start check below cover them too.
  const own = manifest.ownNodes;
  if (own.length) {
    at("source", `${stepText("source")} (CreativeField's own add-ons)`, {sublabel: "Adding CreativeField add-ons"});
    await placeOwnPacks(own, path.join(comfy, "custom_nodes"), {log, replaceUnstamped: true});
  }
  let film: string[] = [];
  if (manifest.filmStudio) {
    at("source", `${stepText("source")} (the Film Studio)`);
    film = await ensureFilmStudio(path.join(comfy, "custom_nodes"), {python: {python: paths.python(paths.partial), uv: paths.uv, env}, parts: manifest.filmStudio, install: false, replaceUnstamped: true, signal, log})
      .then(done => done.requirements, error => { if (signal.aborted) throw error; log(`Film Studio not added yet: ${(error as Error).message}`); return []; });
  }
  // Models live in the shared folder: keep ComfyUI's folder layout there, then link it in.
  const models = path.join(comfy, "models");
  for (const folder of readdirSync(models)) if (statSync(path.join(models, folder)).isDirectory()) mkdirSync(path.join(modelRoot, folder), {recursive: true});
  writeExtraModels(root, modelRoot, readdirSync(models).filter(folder => statSync(path.join(models, folder)).isDirectory()));
  await removeTree(models);
  linkModels(modelRoot, models, log);
  for (const folder of ["input", "output", "user"]) mkdirSync(path.join(paths.data, folder), {recursive: true});

  at("packages", stepText("packages"), {sublabel: "Downloading the parts that use your graphics card"});
  const torch = manifest.torch[target];
  if (!torch) throw new StepError(`The engine has no PyTorch build for ${target}.`);
  const python = paths.python(paths.partial);
  /* Said every two seconds even when uv is silent: what arrived of the announced files and what was written. */
  const counted = packageBytes();
  let bytes: ReturnType<typeof counted> = {}, installed = false;
  /* What uv itself has written (both installs together): the speed is that of the last ten seconds. */
  let before = 0, current = 0;
  const onWritten = (value: number) => { current = value; };
  const seen: {at: number; written: number}[] = [];
  const report = () => {
    const written = before + current, now = Date.now();
    seen.push({at: now, written});
    while (seen.length > 1 && now - seen[0].at > 10_000) seen.shift();
    const rate = now - seen[0].at >= 4000 ? Math.max(0, (written - seen[0].written) * 1000 / (now - seen[0].at)) : undefined;
    at("packages", stepText("packages"), {sublabel: installed ? "Putting the files in place" : "Downloading the parts that use your graphics card",
      ...bytes, bytesWritten: written, ...(rate === undefined ? {} : {bytesPerSecond: Math.round(rate)})});
  };
  const emitPackageLine = (line: string) => { bytes = counted(line); if (/^\s*(Prepared|Installed)/.test(line)) installed = true; else if (/^\s*Downloading/.test(line)) installed = false; };
  const beat = setInterval(report, 2000);
  beat.unref?.();
  signal.addEventListener("abort", () => clearInterval(beat), {once: true});
  try {
  await run(["pip", "install", "--python", python, ...torch.packages, ...(torch.index ? ["--index-url", torch.index] : [])], undefined, emitPackageLine, onWritten);
  before += current; current = 0;
  const constraints = path.join(paths.partial, "constraints.txt");
  writeFileSync(constraints, torch.packages.join("\n") + "\n");
  const requirements = [path.join(comfy, "requirements.txt"), ...[...packs, ...own].map(node => path.join(comfy, "custom_nodes", node.name, "requirements.txt")), ...film]
    .filter((file, index, all) => existsSync(file) && all.indexOf(file) === index);
  await run(["pip", "install", "--python", python, ...requirements.flatMap(file => ["-r", file]), "-c", constraints], undefined, emitPackageLine, onWritten);

  } finally { clearInterval(beat); }

  at("check");
  await checkRuntime(python, comfy, engineArgs(root, comfy, modelRoot), signal, log);

  // The check passed: the new runtime becomes the active one, the last one stays for going back, older ones go.
  await removeQuietly(paths.runtime, log);
  await renameWhenFree(paths.partial, paths.runtime);
  const next = afterInstall(readPointer(paths.state), manifest.engine);
  writeFileSync(paths.state, JSON.stringify(next, null, 2));
  // From here on the update is done: a file still held open somewhere is left for the next clean-up.
  await removeStaleRuntimes(root, next, log);
  await removeQuietly(downloads, log);
  /* Without file links (exFAT) every package lies twice, in uv's cache and in the runtime: the cache goes. */
  if (!canLink(root)) await removeQuietly(paths.cache, log);
  return paths.runtime;
}

/** Removes every runtime but the active and the previous one. Each holds a link to the person's models folder. */
export async function removeStaleRuntimes(root: string, pointer: Pointer, log: (line: string) => void = console.log) {
  for (const name of staleRuntimes(readdirSync(path.join(root, "runtimes")), pointer)) await removeQuietly(path.join(root, "runtimes", name), log);
}

/** Starts the new ComfyUI once on a free port: ready when it lists its nodes, failed when a pack did not load. */
async function checkRuntime(python: string, comfy: string, args: string[], signal: AbortSignal, log: (line: string) => void) {
  const port = await freePort(), failed: string[] = [];
  /* The arguments are made now; the model lists they lead to are checked like any other start's. */
  checkedLaunch({words: [python], refusal: "The new ComfyUI is not in a folder of this computer, so it was not started.", list: {args, cwd: comfy, script: "main.py"}});
  const child = spawn(python, ["-s", "main.py", "--listen", "127.0.0.1", "--port", String(port), ...args], {cwd: comfy, windowsHide: true, env: {...process.env, ...UTF8_PYTHON}});
  const read = (chunk: Buffer | string) => { for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) { log(line); const match = /\(IMPORT FAILED\):\s*(.+)$/.exec(line); if (match) failed.push(path.basename(match[1].trim())); } };
  (child.stdout as NodeJS.ReadableStream | null)?.on("data", read); (child.stderr as NodeJS.ReadableStream | null)?.on("data", read);
  try {
    const life = lifeOf(child);
    let said = 0, seen = 0;
    const listen = () => { said++; };
    (child.stdout as NodeJS.ReadableStream | null)?.on("data", listen); (child.stderr as NodeJS.ReadableStream | null)?.on("data", listen);
    const end = await untilAnswers({pause: ms => new Promise(resolve => setTimeout(resolve, ms)),
      life: {...life, dead: () => child.exitCode !== null, moved: () => { const spoke = said !== seen; seen = said; return life.moved() || spoke; }},
      onSlow: () => log("== still loading; this can take a while on a slow drive"),
      answers: async () => {
        if (signal.aborted) throw new StepError("Stopped.");
        try {
          const response = await fetch(`http://127.0.0.1:${port}/object_info`, {signal: AbortSignal.timeout(5000)});
          return response.ok && Object.keys(await response.json() as object).length > 100;
        } catch { return false; }
      }});
    if (end === "dead") throw new StepError("The new ComfyUI closed while starting.");
    if (end === "silent") throw new StepError("The new ComfyUI stopped responding while starting.");
    if (failed.length) throw new StepError(`These add-ons did not load: ${failed.join(", ")}.`);
  } finally { await killTree(child); }
}

/** Never throws: turns any error into the failed state with a sentence a person can act on. */
export function failure(step: EngineStep, error: unknown): EngineState {
  if (error instanceof StepError) return {state: "failed", step, reason: error.message, details: error.details};
  const raw = (error as Error)?.message ?? String(error);
  const friendly = matchFriendlyInstallError(raw);
  if (friendly) return {state: "failed", step, reason: friendly, details: raw};
  return {state: "failed", step, reason: `Something went wrong: ${raw}`, details: undefined};
}

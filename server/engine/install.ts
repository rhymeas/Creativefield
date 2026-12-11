// The engine installer (,): sets up CreativeField's own ComfyUI from engine/engine-manifest.json
// on a computer that has none, with no git, Python or command line for the person.
//
// States (Current state: desktop-install):
//   idle | failed | ready --install--> installing(uv -> python -> source -> packages -> check)
//   installing(check) --ComfyUI answers and no node pack failed to load--> ready
//   (source places the pinned packs, then CreativeField's own packs from the app: own-packs.ts)
//   installing(any)   --error, no sign of life for 10 min, 2 h in total, or stop--> failed
// Folders (<engine> = server/paths.ts engineRoot):
//   tools/uv, python/ (uv's own Pythons), cache/, data/{input,output,user} (kept across engine versions)
//   runtimes/<engine id>.partial while installing, renamed to runtimes/<engine id> once the check passes
//   engine.json {active, previous}: going back is switching the two (rollback.ts); only runtimes older than
//   the previous one are deleted, so at most two runtimes stay on disk (pointer.ts)
// ComfyUI/models inside a runtime is a link to the shared models folder, so every model, whatever folder a node
// pack invents, lands outside the engine and survives an engine update.
import {spawn, type ChildProcess} from "node:child_process";
import {createHash} from "node:crypto";
import {createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import net from "node:net";
import path from "node:path";
import {rm} from "node:fs/promises";
import {UTF8_PYTHON} from "../comfy-install";
import type {Gpu} from "./hardware";
import type {EngineManifest, TorchTarget} from "./manifest";
import {placeOwnPacks} from "./own-packs";
import {afterInstall, staleRuntimes, type Pointer} from "./pointer";

export type EngineStep = "uv" | "python" | "source" | "packages" | "check";
export const STEPS: EngineStep[] = ["uv", "python", "source", "packages", "check"];
export type EngineState =
  | {state: "idle"}
  | {state: "installing"; step: EngineStep; detail: string; engine: string}
  | {state: "ready"; engine: string; runtime: string}
  | {state: "failed"; step: EngineStep; reason: string; details?: string};

/** No output, no downloaded byte for this long: the step is stuck (the project's stall rule). */
export const STALL_MS = 10 * 60_000;
export const TOTAL_MS = 2 * 60 * 60_000;
const STEP_TEXT: Record<EngineStep, string> = {
  uv: "Getting the installer", python: "Setting up Python", source: "Getting ComfyUI and its add-ons",
  packages: "Installing PyTorch and the rest (the big part)", check: "Starting it once to check",
};
export const stepText = (step: EngineStep) => STEP_TEXT[step];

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

/** The arguments a runtime starts with: data folders outside the version folder. */
export function engineArgs(root: string) {
  const data = path.join(root, "data");
  return ["--input-directory", path.join(data, "input"), "--output-directory", path.join(data, "output"), "--user-directory", path.join(data, "user")];
}

const UV_ASSET: Record<TorchTarget, string> = {
  "win32-nvidia": "uv-x86_64-pc-windows-msvc.zip", "linux-nvidia": "uv-x86_64-unknown-linux-gnu.tar.gz", "darwin-arm64": "uv-aarch64-apple-darwin.tar.gz",
};

/** Windows' own tar (it also opens zip files); another tar earlier on the PATH may not. */
const TAR = process.platform === "win32" && process.env.SystemRoot
  ? path.join(process.env.SystemRoot, "System32", "tar.exe")
  : "tar";

class StepError extends Error { constructor(message: string, readonly details?: string) { super(message); } }

/** Runs a program, ends it when it prints nothing for STALL_MS, and keeps its last lines for the reason. */
function watched(command: string, args: string[], options: {cwd?: string; env?: NodeJS.ProcessEnv; signal: AbortSignal; log: (line: string) => void; onLine?: (line: string) => void}) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {cwd: options.cwd, env: options.env ?? process.env, windowsHide: true});
    const tail: string[] = [];
    let timer: NodeJS.Timeout;
    const stop = (error: Error) => { clearTimeout(timer); void killTree(child).then(() => reject(error)); };
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop(new StepError("No progress for 10 minutes, so it was stopped.", tail.join("\n"))), STALL_MS); };
    const read = (chunk: Buffer | string) => { alive(); for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) { options.log(line); options.onLine?.(line); tail.push(line); if (tail.length > 30) tail.shift(); } };
    (child.stdout as NodeJS.ReadableStream | null)?.on("data", read); (child.stderr as NodeJS.ReadableStream | null)?.on("data", read);
    options.signal.addEventListener("abort", () => stop(new StepError("Stopped.")), {once: true});
    child.on("error", error => stop(new StepError(`${path.basename(command)} could not start: ${error.message}`)));
    child.on("exit", code => { clearTimeout(timer); code === 0 ? resolve() : reject(new StepError(`${path.basename(command)} ended with code ${code}.`, tail.join("\n"))); });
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
  try { await rm(folder, {recursive: true, force: true, maxRetries: 10, retryDelay: 1000}); }
  catch (error) { log(`could not remove ${folder} yet: ${(error as Error).message}`); }
}

/** Downloads with a stall rule and an optional SHA-256 check. */
async function download(url: string, file: string, signal: AbortSignal, sha256?: string, onBytes?: (done: number, total: number) => void) {
  mkdirSync(path.dirname(file), {recursive: true});
  const stall = new AbortController();
  let timer = setTimeout(() => stall.abort(), STALL_MS);
  const response = await fetch(url, {signal: AbortSignal.any([signal, stall.signal]), redirect: "follow"});
  if (!response.ok || !response.body) throw new StepError(`Download failed (${response.status}) for ${new URL(url).hostname}.`);
  const total = Number(response.headers.get("content-length")) || 0, hash = createHash("sha256"), out = createWriteStream(file);
  let done = 0;
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      clearTimeout(timer); timer = setTimeout(() => stall.abort(), STALL_MS);
      hash.update(chunk); done += chunk.length; onBytes?.(done, total);
      if (!out.write(chunk)) await new Promise(resolve => out.once("drain", resolve));
    }
  } catch (error) {
    throw new StepError(stall.signal.aborted ? "The download stopped moving for 10 minutes." : `Download interrupted: ${(error as Error).message}`);
  } finally { clearTimeout(timer); await new Promise(resolve => out.end(resolve)); }
  if (sha256 && hash.digest("hex") !== sha256) throw new StepError("The download did not match its checksum, so it was not used.");
}

export const GITHUB_REPO = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/;

/** A GitHub repository at one commit, unpacked into `into`, without git (the engine and setup files use it). */
export async function fetchRepoAt(repo: string, commit: string, into: string, downloads: string, signal: AbortSignal, log: (line: string) => void = () => undefined) {
  if (!GITHUB_REPO.test(repo) || !/^[0-9a-f]{40}$/.test(commit)) throw new StepError("Only a GitHub repository at a full commit can be fetched.");
  const archive = path.join(downloads, `${path.basename(repo)}-${commit}.tar.gz`);
  if (!existsSync(archive)) await download(`${repo.replace("https://github.com/", "https://codeload.github.com/")}/tar.gz/${commit}`, archive, signal);
  mkdirSync(into, {recursive: true});
  await watched(TAR, ["-xzf", archive, "-C", into, "--strip-components=1"], {signal, log});
}

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = net.createServer().listen(0, "127.0.0.1", () => { const port = (server.address() as net.AddressInfo).port; server.close(() => resolve(port)); }).on("error", reject);
});

export type InstallOptions = {root: string; modelRoot: string; manifest: EngineManifest; target: TorchTarget; signal: AbortSignal;
  onState: (state: EngineState) => void; log: (line: string) => void};

/** Installs the engine of the manifest; resolves with the runtime folder, or throws a StepError with a plain reason. */
export async function installEngine({root, modelRoot, manifest, target, signal, onState, log}: InstallOptions): Promise<string> {
  const paths = enginePaths(root, manifest.engine), at = (step: EngineStep, detail = stepText(step)) => onState({state: "installing", step, detail, engine: manifest.engine});
  const env = uvEnv(paths);
  const run = (args: string[], cwd?: string, onLine?: (line: string) => void) => watched(paths.uv, args, {cwd, env, signal, log, onLine});
  const downloads = path.join(root, "downloads");
  await removeQuietly(paths.partial, log);

  at("uv");
  if (!existsSync(paths.uv)) {
    const archive = path.join(downloads, UV_ASSET[target]);
    await download(`https://github.com/astral-sh/uv/releases/download/${manifest.uv}/${UV_ASSET[target]}`, archive, signal, manifest.uvSha256[target]);
    const unpack = path.join(downloads, "uv");
    rmSync(unpack, {recursive: true, force: true}); mkdirSync(unpack, {recursive: true});
    await watched(TAR, ["-xf", archive, "-C", unpack], {signal, log});
    const binary = readdirSync(unpack, {recursive: true}).map(String).find(name => path.basename(name) === path.basename(paths.uv));
    if (!binary) throw new StepError("The installer download did not contain uv.");
    mkdirSync(path.dirname(paths.uv), {recursive: true});
    renameSync(path.join(unpack, binary), paths.uv);
    rmSync(unpack, {recursive: true, force: true});
  }

  at("python");
  /* Only inside the engine folder: no python.exe in the user's bin folder, no Windows registry entry (uv 0.8+ does both by default). */
  await run(["python", "install", manifest.python, "--no-bin", "--no-registry"]);
  await run(["venv", path.join(paths.partial, "venv"), "--python", manifest.python]);

  at("source");
  const comfy = path.join(paths.partial, "ComfyUI");
  const fetchSource = (repo: string, commit: string, into: string) => fetchRepoAt(repo, commit, into, downloads, signal, log);
  await fetchSource(manifest.comfyui.repo, manifest.comfyui.commit, comfy);
  const packs = manifest.nodes.filter(node => !node.only || node.only.includes(target));
  for (const [index, node] of packs.entries()) {
    at("source", `${stepText("source")} (${index + 1} of ${packs.length})`);
    await fetchSource(node.repo, node.commit, path.join(comfy, "custom_nodes", node.name));
  }
  // CreativeField's own packs ship inside the app (own-packs.ts); placed here so the requirements step and the
  // start check below cover them too.
  const own = manifest.ownNodes;
  if (own.length) {
    at("source", `${stepText("source")} (CreativeField's own add-ons)`);
    await placeOwnPacks(own, path.join(comfy, "custom_nodes"), {log, replaceUnstamped: true});
  }
  // Models live in the shared folder: keep ComfyUI's folder layout there, then link it in.
  const models = path.join(comfy, "models");
  for (const folder of readdirSync(models)) if (statSync(path.join(models, folder)).isDirectory()) mkdirSync(path.join(modelRoot, folder), {recursive: true});
  rmSync(models, {recursive: true, force: true});
  symlinkSync(modelRoot, models, "junction");
  for (const folder of ["input", "output", "user"]) mkdirSync(path.join(paths.data, folder), {recursive: true});

  at("packages");
  const torch = manifest.torch[target];
  if (!torch) throw new StepError(`The engine has no PyTorch build for ${target}.`);
  const python = paths.python(paths.partial);
  await run(["pip", "install", "--python", python, ...torch.packages, ...(torch.index ? ["--index-url", torch.index] : [])], undefined, line => { if (/Downloading|Prepared|Installed/.test(line)) at("packages", `${stepText("packages")}: ${line.trim().slice(0, 80)}`); });
  const constraints = path.join(paths.partial, "constraints.txt");
  writeFileSync(constraints, torch.packages.join("\n") + "\n");
  const requirements = [path.join(comfy, "requirements.txt"), ...[...packs, ...own].map(node => path.join(comfy, "custom_nodes", node.name, "requirements.txt"))].filter(file => existsSync(file));
  await run(["pip", "install", "--python", python, ...requirements.flatMap(file => ["-r", file]), "-c", constraints]);

  at("check");
  await checkRuntime(python, comfy, root, signal, log);

  // The check passed: the new runtime becomes the active one, the last one stays for going back, older ones go.
  await removeQuietly(paths.runtime, log);
  await renameWhenFree(paths.partial, paths.runtime);
  const next = afterInstall(readPointer(paths.state), manifest.engine);
  writeFileSync(paths.state, JSON.stringify(next, null, 2));
  for (const name of staleRuntimes(readdirSync(path.join(root, "runtimes")), next)) rmSync(path.join(root, "runtimes", name), {recursive: true, force: true});
  rmSync(downloads, {recursive: true, force: true});
  return paths.runtime;
}

/** Starts the new ComfyUI once on a free port: ready when it lists its nodes, failed when a pack did not load. */
async function checkRuntime(python: string, comfy: string, root: string, signal: AbortSignal, log: (line: string) => void) {
  const port = await freePort(), failed: string[] = [];
  const child = spawn(python, ["-s", "main.py", "--listen", "127.0.0.1", "--port", String(port), ...engineArgs(root)], {cwd: comfy, windowsHide: true, env: {...process.env, ...UTF8_PYTHON}});
  const read = (chunk: Buffer | string) => { for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) { log(line); const match = /\(IMPORT FAILED\):\s*(.+)$/.exec(line); if (match) failed.push(path.basename(match[1].trim())); } };
  (child.stdout as NodeJS.ReadableStream | null)?.on("data", read); (child.stderr as NodeJS.ReadableStream | null)?.on("data", read);
  try {
    const until = Date.now() + STALL_MS;
    while (Date.now() < until) {
      if (signal.aborted) throw new StepError("Stopped.");
      if (child.exitCode !== null) throw new StepError("The new ComfyUI closed while starting.");
      try {
        const response = await fetch(`http://127.0.0.1:${port}/object_info`, {signal: AbortSignal.timeout(5000)});
        if (response.ok && Object.keys(await response.json() as object).length > 100) break;
      } catch { /* not up yet */ }
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
    if (Date.now() >= until) throw new StepError("The new ComfyUI did not answer within 10 minutes.");
    if (failed.length) throw new StepError(`These add-ons did not load: ${failed.join(", ")}.`);
  } finally { await killTree(child); }
}

/** Never throws: turns any error into the failed state with a sentence a person can act on. */
export function failure(step: EngineStep, error: unknown): EngineState {
  const reason = error instanceof StepError ? error.message : `Something went wrong: ${(error as Error)?.message ?? String(error)}`;
  return {state: "failed", step, reason, details: error instanceof StepError ? error.details : undefined};
}

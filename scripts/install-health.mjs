// Is this installation really usable, and can it repair itself? Asked by scripts/start-local.mjs: the files at every
// start, the programs themselves after an update and after a start that failed.
//
// Newer npm versions skip the install scripts of packages, an install can be interrupted, a virus scanner can take a
// file away: node_modules then exists but the database or esbuild cannot run. So the start asks the programs
// themselves (postgres --version, one tiny esbuild transform) instead of trusting that the folder is there.
//
//   state          sign                                             repair
//   ready          files match package-lock.json, programs run       none
//   incomplete     npm never finished, or other versions installed   npm install (source download only)
//   scripts-skipped a program does not run                           run that package's own install script
//   runtime-missing Windows code 0xC0000135 from PostgreSQL          Microsoft Visual C++ runtime through winget
//   broken         still does not run                                fetch the package again (source download only)
//   failed         still does not run                                one plain sentence, start stops
//
// A linked node_modules folder (a second working copy) belongs to someone else and is never changed.
import { spawn } from "node:child_process";
import { existsSync, lstatSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {removeTree} from "./remove-folder.mjs";

const self = fileURLToPath(import.meta.url);
const readJson = (file) => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; } };
/** Windows: a program library is missing (STATUS_DLL_NOT_FOUND). */
export const DLL_NOT_FOUND = 0xC0000135;

/** A source download has the lockfile and can install again; the desktop app ships neither lockfile nor npm. */
export const isSourceDownload = (root) => existsSync(path.join(root, "package-lock.json"));
export function nodeModulesLinked(root) {
  try { return lstatSync(path.join(root, "node_modules")).isSymbolicLink(); } catch { return false; }
}

/** What npm left behind: "ready", "missing" (no folder), "interrupted" (npm writes its own list last), or
 *  "outdated" (another version than package-lock.json, or a package folder is gone). */
export function installedFiles(root) {
  const modules = path.join(root, "node_modules");
  if (!existsSync(modules)) return "missing";
  const wanted = readJson(path.join(root, "package-lock.json"))?.packages;
  const present = readJson(path.join(modules, ".package-lock.json"))?.packages;
  if (!wanted) return "ready";
  if (!present) return "interrupted";
  for (const [place, entry] of Object.entries(wanted)) {
    // Optional packages exist for one system only; peer packages may be left out on purpose.
    if (!place || entry.link || entry.optional || entry.devOptional || entry.peer) continue;
    if (present[place]?.version !== entry.version || !existsSync(path.join(root, place, "package.json"))) return "outdated";
  }
  return "ready";
}

/** The built pages are complete: index.html is there and every script and style it names. */
export function pagesBuilt(root) {
  const dist = path.join(root, "dist");
  let page;
  try { page = readFileSync(path.join(dist, "index.html"), "utf8"); } catch { return false; }
  if (!page.trim()) return false;
  return [...page.matchAll(/(?:src|href)="\/(assets\/[^"?#]+)/g)].every(([, file]) => existsSync(path.join(dist, file)));
}

/** Runs one program without a shell (paths with spaces are safe) and answers its exit code; never throws. */
export function exitCode(file, args, { cwd, timeoutMs = 60_000 } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(file, args, { cwd, stdio: "ignore", windowsHide: true }); } catch { resolve(-1); return; }
    const timer = setTimeout(() => { child.kill(); resolve(-1); }, timeoutMs);
    const done = (code) => { clearTimeout(timer); resolve(code ?? -1); };
    child.on("error", () => done(-1));
    child.on("exit", done);
  });
}

const packageDir = (from, name) => {
  try { return path.dirname(createRequire(from).resolve(`${name}/package.json`)); } catch { return undefined; }
};
/** The programs a start needs. `script`: the package's own install script, the one npm may have skipped.
 *  `program`: esbuild keeps the program itself in a second package, per system. */
export function neededPrograms(root) {
  const modules = path.join(root, "node_modules");
  const suffix = process.platform === "win32" ? ".exe" : "";
  const postgres = path.join(modules, "@embedded-postgres", `${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`);
  const programs = [{
    id: "postgres", dir: postgres, script: path.join("scripts", "hydrate-symlinks.js"),
    checks: ["postgres", "initdb", "pg_ctl"].map((name) => [path.join(postgres, "native", "bin", name + suffix), ["--version"]]),
  }];
  // tsx runs the server; vite builds the pages (source download only). Each has its own esbuild version.
  for (const user of ["tsx", ...(isSourceDownload(root) ? ["vite"] : [])]) {
    const dir = packageDir(path.join(modules, user, "package.json"), "esbuild") ?? path.join(modules, "esbuild");
    if (!programs.some((program) => program.dir === dir)) programs.push({ id: "esbuild", dir, program: packageDir(path.join(dir, "package.json"), `@esbuild/${process.platform}-${process.arch}`), script: "install.js", checks: [[process.execPath, [self, "--check-esbuild", dir]]] });
  }
  return programs;
}
/** The needed programs that do not run now; `dll` when Windows misses a program library. */
export async function brokenPrograms(root, run = exitCode) {
  const answers = await Promise.all(neededPrograms(root).map(async (program) => {
    const codes = await Promise.all(program.checks.map(([file, args]) => run(file, args, {})));
    return { ...program, ok: codes.every((code) => code === 0), dll: codes.some((code) => (code >>> 0) === DLL_NOT_FOUND) };
  }));
  return answers.filter((program) => !program.ok);
}

const winget = () => exitCode("winget", ["install", "-e", "--id", "Microsoft.VCRedist.2015+.x64", "--silent", "--accept-source-agreements", "--accept-package-agreements"], { timeoutMs: 10 * 60_000 });

const stampFile = (home) => path.join(home, "programs-checked");
/** This installation: another folder, another version or a freshly written package.json is an update. */
const stamp = (root) => `${root}|${readJson(path.join(root, "package.json"))?.version}|${statSync(path.join(root, "package.json"), { throwIfNoEntry: false })?.mtimeMs}`;
/** True when the last start with this installation reached its end. The note is taken away here and written again by
 *  rememberPrograms once the app answers: a start that fails leaves none, so the next one checks the programs. */
export function takeProgramsStamp(home, root) {
  let kept;
  try { kept = readFileSync(stampFile(home), "utf8"); } catch { return false; }
  forgetPrograms(home);
  return kept === stamp(root);
}
export function rememberPrograms(home, root) {
  try { writeFileSync(stampFile(home), stamp(root)); } catch { /* the next start checks again */ }
}
export function forgetPrograms(home) {
  try { rmSync(stampFile(home), { force: true }); } catch { /* a locked note: one start may skip the check */ }
}

/** Starts a program whose check an earlier start allowed to skip (`checked`). When it does not start after all, the
 *  installation is checked and repaired now, which says in its own words what is wrong, and it is started once more. */
export async function startRepairing(start, { checked, repair, failed }) {
  try { return await start(); }
  catch (error) { if (!checked) throw failed(error); }
  await repair();
  try { return await start(); }
  catch (error) { throw failed(error); }
}

/** Checks the installation and repairs it. `install(mode)` runs npm ("clean" or "update") and throws a plain sentence.
 *  Resolves when everything runs; otherwise throws one sentence that says what to do. */
export async function ensureUsable(root, { install, checked = false, log = console.log, run = exitCode, installRuntime = winget, broken = brokenPrograms }) {
  const mayInstall = isSourceDownload(root) && !nodeModulesLinked(root);
  const files = installedFiles(root);
  if (files !== "ready" && mayInstall) {
    log({
      missing: "[start] First start: installing CreativeField. This takes a few minutes...",
      interrupted: "[start] The last installation was interrupted. Finishing it now, this takes a few minutes...",
      outdated: "[start] Some parts belong to another version. Updating them now...",
    }[files]);
    await install(files === "outdated" ? "update" : "clean");
  }
  // Asking every program costs seconds on a slow drive; a start that worked with these files answered already.
  if (checked && files === "ready") return;
  let problems = await broken(root);
  if (!problems.length) return;

  log("[start] A part of the installation does not run yet. Repairing it...");
  for (const { dir, script } of problems) if (existsSync(path.join(dir, script))) await run(process.execPath, [path.join(dir, script)], { cwd: dir, timeoutMs: 5 * 60_000 });
  problems = await broken(root);
  if (problems.some((program) => program.dll)) {
    log("[start] Windows is missing the Microsoft Visual C++ runtime. Installing it now; Windows may ask for permission...");
    await installRuntime();
    problems = await broken(root);
    if (problems.some((program) => program.dll)) throw new Error("Windows is missing the Microsoft Visual C++ runtime: install https://aka.ms/vs/17/release/vc_redist.x64.exe, then start CreativeField again.");
  }
  if (problems.length && mayInstall) {
    log("[start] Fetching the broken parts again...");
    // npm believes its own list; without the list and the broken folders it fetches them again.
    try {
      for (const { dir, program } of problems) for (const folder of [dir, program]) if (folder) await removeTree(folder);
      rmSync(path.join(root, "node_modules", ".package-lock.json"), { force: true });
    } catch { /* a locked file: npm says so, and its second try installs everything again */ }
    await install("update");
    for (const { dir, script } of await broken(root)) if (existsSync(path.join(dir, script))) await run(process.execPath, [path.join(dir, script)], { cwd: dir, timeoutMs: 5 * 60_000 });
    problems = await broken(root);
  }
  if (!problems.length) { log("[start] Repaired."); return; }
  const part = problems.some((program) => program.id === "postgres") ? "The local database program" : "The program that starts the app";
  throw new Error(mayInstall
    ? `${part} cannot run on this computer, usually because a virus scanner blocks it: allow this folder in the scanner, then start again.`
    : `${part} cannot run on this computer, usually because a virus scanner removed it: allow CreativeField in the scanner, then install CreativeField again; your projects stay.`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url && process.argv[2] === "--check-esbuild") {
  const esbuild = createRequire(import.meta.url)(path.resolve(process.argv[3]));
  process.exit(esbuild.transformSync("let a: number = 1", { loader: "ts" }).code.includes("let a = 1") ? 0 : 1);
}

// What the installer leaves out of the built pages, and the Windows library files it brings along.
// desktop-build.mjs calls both; the packages it leaves out are listed under "build.files" in package.json, and
// test/desktop-contents.test.ts checks that nothing the app loads is among them.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {removeTree} from "./remove-folder.mjs";

/** Films and pictures of the website's articles (about 220 MB). The app's server points to the website for them
 *  (server/ui.ts), so an article opened inside the app still shows its media. */
export const ONLINE_MEDIA = "examples/journal";
/** Built files no page asks for. */
export const UNUSED_MEDIA = ["examples/creativefield-promo-v3.mp4"];

export async function trimPages(pages) {
  for (const name of [ONLINE_MEDIA, ...UNUSED_MEDIA]) await removeTree(path.join(pages, name));
  for (const name of readdirSync(pages, { recursive: true })) if (name.endsWith(".map")) rmSync(path.join(pages, name));
}

/** The local database needs Microsoft's C++ runtime, which a fresh Windows does not have. Windows looks for it beside
 *  the program first, so the installer puts these files there, and they win over a newer copy in Windows. They must
 *  therefore be the newest this build machine has (Visual Studio's redistributable folders or Windows itself): with
 *  the files of Visual Studio 2019 the database crashes on its first start (seen 2026-12-22). */
export const WINDOWS_RUNTIME = ["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll"];
export async function stageWindowsRuntime(target, env = process.env) {
  const folders = [];
  for (const root of [env.ProgramFiles, env["ProgramFiles(x86)"]].filter(Boolean)) {
    const studio = path.join(root, "Microsoft Visual Studio");
    for (const year of list(studio)) for (const edition of list(path.join(studio, year))) {
      const redist = path.join(studio, year, edition, "VC", "Redist", "MSVC");
      for (const version of list(redist)) for (const crt of list(path.join(redist, version, "x64"))) if (/^Microsoft\.VC\d+\.CRT$/.test(crt)) folders.push(path.join(redist, version, "x64", crt));
    }
  }
  folders.push(path.join(env.SystemRoot ?? env.windir ?? path.join(env.SystemDrive ?? "", path.sep, "Windows"), "System32"));
  const complete = folders.filter((folder) => WINDOWS_RUNTIME.every((name) => existsSync(path.join(folder, name))));
  const source = newestRuntime(complete.map((folder) => ({ folder, version: fileVersion(path.join(folder, "msvcp140.dll")) })));
  if (!source) throw new Error("The Microsoft Visual C++ runtime is not on this build machine; the installer would not start on a fresh Windows.");
  await removeTree(target);
  mkdirSync(target, { recursive: true });
  for (const name of WINDOWS_RUNTIME) cpSync(path.join(source, name), path.join(target, name));
  return source;
}
const numbers = (version) => version.split(".").map(Number);
/** The folder with the highest version; the first one when two are equal. */
export function newestRuntime(found) {
  const newer = (a, b) => { const x = numbers(a), y = numbers(b); for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  return found.reduce((best, item) => !best || newer(item.version, best.version) ? item : best, undefined)?.folder;
}
const fileVersion = (file) => execFileSync("powershell.exe", ["-NoProfile", "-Command", "$v=(Get-Item -LiteralPath $env:CF_FILE).VersionInfo; '{0}.{1}.{2}.{3}' -f $v.FileMajorPart,$v.FileMinorPart,$v.FileBuildPart,$v.FilePrivatePart"], { env: { ...process.env, CF_FILE: file }, encoding: "utf8" }).trim();

/** Creates a database with the packed programs and removes it again. A package whose database cannot start must not
 *  be released; the caller stops the build when this throws. */
export async function provePackedDatabase(app) {
  const platform = process.platform === "win32" ? "windows" : process.platform, folder = mkdtempSync(path.join(tmpdir(), "cf-packed-db-"));
  try {
    execFileSync(path.join(app, "node_modules", "@embedded-postgres", `${platform}-${process.arch}`, "native", "bin", platform === "windows" ? "initdb.exe" : "initdb"),
      ["-D", path.join(folder, "db"), "-U", "postgres", "--locale=C", "-E", "UTF8"], { stdio: ["ignore", "ignore", "inherit"], timeout: 120_000 });
  } finally { await removeTree(folder); }
}
/** Runs the packed program on a models folder linked into an old engine runtime and removes that runtime the way the
 *  app does. A packed program that loses the linked file must not be released; the caller stops the build. */
export function provePackedLinks(app, program) {
  execFileSync(program, ["--import", "tsx", path.join("scripts", "check-links.mjs")], { cwd: app, stdio: "inherit", timeout: 120_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
}
const list = (folder) => { try { return readdirSync(folder).sort(); } catch { return []; } };

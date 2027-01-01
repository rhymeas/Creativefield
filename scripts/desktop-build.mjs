// Builds the desktop app for the system it runs on (release.yml, `npm run desktop:dist`; `--dir` = unpacked only).
// The app's pages come from a clean build of their own (release/app-dist): the team server's dist keeps every
// earlier build for open tabs (44,000 files, 3 GB once), which must never end up in an installer.
// Windows signing uses Azure Trusted Signing when its settings are present; otherwise the build is unsigned.
import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { provePackedDatabase, provePackedLinks, stageWindowsRuntime, trimPages } from "./desktop-trim.mjs";
import { provePackedMediaTools, stageMediaTools } from "./desktop-media-tools.mjs";
import { bundleServer, provePackedServer } from "./desktop-server-bundle.mjs";
import { removeTree } from "./remove-folder.mjs";

const env = process.env;
/* GitHub passes a secret that is not set as an empty value; electron-builder would read an empty CSC_LINK as a
   certificate path ("… not a file", seen in the first v0.5.0 build). Empty means absent. */
for (const key of ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID", "AZURE_TENANT_ID",
  "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET", "AZURE_SIGNING_ENDPOINT", "AZURE_SIGNING_ACCOUNT", "AZURE_SIGNING_PROFILE"]) if (env[key] === "") delete env[key];
const run = (cmd, args) => spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32" }).status ?? 1;
const pages = path.join("release", "app-dist");

if (run("node", ["scripts/brand-assets.mjs"]) !== 0) process.exit(1);
if (run("npx", ["tsc", "--noEmit"]) !== 0) process.exit(1);
if (run("npx", ["vite", "build", "--outDir", pages, "--emptyOutDir"]) !== 0) process.exit(1);
await trimPages(pages);
await removeTree(path.join("release", "server-bundle"));
await bundleServer(process.cwd(), path.resolve("release", "server-bundle", "main.mjs"));
await stageMediaTools(path.join("release", "media-tools"));
if (process.platform === "win32") console.log(`[desktop-build] Windows runtime files from ${await stageWindowsRuntime(path.join("release", "windows-runtime"))}`);
const megabytes = (dir) => readdirSync(dir, { recursive: true }).reduce((sum, name) => { const s = statSync(path.join(dir, name)); return s.isFile() ? sum + s.size : sum; }, 0) / 2 ** 20;
const size = megabytes(pages);
console.log(`[desktop-build] pages: ${Math.round(size)} MB`);
// A sane build is about 170 MB; far more means stale files or new media crept in.
if (size > 300) { console.error(`[desktop-build] the page build is ${Math.round(size)} MB; something unintended is in ${pages}.`); process.exit(1); }

const args = ["electron-builder", "--publish", "never", ...process.argv.slice(2)];
if (process.platform === "win32" && env.AZURE_SIGNING_ENDPOINT && env.AZURE_SIGNING_ACCOUNT && env.AZURE_SIGNING_PROFILE && env.AZURE_CLIENT_ID) {
  args.push(
    `-c.win.azureSignOptions.endpoint=${env.AZURE_SIGNING_ENDPOINT}`,
    `-c.win.azureSignOptions.codeSigningAccountName=${env.AZURE_SIGNING_ACCOUNT}`,
    `-c.win.azureSignOptions.certificateProfileName=${env.AZURE_SIGNING_PROFILE}`,
    "-c.win.azureSignOptions.publisherName=CreativeField",
  );
  console.log("[desktop-build] Windows signing: Azure Trusted Signing.");
} else if (process.platform === "win32") console.log("[desktop-build] Windows signing: none (no signing settings). Windows will show its unknown-publisher warning.");
if (process.platform === "darwin" && env.CSC_LINK) console.log("[desktop-build] macOS signing: Developer ID, notarised when the Apple settings are present.");
else if (process.platform === "darwin") {
  /* Apple Silicon runs no unsigned code: the free ad-hoc signature lets the app open (macOS shows its
     unidentified-developer warning). The hardened runtime only matters for notarising, which needs a Developer ID. */
  args.push("-c.mac.identity=-", "-c.mac.hardenedRuntime=false");
  console.log("[desktop-build] macOS signing: ad-hoc only (no Developer ID). macOS will show its unidentified-developer warning.");
}
if (run("npx", args) !== 0) process.exit(1);
const packed = process.platform === "win32" ? path.join("release", "desktop", "win-unpacked", "resources", "app")
  : path.join("release", "desktop", "mac-arm64", "CreativeField.app", "Contents", "Resources", "app");
await provePackedDatabase(packed);
provePackedMediaTools(packed);
console.log("[desktop-build] The packed database starts.");
const program = path.resolve(process.platform === "win32" ? path.join(packed, "..", "..", "CreativeField.exe") : path.join(packed, "..", "..", "MacOS", "CreativeField"));
provePackedLinks(path.resolve(packed), program);
await provePackedServer(path.resolve(packed), program);
console.log("[desktop-build] The packed server bundle starts and serves the app.");

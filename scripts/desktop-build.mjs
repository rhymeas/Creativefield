// Builds the desktop app for the system it runs on (release.yml, `npm run desktop:dist`; `--dir` = unpacked only).
// The app's pages come from a clean build of their own (release/app-dist): the team server's dist keeps every
// earlier build for open tabs (44,000 files, 3 GB once), which must never end up in an installer.
// Windows signing uses Azure Trusted Signing when its settings are present; otherwise the build is unsigned.
import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";

const env = process.env;
const run = (cmd, args) => spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32" }).status ?? 1;
const pages = path.join("release", "app-dist");

if (run("npx", ["tsc", "--noEmit"]) !== 0) process.exit(1);
if (run("npx", ["vite", "build", "--outDir", pages, "--emptyOutDir"]) !== 0) process.exit(1);
const megabytes = (dir) => readdirSync(dir, { recursive: true }).reduce((sum, name) => { const s = statSync(path.join(dir, name)); return s.isFile() ? sum + s.size : sum; }, 0) / 2 ** 20;
const size = megabytes(pages);
console.log(`[desktop-build] pages: ${Math.round(size)} MB`);
// A sane build is a few hundred MB; far more means stale files crept in again.
if (size > 600) { console.error(`[desktop-build] the page build is ${Math.round(size)} MB; something unintended is in ${pages}.`); process.exit(1); }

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
if (process.platform === "darwin") console.log(env.CSC_LINK ? "[desktop-build] macOS signing: Developer ID, notarised when the Apple settings are present." : "[desktop-build] macOS signing: none.");
process.exit(run("npx", args));

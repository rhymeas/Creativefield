// Turns the unpacked desktop build into the portable download:
//   CreativeField-<version>-<system>-portable.zip
// The zip holds the app and an empty `portable` folder beside it. That folder is the switch: with it, the
// app keeps settings, projects, engine and models inside it and writes nothing to the system
// (scripts/app-paths.mjs). Usage: node scripts/make-portable.mjs <unpacked folder> <system label>
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {removeTree} from "./remove-folder.mjs";

const [unpackedArg, label] = process.argv.slice(2);
if (!unpackedArg || !label) { console.error("Usage: node scripts/make-portable.mjs <unpacked folder> <system label>"); process.exit(2); }
const unpacked = path.resolve(unpackedArg);
if (!existsSync(unpacked)) { console.error(`No unpacked build at ${unpacked}. Run the installer build first.`); process.exit(1); }
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const portable = path.join(unpacked, "portable");
// The folder is removed again below: one that already holds a person's copy is left alone.
if (existsSync(portable) && readdirSync(portable).some((name) => name !== "README.txt")) { console.error(`${portable} holds data. Move it away first.`); process.exit(1); }
mkdirSync(portable, { recursive: true });
writeFileSync(path.join(portable, "README.txt"), [
  "CreativeField portable",
  "",
  "This folder makes the copy portable: settings, projects, the engine and models are kept in here.",
  "Move or copy the whole CreativeField folder anywhere, also to an external drive.",
  "To go back to an earlier version, keep its folder and start it again.",
  "Delete this folder and CreativeField uses the normal places on this computer instead.",
  "",
].join("\r\n"));
const zip = path.join(path.dirname(unpacked), `CreativeField-${version}-${label}-portable.zip`);
rmSync(zip, { force: true });
// Windows' own tar: the one Git brings reads "G:" as another computer and stops.
if (process.platform === "win32") execFileSync(path.join(process.env.SystemRoot, "System32", "tar.exe"), ["-a", "-c", "-f", zip, "-C", path.dirname(unpacked), path.basename(unpacked)], { stdio: "inherit" });
else execFileSync("zip", ["-r", "-y", "-q", zip, path.basename(unpacked)], { cwd: path.dirname(unpacked), stdio: "inherit" });
await removeTree(portable); // the unpacked build itself stays a normal one
console.log(`[portable] ${zip}`);

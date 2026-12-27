// ffmpeg and ffprobe for the desktop app (desktop-build.mjs): downloaded once from a pinned release, checked against its
// sha256, and only the two programs are taken out. They land in resources/app/media-tools (package.json,
// extraResources), where server/media-tools.ts finds them. Licence and source are recorded in NOTICE.md.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {removeTree} from "./remove-folder.mjs";

const GYAN = "ffmpeg-9.0.2-essentials_build";
const RIEDL = "https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2";
export const MEDIA_TOOLS = {
  "win32-x64": {
    build: "FFmpeg 9.0.2 essentials build by Gyan Doshi (https://www.gyan.dev/ffmpeg/builds/), GPL-3.0",
    source: "https://github.com/FFmpeg/FFmpeg/commit/946fcce07b (release tarball https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz)",
    archives: [{
      url: `https://github.com/GyanD/codexffmpeg/releases/download/9.0.2/${GYAN}.zip`,
      sha256: "60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba",
      files: { [`${GYAN}/bin/ffmpeg.exe`]: "ffmpeg.exe", [`${GYAN}/bin/ffprobe.exe`]: "ffprobe.exe", [`${GYAN}/LICENSE`]: "LICENSE", [`${GYAN}/README.txt`]: "README.txt" },
    }],
  },
  "darwin-arm64": {
    build: "FFmpeg 9.0.2 static build by Martin Riedl (https://ffmpeg.martin-riedl.de), GPL-3.0",
    source: "https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz (build scripts https://git.martin-riedl.de/ffmpeg/build-script)",
    archives: [
      { url: `${RIEDL}/ffmpeg.zip`, sha256: "c8ed4c4e6978a03c485edbfe4e0a5dc2380f8a30bba5150531b31b094492d924", files: { ffmpeg: "ffmpeg" } },
      { url: `${RIEDL}/ffprobe.zip`, sha256: "fcbe839537485eaee7a7a8bc5cbc0f90d53617e80943e8a5b2e31cb851197ea6", files: { ffprobe: "ffprobe" } },
    ],
  },
};

const digest = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
/** Windows' own tar reads zip files; a GNU tar earlier on the PATH would not. */
const tar = () => process.platform === "win32" ? path.join(process.env.SystemRoot ?? "", "System32", "tar.exe") : "tar";

async function fetchPinned({ url, sha256 }, cache) {
  const file = path.join(cache, `${sha256}.zip`);
  if (existsSync(file) && digest(file) === sha256) return file;
  mkdirSync(cache, { recursive: true });
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Downloading ${url} failed (${response.status}).`);
  writeFileSync(`${file}.part`, Buffer.from(await response.arrayBuffer()));
  const found = digest(`${file}.part`);
  if (found !== sha256) { rmSync(`${file}.part`); throw new Error(`${url} is not the pinned file (sha256 ${found}).`); }
  renameSync(`${file}.part`, file);
  return file;
}

export async function stageMediaTools(target, { platform = process.platform, arch = process.arch, cache = path.join("release", "media-tools-cache") } = {}) {
  const pin = MEDIA_TOOLS[`${platform}-${arch}`];
  await removeTree(target);
  mkdirSync(target, { recursive: true });
  if (!pin) throw new Error(`No pinned ffmpeg build for ${platform}-${arch}.`);
  for (const archive of pin.archives) {
    const file = await fetchPinned(archive, cache), listed = execFileSync(tar(), ["-tf", path.resolve(file)], { encoding: "utf8" }).split(/\r?\n/);
    for (const member of Object.keys(archive.files)) if (!listed.includes(member)) throw new Error(`${member} is missing from ${archive.url}.`);
    const unpacked = mkdtempSync(path.join(path.resolve(cache), "unpack-"));
    try {
      execFileSync(tar(), ["-xf", path.resolve(file), "-C", unpacked, ...Object.keys(archive.files)]);
      for (const [member, name] of Object.entries(archive.files)) copyFileSync(path.join(unpacked, member), path.join(target, name));
    } finally { await removeTree(unpacked); }
  }
  if (platform !== "win32") for (const name of ["ffmpeg", "ffprobe"]) chmodSync(path.join(target, name), 0o755);
  // The Mac archives hold the programs only: the same GPL-3.0 text as the app's own goes beside them.
  if (!existsSync(path.join(target, "LICENSE"))) copyFileSync(new URL("../LICENSE", import.meta.url), path.join(target, "LICENSE"));
  writeFileSync(path.join(target, "SOURCE.txt"), `${pin.build}\nSource code: ${pin.source}\nLibraries, their sources and build scripts: NOTICE.md of the app (resources/app/NOTICE.md).\n`);
}

/** Runs the packed programs with nothing of this computer on the search path; a package without them stops the build. */
export function provePackedMediaTools(app) {
  const folder = path.join(app, "media-tools"), suffix = process.platform === "win32" ? ".exe" : "";
  const env = { SystemRoot: process.env.SystemRoot, PATH: process.platform === "win32" ? path.join(process.env.SystemRoot ?? "", "System32") : "" };
  const run = (name, args) => execFileSync(path.join(folder, `${name}${suffix}`), args, { env, encoding: "utf8", timeout: 60_000, maxBuffer: 1 << 22 });
  run("ffprobe", ["-version"]);
  if (!/\blibx264\b/.test(run("ffmpeg", ["-hide_banner", "-encoders"]))) throw new Error("The packed ffmpeg has no libx264.");
}

// Run on the tag before build, then on each platform before uploading its candidate.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createReadStream, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {join, resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {parse} from "yaml";
import {archiveChannel, desktopFiles} from "../src/desktop-release";

export function checkVersion(tag: string, root: string) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  assert.ok(archiveChannel(tag), "Unrecognized or reserved release tag");
  assert.equal(tag, "v" + pkg.version, "Tag and package version disagree");
  assert.equal(lock.version, pkg.version, "Lockfile version differs");
  assert.equal(lock.packages?.[""]?.version, pkg.version, "Lockfile root version differs");
}

async function fingerprint(file: string) {
  let size = 0;
  const sha256 = createHash("sha256"), sha512 = createHash("sha512");
  for await (const chunk of createReadStream(file)) {
    size += chunk.length;
    sha256.update(chunk);
    sha512.update(chunk);
  }
  assert.ok(size > 0, "Empty desktop artifact");
  return {size, sha256:sha256.digest("hex"), sha512:sha512.digest("base64")};
}

export async function checkArtifacts(tag: string, folder: string, platform: string) {
  assert.ok(archiveChannel(tag), "Invalid channel");
  assert.ok(platform === "win-x64" || platform === "mac-arm64", "Unknown platform");
  const windows = platform === "win-x64";
  const files = desktopFiles(tag);
  const installers = windows ? [files.windows] : [files.macUpdate, files.mac];
  const portable = windows ? files.windowsPortable : files.macPortable;
  // For GitHub releases electron-builder names the update file "latest" for every version, test versions too;
  // the app looks for beta.yml first and then takes latest.yml (electron-updater, GitHubProvider).
  const yaml = windows ? "latest.yml" : "latest-mac.yml";
  const metadata = parse(readFileSync(join(folder, yaml), "utf8"));
  assert.equal(metadata.version, tag.slice(1), "Wrong update version");
  assert.equal(metadata.path, installers[0], "Wrong update path");
  assert.ok(Array.isArray(metadata.files) && metadata.files.length === installers.length, "Wrong installer count");

  const sums: string[] = [];
  const names = [yaml, portable, ...installers, ...installers.map(name => name + ".blockmap")];
  const actual = readdirSync(folder).filter(name => /\.(exe|dmg|zip|blockmap)$|^(latest|beta|rc|nightly).*\.yml$/.test(name));
  assert.deepEqual(actual.sort(), [...names].sort(), "Missing or unexpected artifacts");
  for (const name of names) {
    const info = await fingerprint(join(folder, name));
    if (installers.includes(name)) {
      const entry = metadata.files.find((item: {url:string}) => item.url === name);
      assert.equal(entry?.size, info.size, "Wrong size for " + name);
      assert.equal(entry?.sha512, info.sha512, "Wrong digest for " + name);
      if (name === metadata.path) assert.equal(metadata.sha512, info.sha512, "Wrong primary digest");
    }
    sums.push(info.sha256 + "  " + name);
  }
  return sums.join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , tag, platform] = process.argv;
  checkVersion(tag, ".");
  if (platform) {
    const folder = "release/desktop";
    const sums = await checkArtifacts(tag, folder, platform);
    writeFileSync(join(folder, platform + ".sha256"), sums);
  }
  console.log("Validated", tag, platform ?? "package and lockfile");
}

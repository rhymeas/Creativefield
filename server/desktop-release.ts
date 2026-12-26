import {createHash} from "node:crypto";
import {parse} from "yaml";
import {z} from "zod";
import {
  CHECKSUMS, REPO, STABLE_TAG, desktopFiles, releaseAsset,
  type DesktopRelease, type DownloadStatus,
} from "../src/desktop-release";

export function githubApiHeaders(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const token = env.GITHUB_TOKEN?.trim() || env.GH_TOKEN?.trim();
  return {
    accept: "application/vnd.github+json",
    "user-agent": "CreativeField-update-check",
    ...(token ? {authorization: `Bearer ${token}`} : {}),
  };
}

export function latestRelease(signal: AbortSignal) {
  return fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: githubApiHeaders(),
    signal,
  });
}

const published = z.object({
  tag_name: z.string().regex(STABLE_TAG),
  draft: z.literal(false),
  prerelease: z.literal(false),
  assets: z.array(z.object({
    name: z.string(),
    size: z.number().int().positive(),
    digest: z.string().nullable().optional(),
    state: z.string(),
  })),
});

const feed = z.object({
  version: z.string(),
  path: z.string(),
  files: z.array(z.object({url: z.string(), size: z.number()})),
});

/** Read only the small metadata files. The release job checks the actual binaries.
 * Never forward request headers or follow a download URL supplied by the visitor. */
export async function readDesktopRelease(): Promise<DesktopRelease> {
  const signal = AbortSignal.timeout(8000);
  const response = await latestRelease(signal);
  if (!response.ok) throw new Error("Release unavailable");
  return verifyDesktopRelease(await response.json(), signal);
}

export async function verifyDesktopRelease(record: unknown, signal: AbortSignal): Promise<DesktopRelease> {
  const {tag_name: tag, assets} = published.parse(record);
  if (tag === "v0.0.0") throw new Error("Reserved helper version");
  const names = desktopFiles(tag);
  function asset(name: string) {
    const found = assets.filter(a => a.name === name);
    const file = found[0];
    if (found.length !== 1 || file.state !== "uploaded" || !file.digest?.match(/^sha256:[a-f0-9]{64}$/)) {
      throw new Error("Incomplete release");
    }
    return {size: file.size, hash: file.digest.slice(7)};
  }

  async function metadata(name: string) {
    const {size, hash} = asset(name);
    if (size > 64 * 1024) throw new Error("Unexpected release metadata size");
    const result = await fetch(releaseAsset(tag, name), {signal});
    if (!result.ok) throw new Error("Missing release metadata");
    const data = Buffer.from(await result.arrayBuffer());
    if (data.length !== size || createHash("sha256").update(data).digest("hex") !== hash) {
      throw new Error("Release metadata changed");
    }
    return data.toString("utf8");
  }

  const [sums, windows, mac] = await Promise.all(
    [CHECKSUMS, "latest.yml", "latest-mac.yml"].map(metadata),
  );
  const checksums = new Map<string, string>();
  for (const line of sums.trimEnd().split(/\r?\n/)) {
    const match = /^([a-f0-9]{64}) [ *](.+)$/.exec(line);
    if (!match || checksums.has(match[2])) throw new Error("Invalid checksum list");
    checksums.set(match[2], match[1]);
  }
  function checkedSize(name: string) {
    const {size, hash} = asset(name);
    if (checksums.get(name) !== hash) throw new Error("Checksum disagreement");
    return size;
  }
  function checkFeed(text: string, expected: string[]) {
    const info = feed.parse(parse(text));
    if (info.version !== tag.slice(1) || info.path !== expected[0] ||
        info.files.length !== expected.length ||
        !expected.every(name => info.files.some(f => f.url === name && f.size === checkedSize(name)))) {
      throw new Error("Update feed disagrees with the release");
    }
  }
  checkFeed(windows, [names.windows]);
  checkFeed(mac, [names.macUpdate, names.mac]);
  return {tag, sizes: {
    windows: checkedSize(names.windows), windowsPortable: checkedSize(names.windowsPortable),
    mac: checkedSize(names.mac), macPortable: checkedSize(names.macPortable),
    macUpdate: checkedSize(names.macUpdate),
  }};
}

/** One refresh per server, even when several guests open Downloads together.
 * Preserve a previously verified version on failure and retry sooner than on success. */
export function downloadStatus(load = readDesktopRelease, now = Date.now) {
  const read = cachedMetadata(load, now);
  return async (): Promise<DownloadStatus> => {
    const {data, stale} = await read();
    return {release: data, stale};
  };
}

export function cachedMetadata<T>(load: () => Promise<T>, now = Date.now, ttlMs = 5 * 60_000) {
  type Snapshot = {data: T | null; stale: boolean};
  let status: Snapshot = {data: null, stale: false};
  let refreshAt = 0;
  let pending: Promise<Snapshot> | undefined;
  return async () => {
    if (now() < refreshAt) return status;
    pending ??= load().then(data => {
      refreshAt = now() + ttlMs;
      return status = {data, stale: false};
    }).catch(() => {
      refreshAt = now() + 60_000;
      return status = {data: status.data, stale: status.data !== null};
    }).finally(() => { pending = undefined; });
    return pending;
  };
}

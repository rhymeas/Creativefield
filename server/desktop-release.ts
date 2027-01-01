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

/** A newer release that exists but is not complete or does not agree with itself. Visitors keep the download they had;
 *  the sentence goes to the log and to the operator's Overview. */
export class RefusedRelease extends Error {
  constructor(tag: string, why: "missing" | "does not match", files: string[]) {
    super(`Release ${tag} is not shown: ${why} ${files.join(", ")}`);
  }
}
let refused: string | undefined;
export const refusedRelease = () => refused;

/** Read only the small metadata files. The release job checks the actual binaries.
 * Never forward request headers or follow a download URL supplied by the visitor. */
export async function readDesktopRelease(): Promise<DesktopRelease> {
  const signal = AbortSignal.timeout(8000);
  const response = await latestRelease(signal);
  if (!response.ok) throw new Error("Release unavailable");
  try {
    const release = await verifyDesktopRelease(await response.json(), signal);
    refused = undefined;
    return release;
  } catch (error) {
    if (error instanceof RefusedRelease) {
      if (refused !== error.message) console.warn(`[desktop-release] ${error.message}`);
      refused = error.message;
    }
    throw error;
  }
}

export async function verifyDesktopRelease(record: unknown, signal: AbortSignal): Promise<DesktopRelease> {
  const {tag_name: tag, assets} = published.parse(record);
  if (tag === "v0.0.0") throw new Error("Reserved helper version");
  const names = desktopFiles(tag);
  function uploaded(name: string) {
    const found = assets.filter(a => a.name === name);
    const file = found[0];
    return found.length === 1 && file.state === "uploaded" && file.digest?.match(/^sha256:[a-f0-9]{64}$/)
      ? {size: file.size, hash: file.digest.slice(7)} : undefined;
  }
  const missing = [...Object.values(names), CHECKSUMS, "latest.yml", "latest-mac.yml"].filter(name => !uploaded(name));
  if (missing.length) throw new RefusedRelease(tag, "missing", missing);
  const asset = (name: string) => uploaded(name)!;
  const differs = (...files: string[]) => new RefusedRelease(tag, "does not match", files);

  async function metadata(name: string) {
    const {size, hash} = asset(name);
    if (size > 64 * 1024) throw new Error("Unexpected release metadata size");
    const result = await fetch(releaseAsset(tag, name), {signal});
    if (!result.ok) throw new Error("Missing release metadata");
    const data = Buffer.from(await result.arrayBuffer());
    if (data.length !== size || createHash("sha256").update(data).digest("hex") !== hash) {
      throw differs(name);
    }
    return data.toString("utf8");
  }

  const [sums, windows, mac] = await Promise.all(
    [CHECKSUMS, "latest.yml", "latest-mac.yml"].map(metadata),
  );
  const checksums = new Map<string, string>();
  for (const line of sums.trimEnd().split(/\r?\n/)) {
    const match = /^([a-f0-9]{64}) [ *](.+)$/.exec(line);
    if (!match || checksums.has(match[2])) throw differs(CHECKSUMS);
    checksums.set(match[2], match[1]);
  }
  const unlisted = Object.values(names).filter(name => checksums.get(name) !== asset(name).hash);
  if (unlisted.length) throw differs(...unlisted);
  const checkedSize = (name: string) => asset(name).size;
  function checkFeed(feedName: string, text: string, expected: string[]) {
    const info = feed.parse(parse(text));
    if (info.version !== tag.slice(1) || info.path !== expected[0] ||
        info.files.length !== expected.length ||
        !expected.every(name => info.files.some(f => f.url === name && f.size === checkedSize(name)))) {
      throw differs(feedName);
    }
  }
  checkFeed("latest.yml", windows, [names.windows]);
  checkFeed("latest-mac.yml", mac, [names.macUpdate, names.mac]);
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

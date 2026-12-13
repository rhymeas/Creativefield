import type {FastifyInstance} from "fastify";
import {z} from "zod";
import {archiveChannel, CHECKSUMS, desktopFiles, REPO, type Archive} from "../src/desktop-release";
import {cachedMetadata, verifyDesktopRelease} from "./desktop-release";

const release = z.object({
  tag_name: z.string().max(80),
  published_at: z.string().datetime(),
  draft: z.literal(false),
  prerelease: z.boolean(),
  assets: z.array(z.object({name: z.string()})),
});

// The list is cheap. Verify the three metadata files only for a selected version.
// Nothing from a visitor is interpolated into an upstream URL.
export function archiveIndex(input: unknown, more = false) {
  const entries: Archive["entries"] = [];
  const records = new Map<string, unknown>();
  for (const source of z.array(z.unknown()).max(100).parse(input)) {
    const parsed = release.safeParse(source);
    if (!parsed.success) continue;
    const {tag_name: tag, published_at: date, assets, prerelease} = parsed.data;
    const channel = archiveChannel(tag);
    if (!channel || prerelease !== (channel === "experimental") || records.has(tag)) continue;
    records.set(tag, source);
    const names = new Set(assets.map(file => file.name));
    const installers = channel === "stable" && [
      CHECKSUMS, "latest.yml", "latest-mac.yml", ...Object.values(desktopFiles(tag)),
    ].every(name => names.has(name));
    entries.push({tag, date, installers});
  }
  entries.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  return {list: {entries, more}, records};
}

async function loadArchive() {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100`, {
    headers: {accept: "application/vnd.github+json", "user-agent": "CreativeField-update-check"},
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error("Archive unavailable");
  const index = archiveIndex(await res.json(), !!res.headers.get("link")?.includes('rel="next"'));
  const verified = new Map<string, ReturnType<typeof check>>();
  function check(tag: string) {
    return cachedMetadata(() => verifyDesktopRelease(index.records.get(tag), AbortSignal.timeout(8000)));
  }
  return {
    list: index.list,
    async details(tag: string) {
      if (!index.list.entries.some(item => item.tag === tag && item.installers)) return null;
      const read = verified.get(tag) ?? check(tag);
      verified.set(tag, read);
      return (await read()).data;
    },
  };
}

export function archiveRoutes(app: FastifyInstance) {
  const read = cachedMetadata(loadArchive);
  app.get("/api/v1/desktop-releases", async (_, reply) => {
    const {data, stale} = await read();
    return data ? {...data.list, stale} : reply.code(503).send();
  });
  app.get<{Params: {tag: string}}>("/api/v1/desktop-releases/:tag", async ({params}, reply) => {
    const {data, stale} = await read();
    const result = await data?.details(params.tag);
    return result ? {release: result, stale} : reply.code(503).send();
  });
}

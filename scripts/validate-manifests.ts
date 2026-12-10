// Checks what a release installs before anything is built (release.yml job 1; also `npm run validate:manifests`).
//   - engine/engine-manifest.json and engine/model-catalog.json match their schemas (server/engine/manifest.ts)
//   - every workflow a starter pack names exists
//   - every model in native-workflows/model-sources.json has an https address, a size and a SHA-256
//   - with --check-urls: every model address answers (HEAD request; a sign-in wall counts as reachable)
import { existsSync, readFileSync } from "node:fs";
import { loadEngineManifest, loadModelCatalog } from "../server/engine/manifest";

const problems: string[] = [];
const engine = loadEngineManifest();
console.log(`engine ${engine.engine}: ComfyUI ${engine.comfyui.tag}, ${engine.nodes.length} node packs, Python ${engine.python}`);

if (existsSync(new URL("../engine/model-catalog.json", import.meta.url))) {
  const catalog = loadModelCatalog();
  for (const pack of catalog.packs)
    for (const [tier, workflows] of Object.entries(pack.workflows))
      for (const id of workflows ?? [])
        if (!existsSync(new URL(`../native-workflows/${id}/manifest.json`, import.meta.url))) problems.push(`Starter pack ${pack.id}, tier ${tier}: workflow ${id} does not exist.`);
  console.log(`model catalogue: ${catalog.packs.length} starter packs`);
} else console.log("model catalogue: not present yet");

type Source = { url?: string; bytes?: number; sha256?: string };
const sources = JSON.parse(readFileSync(new URL("../native-workflows/model-sources.json", import.meta.url), "utf8")) as { models: Record<string, Source> };
const models = Object.entries(sources.models);
for (const [name, source] of models) {
  if (!source.url?.startsWith("https://")) problems.push(`${name}: no https address.`);
  if (!Number.isInteger(source.bytes) || (source.bytes ?? 0) <= 0) problems.push(`${name}: no size.`);
  if (!/^[0-9a-f]{64}$/.test(source.sha256 ?? "")) problems.push(`${name}: no SHA-256.`);
}
console.log(`models: ${models.length} entries`);

if (process.argv.includes("--check-urls")) {
  const queue = models.filter(([, source]) => source.url?.startsWith("https://"));
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next = queue.pop(); next; next = queue.pop()) {
      const [name, source] = next;
      try {
        const response = await fetch(source.url!, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(30_000) });
        // 401/403 is a model that needs the person's sign-in: the address exists.
        if (!response.ok && response.status !== 401 && response.status !== 403) problems.push(`${name}: address answers ${response.status}.`);
      } catch (error) { problems.push(`${name}: address did not answer (${(error as Error).message}).`); }
    }
  }));
  console.log("model addresses checked");
}

if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
console.log("manifests are valid");

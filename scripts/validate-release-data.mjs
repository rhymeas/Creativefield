// Job 1 of the release (release.yml, `npm run validate:release`): checks the data a version installs, before anything is built.
//   node --import tsx scripts/validate-release-data.mjs [--online] [--root <folder>]
// Offline checks (always):
//   - engine/engine-manifest.json matches its schema (server/engine/manifest.ts) and every pin is a full 40-character commit
//   - engine/model-catalog.json matches its schema
//   - every tool a starter pack names has native-workflows/<id>/manifest.json
//   - every model file those tools need is in native-workflows/model-sources.json with an https address,
//     a size above zero and a 64-character SHA-256
// With --online: one HEAD request per model address (redirects followed, 6 at a time, 20 s each).
//   A sign-in wall (401/403) counts as reachable. HF_TOKEN, when set, is sent to huggingface.co only.
// Exit 1 with a plain list on any finding. The check function is exported for tests.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(file, findings, label) {
  try { return JSON.parse(readFileSync(file, "utf8")); }
  catch (error) { findings.push(`${label}: cannot be read (${error.message}).`); return undefined; }
}

/** Every model file name a tool manifest asks for (requirements of kind "model", wherever they sit in the file). */
export function modelNamesOf(manifest) {
  const names = new Set();
  const walk = (value) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") {
      if (value.kind === "model" && typeof value.name === "string") names.add(value.name);
      Object.values(value).forEach(walk);
    }
  };
  walk(manifest);
  return [...names];
}

/** Offline check of the release data under `root`. Returns the list of findings (empty = fine) and the model sources. */
export async function checkReleaseData(root = defaultRoot) {
  const findings = [];
  const at = (...parts) => path.join(root, ...parts);

  // Engine manifest: schema when it can be loaded, plus the pin rules in plain form.
  const engine = readJson(at("engine", "engine-manifest.json"), findings, "engine/engine-manifest.json");
  let schemas;
  try { schemas = await import(pathToFileURL(path.join(defaultRoot, "server", "engine", "manifest.ts")).href); }
  catch { schemas = undefined; }
  if (!schemas) findings.push("Schema check skipped: server/engine/manifest.ts could not be loaded (run with `node --import tsx`).");
  if (engine) {
    if (schemas) {
      const parsed = schemas.engineManifestSchema.safeParse(engine);
      if (!parsed.success) for (const issue of parsed.error.issues) findings.push(`engine manifest: ${issue.path.join(".") || "(root)"}: ${issue.message}`);
    }
    if (!HEX40.test(engine.comfyui?.commit ?? "")) findings.push("engine manifest: ComfyUI is not pinned to a full 40-character commit.");
    for (const node of engine.nodes ?? []) if (!HEX40.test(node.commit ?? "")) findings.push(`engine manifest: node pack ${node.name} is not pinned to a full 40-character commit.`);
    for (const [target, hash] of Object.entries(engine.uvSha256 ?? {})) if (!HEX64.test(hash)) findings.push(`engine manifest: uv hash for ${target} is not a 64-character SHA-256.`);
  }

  const catalog = readJson(at("engine", "model-catalog.json"), findings, "engine/model-catalog.json");
  if (catalog && schemas) {
    const parsed = schemas.modelCatalogSchema.safeParse(catalog);
    if (!parsed.success) for (const issue of parsed.error.issues) findings.push(`model catalogue: ${issue.path.join(".") || "(root)"}: ${issue.message}`);
  }

  const sourcesFile = readJson(at("native-workflows", "model-sources.json"), findings, "native-workflows/model-sources.json");
  const sources = sourcesFile?.models ?? {};

  // Tools of the starter packs, and the model files they need.
  const toolPacks = new Map();
  for (const pack of catalog?.packs ?? [])
    for (const [tier, ids] of Object.entries(pack.workflows ?? {}))
      for (const id of ids ?? []) {
        const where = `${pack.id}/${tier}`;
        toolPacks.set(id, [...(toolPacks.get(id) ?? []), where]);
      }
  const modelUsers = new Map();
  for (const [id, where] of toolPacks) {
    const file = at("native-workflows", id, "manifest.json");
    if (!existsSync(file)) { findings.push(`Tool ${id} (starter pack ${where.join(", ")}): native-workflows/${id}/manifest.json does not exist.`); continue; }
    const manifest = readJson(file, findings, `native-workflows/${id}/manifest.json`);
    for (const name of manifest ? modelNamesOf(manifest) : []) modelUsers.set(name, [...(modelUsers.get(name) ?? []), id]);
  }
  for (const [name, users] of modelUsers) {
    const source = sources[name];
    const who = `needed by ${users.join(", ")}`;
    if (!source) { findings.push(`Model ${name} (${who}): not in native-workflows/model-sources.json.`); continue; }
    checkSource(name, source, findings);
  }
  // Every entry of the sources file must be complete, used by a starter pack or not.
  for (const [name, source] of Object.entries(sources)) if (!modelUsers.has(name)) checkSource(name, source, findings);

  return { findings: [...new Set(findings)], sources, toolCount: toolPacks.size, modelCount: modelUsers.size };
}

function checkSource(name, source, findings) {
  if (typeof source.url !== "string" || !source.url.startsWith("https://")) findings.push(`Model ${name}: no https address.`);
  if (!Number.isInteger(source.bytes) || source.bytes <= 0) findings.push(`Model ${name}: no size (bytes).`);
  if ((source.mirrors ?? []).some((url) => !/^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\//.test(url))) findings.push(`Model ${name}: a mirror is not pinned to a revision.`);
  if (source.mirrors && !source.license?.url) findings.push(`Model ${name}: a mirror without the model's licence.`);
  if (!HEX64.test(source.sha256 ?? "")) findings.push(`Model ${name}: no 64-character SHA-256.`);
}

/** HEAD request per model address, `limit` at a time. Returns findings for addresses that do not answer. */
export async function checkAddresses(sources, { limit = 6, timeoutMs = 20_000, fetchImpl = fetch } = {}) {
  const findings = [];
  const queue = Object.entries(sources).flatMap(([name, source]) => [[name, source], ...(source.mirrors ?? []).map((url) => [name, { ...source, url }])]).filter(([, source]) => typeof source.url === "string" && source.url.startsWith("https://"));
  await Promise.all(Array.from({ length: limit }, async () => {
    for (let next = queue.pop(); next; next = queue.pop()) {
      const [name, source] = next;
      const headers = {};
      if (process.env.HF_TOKEN && new URL(source.url).hostname === "huggingface.co") headers.Authorization = `Bearer ${process.env.HF_TOKEN}`;
      try {
        // Redirects are followed by hand so the token never leaves huggingface.co.
        let url = source.url, response;
        for (let hop = 0; hop < 8; hop++) {
          const host = new URL(url).hostname;
          response = await fetchImpl(url, { method: "HEAD", redirect: "manual", headers: host === "huggingface.co" ? headers : {}, signal: AbortSignal.timeout(timeoutMs) });
          const location = response.headers.get("location");
          if (response.status >= 300 && response.status < 400 && location) { url = new URL(location, url).href; continue; }
          break;
        }
        if (!response.ok && response.status !== 401 && response.status !== 403) findings.push(`Model ${name}: address answers ${response.status} (${source.url}).`);
      } catch (error) { findings.push(`Model ${name}: address did not answer (${error.message}) (${source.url}).`); }
    }
  }));
  return findings;
}

async function main() {
  const args = process.argv.slice(2);
  const rootAt = args.indexOf("--root");
  const root = rootAt >= 0 ? path.resolve(args[rootAt + 1]) : defaultRoot;
  const { findings, sources, toolCount, modelCount } = await checkReleaseData(root);
  console.log(`release data: ${toolCount} tools in starter packs, ${modelCount} model files needed, ${Object.keys(sources).length} model sources`);
  if (args.includes("--online")) {
    const unreachable = await checkAddresses(sources);
    console.log(`model addresses: ${Object.keys(sources).length - unreachable.length} of ${Object.keys(sources).length} answer`);
    findings.push(...unreachable);
  }
  if (findings.length) {
    console.error(`${findings.length} finding${findings.length === 1 ? "" : "s"}:\n` + findings.map((line) => `  - ${line}`).join("\n"));
    process.exit(1);
  }
  console.log("release data is valid");
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await main();

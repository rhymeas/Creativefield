/* Compiles every local native pack with fixed invocations and writes one hash per case, so a refactor can prove
   that no compiled graph changed. Usage: npx tsx scripts/compile-snapshot.mts <out.json> (run from the project root).: run it before and after a change to compile or a graph builder; no hash may change unless the change is meant to. */
import {readFileSync, readdirSync, writeFileSync, existsSync} from "node:fs";
import {createHash} from "node:crypto";

const root = process.cwd().replaceAll("\\", "/");
const {compileLocal} = await import(`file:///${root}/src/capabilities/compile.ts`);

const sorted = (value: unknown): unknown => Array.isArray(value) ? value.map(sorted)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value as object).sort().map(k => [k, sorted((value as Record<string, unknown>)[k])])) : value;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(sorted(value))).digest("hex").slice(0, 16);

const out: Record<string, string> = {};
for (const dir of readdirSync(`${root}/native-workflows`, {withFileTypes: true})) {
  if (!dir.isDirectory()) continue;
  const base = `${root}/native-workflows/${dir.name}`;
  if (!existsSync(`${base}/manifest.json`) || !existsSync(`${base}/template.api.json`)) continue;
  const manifest = JSON.parse(readFileSync(`${base}/manifest.json`, "utf8").replace(/^\uFEFF/, ""));
  const template = JSON.parse(readFileSync(`${base}/template.api.json`, "utf8").replace(/^\uFEFF/, ""));
  for (const route of manifest.routes ?? []) {
    if (route.execution !== "local_comfy") continue;
    const allInputs: Record<string, string> = {};
    for (const port of manifest.inputs ?? []) allInputs[port.id] = port.type === "image" ? `comfyfield-${port.id}.png` : port.type === "video" ? `comfyfield-${port.id}.mp4` : port.type === "audio" ? `comfyfield-${port.id}.wav` : `comfyfield-${port.id}.bin`;
    const required: Record<string, string> = {};
    for (const port of manifest.inputs ?? []) if (port.required !== false && !port.optional) required[port.id] = allInputs[port.id];
    const quality = (manifest.controls ?? []).find((c: {id: string}) => c.id === "quality");
    const qualities: unknown[] = quality?.options?.length ? quality.options.map((o: unknown) => typeof o === "object" && o ? (o as {value: unknown}).value ?? (o as {id: unknown}).id : o) : [undefined];
    const audio = manifest.audioPolicies?.[0] ?? "mute";
    const inputSets: Array<[string, Record<string, string>]> = [["required", required], ["all", allInputs]];
    for (const [setName, inputs] of inputSets) for (const q of qualities) {
      const key = `${manifest.id}|${route.id}|${setName}|q=${String(q)}`;
      const invocation = {capabilityId: manifest.id, version: manifest.version, routeId: route.id, inputs, controls: {...(q === undefined ? {} : {quality: q}), prompt: "A woman walks along the pier", seed: 7}, audioPolicy: audio};
      try { out[key] = hash(compileLocal({manifest, template}, invocation, {allowExperimental: true})); }
      catch (error) { out[key] = `error: ${(error as Error).message.slice(0, 120)}`; }
    }
  }
}
writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
console.log(`${Object.keys(out).length} cases, ${Object.values(out).filter(v => v.startsWith("error")).length} errors`);

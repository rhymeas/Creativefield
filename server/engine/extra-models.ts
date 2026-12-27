/* The engine's second models folder (paths.ts `extraModelRoot`): ComfyUI's own `--extra-model-paths-config`. The
   engine reads both folders and lists both in /internal/folder_paths, so the drive logic (install-place.ts) and the
   inventory see them; `is_default` puts new files in the second one. */
import {existsSync, mkdirSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import path from "node:path";
import {enginePlace, extraModelRoot} from "../paths";

const configFile = (root: string) => path.join(root, "extra_model_paths.yaml");

export const extraModelArgs = (root: string): string[] =>
  existsSync(configFile(root)) ? ["--extra-model-paths-config", configFile(root)] : [];

/** Written at each engine install: every folder ComfyUI ships with, plus those the first models folder has. */
export function writeExtraModels(root: string, models: string, shipped: string[]) {
  const extra = extraModelRoot(), reads = enginePlace().reads ?? {};
  if (!extra && !Object.keys(reads).length) { rmSync(configFile(root), {force: true}); return; }
  const there = existsSync(models) ? readdirSync(models, {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => entry.name) : [];
  const folders = [...new Set([...shipped, ...there])].sort();
  for (const folder of extra ? folders : []) mkdirSync(path.join(extra!, folder), {recursive: true});
  mkdirSync(root, {recursive: true});
  /* A JSON string is a valid YAML string: backslashes and spaces survive. */
  /* The second section only reads: the models of the person's own ComfyUI are used where they are. */
  writeFileSync(configFile(root), [
    ...(extra ? [`creativefield:`, `  base_path: ${JSON.stringify(extra)}`, `  is_default: true`, ...folders.map(folder => `  ${JSON.stringify(folder)}: ${JSON.stringify(folder)}`)] : []),
    ...(Object.keys(reads).length ? [`found:`, ...Object.entries(reads).map(([key, list]) => `  ${JSON.stringify(key)}: ${JSON.stringify(list.join("\n"))}`)] : []),
    ""].join("\n"));
}

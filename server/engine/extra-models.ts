/* The engine's second models folder (paths.ts `extraModelRoot`): ComfyUI's own `--extra-model-paths-config`. The
   engine reads both folders and lists both in /internal/folder_paths, so the drive logic (install-place.ts) and the
   inventory see them; `is_default` puts new files in the second one. */
import {existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from "node:fs";
import path from "node:path";
import {isMap, isScalar, isSeq, parse, parseAllDocuments, Parser} from "yaml";
import {enginePlace, engineRoot, extraModelRoot, localCommand, localPath, localWord, modelRoot} from "../paths";

const configFile = (root: string) => path.join(root, "extra_model_paths.yaml");

export function extraModelArgs(root: string): string[] {
  const file = configFile(root);
  return existsSync(file) ? ["--extra-model-paths-config", file] : [];
}

const FLAG = "--extra-model-paths-config";
/** Every model list a command names, as ComfyUI's argument reader takes them: each flag (also shortened), `=value`, and
 *  every following word up to the next option. */
function listed(args: readonly string[]) {
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const [name, ...value] = args[i].split("=");
    if (name.length < 4 || !FLAG.startsWith(name)) continue;
    if (value.length) files.push(value.join("="));
    else while (args[i + 1] !== undefined && !args[i + 1].startsWith("-")) files.push(args[++i]);
  }
  return files;
}

/** Where Python's YAML reader (ComfyUI) ends a line or skips a mark and ours does not: a lone CR, U+0085, U+2028,
 *  U+2029, a byte order mark anywhere but at the very start. */
const READ_OTHERWISE = /\r(?!\n)|[\u0085\u2028\u2029\ufeff]/;

/** A node written plainly: no tag, no anchor. An alias is none of the kinds asked for below. */
const plain = (node: unknown) => !!node && !(node as {tag?: string}).tag && !(node as {anchor?: string}).anchor;
const empty = (node: unknown) => node === null || plain(node) && isScalar(node) && node.value === null;
const word = (node: unknown) => plain(node) && isScalar(node) && typeof node.value === "string" ? node.value : undefined;

/** The entries of a plain map: every key a string, once, and never "<<" (it joins maps). Else undefined. */
function entries(node: unknown): [string, unknown][] | undefined {
  if (!plain(node) || !isMap(node)) return undefined;
  const found = new Map<string, unknown>();
  for (const {key, value} of node.items) {
    const name = word(key);
    if (name === undefined || name === "<<" || found.has(name)) return undefined;
    found.set(name, value);
  }
  return [...found];
}

/** What a section's key may hold: a local folder, several (one per line, or a list), or nothing. */
function localValue(key: string, node: unknown): boolean {
  if (empty(node)) return true;
  if (key === "is_default") return plain(node) && isScalar(node);
  const folders = plain(node) && isSeq(node) ? node.items.map(word) : [word(node)];
  /* ComfyUI fills %NAME% and $NAME into base_path: what that becomes is not known here. */
  return folders.every(folder => folder !== undefined && !(key === "base_path" && /[%$]/.test(folder)) && folder.split("\n").every(localWord));
}

/** A list this app did not write: true only when it is the plain subset both readers read alike (one document of maps
 *  with string keys) and every folder in every section is a local one. Nothing is collapsed on the way: the written
 *  entries themselves are checked. */
function onlyLocal(file: string) {
  try {
    const text = readFileSync(file, "utf8").replace(/^\ufeff/, "");
    if (READ_OTHERWISE.test(text) || [...new Parser().parse(text)].some(token => token.type === "directive")) return false;
    const documents = [...parseAllDocuments(text, {version: "1.1"})];
    if (documents.length > 1 || documents.some(found => found.errors.length || found.warnings.length)) return false;
    const contents = documents[0]?.contents ?? null;
    return empty(contents) || !!entries(contents)?.every(([, section]) => empty(section)
      || !!entries(section)?.every(([key, value]) => localValue(key, value)));
  } catch { return false; }
}

/** A start this app refuses; its message is for the person. */
export class LaunchRefused extends Error {}
export const REFUSED_LIST = "CreativeField did not start ComfyUI: its model folder list uses a folder CreativeField cannot check, or is written in a way it cannot read. Start ComfyUI yourself.";

export const UNWRITABLE_LIST = "CreativeField cannot write ComfyUI's model folder list (is extra_model_paths.yaml read-only?), so it left ComfyUI as it is.";
const ownList = () => path.resolve(configFile(engineRoot()));

/** The app's own list is written again before each start, from the folders that count today: an older file may name
 *  a network share. Written whole or not at all, and only when it changes. */
export function refreshModelList(args: readonly string[], cwd: string) {
  const own = ownList();
  if (!listed(args).some(file => localWord(file) && path.resolve(cwd, file) === own) || !existsSync(own)) return;
  let folders: string[] = [];
  try { folders = Object.keys(parse(readFileSync(own, "utf8"))?.creativefield ?? {}).filter(key => /^[\w-]+$/.test(key) && key !== "base_path" && key !== "is_default"); }
  catch { /* unreadable: written again all the same */ }
  const text = modelList(folders, modelRoot()), part = `${own}.part`;
  try {
    if (readFileSync(own, "utf8") === text) return;
    writeFileSync(part, text);
    renameSync(part, own);
  } catch {
    rmSync(part, {force: true});
    throw new LaunchRefused(UNWRITABLE_LIST);
  }
}

/** Why ComfyUI must not be started by itself with these arguments, or undefined. `script`: its main.py, beside which
 *  ComfyUI reads a list without being told. */
export function refusedModelList(args: readonly string[], cwd: string, script?: string): string | undefined {
  refreshModelList(args, cwd);
  const own = ownList(), beside = script && localWord(script) ? path.resolve(cwd, path.dirname(script), "extra_model_paths.yaml") : undefined;
  for (const named of [...listed(args), ...(beside && existsSync(beside) ? [beside] : [])]) {
    if (!localWord(named)) return REFUSED_LIST;
    const file = path.resolve(cwd, named);
    if (!localPath(file) || !existsSync(file) || file !== own && !onlyLocal(file)) return REFUSED_LIST;
  }
  return undefined;
}

/** The one gate before this server starts a ComfyUI, whatever the way (test/comfy-launch-guard.test.ts). Throws
 *  LaunchRefused with the reason. `words`: the program and what was stored or read from outside (arguments the app made
 *  at this moment are left out), each checked by paths.ts localCommand; else `refusal`. `list`: the arguments, folder and
 *  main.py it runs with, so every model list it would read is checked too; `listRefusal`: said for such a list where
 *  REFUSED_LIST would not be true (ComfyUI keeps running at a restart). */
export function checkedLaunch({words, refusal, list, listRefusal}: {words: readonly string[]; refusal: string; list?: {args: readonly string[]; cwd: string; script?: string}; listRefusal?: string}) {
  if (!localCommand(words)) throw new LaunchRefused(refusal);
  const refused = list && refusedModelList(list.args, list.cwd, list.script);
  if (refused) throw new LaunchRefused(listRefusal ?? refused);
}

/** The given folders and those the first models folder has. */
const everyFolder = (shipped: string[], models: string) => [...new Set([...shipped,
  ...(existsSync(models) ? readdirSync(models, {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => entry.name) : [])])].sort();

/** The list's text. A JSON string is a valid YAML string: backslashes and spaces survive. "{}": a list with nothing in
 *  it (ComfyUI cannot read an empty file). */
function modelList(shipped: string[], models: string) {
  const extra = extraModelRoot(), reads = enginePlace().reads ?? {}, folders = everyFolder(shipped, models);
  /* The second section only reads: the models of the person's own ComfyUI are used where they are. */
  const lines = [
    ...(extra ? [`creativefield:`, `  base_path: ${JSON.stringify(extra)}`, `  is_default: true`, ...folders.map(folder => `  ${JSON.stringify(folder)}: ${JSON.stringify(folder)}`)] : []),
    ...(Object.keys(reads).length ? [`found:`, ...Object.entries(reads).map(([key, list]) => `  ${JSON.stringify(key)}: ${JSON.stringify(list.join("\n"))}`)] : [])];
  return [...(lines.length ? lines : ["{}"]), ""].join("\n");
}

/** Written at each engine install: every folder ComfyUI ships with, plus those the first models folder has. */
export function writeExtraModels(root: string, models: string, shipped: string[]) {
  const extra = extraModelRoot(), reads = enginePlace().reads ?? {};
  if (!extra && !Object.keys(reads).length) { rmSync(configFile(root), {force: true}); return; }
  for (const folder of extra ? everyFolder(shipped, models) : []) mkdirSync(path.join(extra!, folder), {recursive: true});
  mkdirSync(root, {recursive: true});
  writeFileSync(configFile(root), modelList(shipped, models));
}

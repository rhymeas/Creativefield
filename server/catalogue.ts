import { access, readdir, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { buildCatalogue } from "../src/capabilities/catalogue";
import { validateCapability } from "../src/capabilities/validate";
import {posePreviewWorkflow} from "./pose-preview-workflow";
import {allowLocalPackClasses} from "../src/capabilities/policy";
import {isEngineId} from "../src/capabilities/engines";
import {withLadderSizes} from "../src/capabilities/video-tiers";
import {routerBundles} from './providers/comfy-router';
import {dreaminaBundles} from './dreamina-catalogue';
import type { ApiGraph } from "../src/workflow/build";
import type {CapabilityBundle} from "../src/capabilities/types";
import type { EnhanceManifest, Manifest } from "../src/workflow/manifest";

/** Where the packs are read from. The defaults are the folders in this repository. */
type CatalogueRoots = { pipelines?: URL; native?: URL; /** Extra folders of native packs that only this computer has. */local?: URL[];
  /** The pack under trial (CREATIVEFIELD_IMAGE_TRIAL by default); an empty string turns the trial off. */trial?: string; log?: (message: string) => void; onInvalidNative?: (id:string,reason:string)=>void };

/** Folders of packs one computer adds without changing the repository (CREATIVEFIELD_LOCAL_WORKFLOWS, separated like PATH),
 *  for example a local test route. Missing folders are skipped. */
export function localWorkflowRoots(env: NodeJS.ProcessEnv = process.env): URL[] {
  return (env.CREATIVEFIELD_LOCAL_WORKFLOWS ?? "").split(process.platform === "win32" ? ";" : ":").map(part => part.trim()).filter(Boolean).map(part => pathToFileURL(`${part.replace(/[\\/]+$/, "")}/`));
}

/** The pack id CREATIVEFIELD_IMAGE_TRIAL names, or undefined when it is not set. */
/** The trial packs named in CREATIVEFIELD_IMAGE_TRIAL: one id or a comma list (for example a model's create and edit
 *  packs together, "ideogram46-create,ideogram46-edit"). */
export const imageTrialId = (env: NodeJS.ProcessEnv = process.env): string | undefined => env.CREATIVEFIELD_IMAGE_TRIAL?.trim() || undefined;
const trialIds = (value: string | undefined): string[] => [...new Set((value ?? "").split(",").map(id => id.trim()).filter(Boolean))];

/** Marks the trial packs (`manifest.trial`), so the task router puts them first in every task they qualify for
 *  (src/capabilities/tasks.ts `taskPacks`). They may come from a CREATIVEFIELD_LOCAL_WORKFLOWS folder. Without a trial
 *  id, the catalogue is returned unchanged; an id no pack has is said in the log and skipped. */
export function markTrialPack(bundles: CapabilityBundle[], trialId: string | undefined, log: (message: string) => void = message => console.info(message)): CapabilityBundle[] {
  const ids = trialIds(trialId);
  if (!ids.length) return bundles;
  const known = ids.filter(id => bundles.some(bundle => bundle.manifest.id === id));
  for (const id of ids.filter(id => !known.includes(id))) log(`CREATIVEFIELD_IMAGE_TRIAL names ${id}, which is not in the catalogue: no trial`);
  if (!known.length) return bundles;
  log(`Trial: ${known.join(", ")} ${known.length > 1 ? "are" : "is"} tried first in the tasks ${known.length > 1 ? "they qualify" : "it qualifies"} for (CREATIVEFIELD_IMAGE_TRIAL)`);
  return bundles.map(bundle => known.includes(bundle.manifest.id) ? { ...bundle, manifest: { ...bundle.manifest, trial: true, trialOrder: known.indexOf(bundle.manifest.id) } } as CapabilityBundle : bundle);
}

const exists = (url: URL) => access(url).then(() => true, () => false);
const readJson = async (url: URL) => JSON.parse(await readFile(url, "utf8"));
const asFolder = (url: URL) => url.href.endsWith("/") ? url : new URL(`${url.href}/`);

/** The manifest of a pack that sits one folder deeper than the loader reads, if there is one. */
async function nestedPack(dir: URL) {
  const children = (await readdir(dir, { withFileTypes: true })).filter(x => x.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
  for (const child of children) {
    const url = new URL(`${child.name}/manifest.json`, dir);
    if (await exists(url)) return { name: child.name, manifest: await readJson(url) };
  }
  return null;
}

/**
 * One native folder: its manifest and template, or null when it is skipped.
 * A skip always says why in the log. A folder that carries a pack declaration the
 * loader cannot use stops startup instead, so a pack never leaves the catalogue quietly.
 */
async function nativePack(name: string, dir: URL, log: (message: string) => void) {
  const manifestUrl = new URL("manifest.json", dir), templateUrl = new URL("template.api.json", dir);
  const [hasManifest, hasTemplate] = await Promise.all([exists(manifestUrl), exists(templateUrl)]);
  if (hasManifest && hasTemplate) return { manifest: withLadderSizes(await readJson(manifestUrl)), template: await readJson(templateUrl) };
  if (hasManifest || hasTemplate) throw new Error(`Incomplete native workflow ${name}: ${hasManifest ? "manifest.json without template.api.json" : "template.api.json without manifest.json"}`);
  const nested = await nestedPack(dir);
  if (!nested) {
    log(`Skipping native-workflows/${name}: no manifest.json or template.api.json`);
    return null;
  }
  if (nested.manifest.comfyuiGraph === false) {
    /* An app that runs without ComfyUI (for example Ad Studio) is expected here: no startup line, which
       people read as an error (GitHub issue #1). */
    return null;
  }
  const declared = ["kind", "runtime"].filter(key => typeof nested.manifest[key] === "string").map(key => `${key} ${nested.manifest[key]}`);
  throw new Error(`native-workflows/${name} holds ${nested.name}/manifest.json${declared.length ? ` (${declared.join(", ")})` : ""} but no template.api.json, so that pack never reaches the catalogue. Move it to native-workflows/${nested.name}/ with its template, or set "comfyuiGraph": false if it does not run on ComfyUI.`);
}

export async function loadServerCatalogue(options: CatalogueRoots = {}) {
  const log = options.log ?? ((message: string) => console.info(message));
  const providers: Array<{manifest: Manifest | EnhanceManifest; template: ApiGraph; pipeline: string}> = [];
  const root = asFolder(options.pipelines ?? new URL("../pipelines/", import.meta.url));
  for (const pipeline of (await readdir(root, { withFileTypes: true })).filter(x => x.isDirectory())) {
    const dir = new URL(`${pipeline.name}/`, root);
    for (const folder of (await readdir(dir, { withFileTypes: true })).filter(x => x.isDirectory())) {
      const url = new URL(`${folder.name}/`, dir);
      providers.push({ pipeline: pipeline.name, manifest: JSON.parse(await readFile(new URL("manifest.json", url), "utf8")), template: JSON.parse(await readFile(new URL("template.api.json", url), "utf8")) });
    }
  }
  const catalogue = buildCatalogue(providers);
  const nativeBundles=new Set<unknown>();
  const nativeRoot = asFolder(options.native ?? new URL("../native-workflows/", import.meta.url));
  const roots=[nativeRoot];
  for(const extra of (options.local ?? localWorkflowRoots()).map(asFolder)){
    if(await exists(extra))roots.push(extra);else log(`Skipping local workflow folder ${extra.pathname}: it does not exist`);
  }
  for(const root of roots)for(const folder of (await readdir(root,{withFileTypes:true})).filter(x=>x.isDirectory())){
    let native:Awaited<ReturnType<typeof nativePack>>;
    try{native=await nativePack(folder.name, new URL(`${folder.name}/`, root), log);}
    catch(error){if(!options.onInvalidNative)throw error;options.onInvalidNative(folder.name,(error as Error).message);continue;}
    if (!native) continue;
    if (native.manifest?.graphBuilder === "moss_cascade_v1") {
      const legacy=(process.env.COMFYFIELD_MOSS_LEGACY??"").split(",").map(key=>key.trim());
      if(legacy.includes("all")||legacy.includes(native.manifest.inputs.length?"edit":"text"))continue;
    }
    if(!native.manifest||typeof native.manifest.id!=="string"||!native.manifest.id.trim()){
      const message=`Invalid capability identity in native-workflows/${folder.name}`;
      if(!options.onInvalidNative)throw new Error(message);
      options.onInvalidNative(folder.name,message);continue;
    }
    if(root!==nativeRoot)allowLocalPackClasses(native.manifest.id,native.manifest.routes.flatMap((route:{requirements?:Array<{kind:string;name:string}>})=>(route.requirements??[]).filter(q=>q.kind==="node").map(q=>q.name)));
    const existing=catalogue.findIndex(bundle=>bundle.manifest.id===native.manifest.id);
    if(existing<0){catalogue.push(native);nativeBundles.add(native);}
    else {
      const placeholder=catalogue[existing];
      if(placeholder.template||placeholder.manifest.routes.some(route=>route.implementation!=="planned")){
        const message=`Duplicate capability ${native.manifest.id}`;
        if(!options.onInvalidNative)throw new Error(message);
        options.onInvalidNative(native.manifest.id,message);continue;
      }
      catalogue[existing]=native;
      nativeBundles.add(native);
    }
  }
  catalogue.push(...Array.from({length:6},(_,i)=>posePreviewWorkflow(i+1)));
  catalogue.push(...routerBundles,...dreaminaBundles());
  const seen=new Set<string>();
  const invalid=new Set<unknown>();
  for (const bundle of catalogue) {
    if(seen.has(bundle.manifest.id))throw new Error(`Duplicate capability ${bundle.manifest.id}`);
    seen.add(bundle.manifest.id);
    const errors = validateCapability(bundle);
    if (errors.length) {
      const message=`Invalid capability ${bundle.manifest.id}: ${errors.join("; ")}`;
      if(!options.onInvalidNative||!nativeBundles.has(bundle))throw new Error(message);
      options.onInvalidNative(bundle.manifest.id,message);invalid.add(bundle);
    }
  }
  return markTrialPack(catalogue.filter(bundle=>!invalid.has(bundle)),options.trial??imageTrialId(),log);
}

/** A video-making pack reaches the app only when it names an engine this app runs (src/capabilities/engines.ts):
 *  today HyperFlow H3 Flash and pi-H3. The local H3, Wan, SCAIL and imported video workflows name none and stay out.
 *  Finishing/utility packs (category enhance, 3d) stay: upscale, trim, join, interpolation ( step 2). */
export function retireVideoPacksWithoutEngine(bundles: CapabilityBundle[]): CapabilityBundle[] {
  return bundles.filter(bundle => {
    const manifest = bundle.manifest;
    if (!manifest.outputs.some(output => output.type === "video")) return true;
    if (manifest.category === "enhance" || manifest.category === "3d") return true;
    return isEngineId(manifest.engine);
  });
}

/* ComfyUI lists every file it finds, also a 142-byte sign-in answer saved under a model's name (issue 2, section 3).
   For a ComfyUI on this computer the known model files are looked at once per check, and one that cannot be the model
   is left out, so its tool shows Install instead of failing at the first run. */
import {comfyFolders, LOOPBACK_HOSTS, sources} from "./model-install";
import {withoutBroken} from "./model-files";
import {slimBytes, slimFiles, slimName} from "./slim-build";

// A Slim copy alone can satisfy a workflow. Its on-disk name is absent from
// the source catalogue, so include it in the same checks as the originals.
let sizes: Record<string, {bytes: number}> | undefined;
function inventorySizes() {
  if (sizes) return sizes;
  const known: Record<string, {bytes: number}> = {...sources.models};
  for (const [name, entry] of Object.entries(slimFiles())) {
    const bytes = slimBytes(entry);
    if (bytes) known[slimName(name, entry)] = {bytes};
  }
  return sizes = known;
}

export async function honestModels(origin: string, models: string[]) {
  if (!LOOPBACK_HOSTS.has(new URL(origin).hostname) || !models.length) return models;
  const folders = await comfyFolders(origin).catch(() => undefined);
  return folders ? withoutBroken(models, folders, inventorySizes()) : models;
}

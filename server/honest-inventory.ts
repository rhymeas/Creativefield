/* ComfyUI lists every file it finds, also a 142-byte sign-in answer saved under a model's name (issue 2, section 3).
   For a ComfyUI on this computer the known model files are looked at once per check, and one that cannot be the model
   is left out, so its tool shows Install instead of failing at the first run. */
import {comfyFolders, LOOPBACK_HOSTS, sources} from "./model-install";
import {withoutBroken} from "./model-files";

export async function honestModels(origin: string, models: string[]) {
  if (!LOOPBACK_HOSTS.has(new URL(origin).hostname) || !models.length) return models;
  const folders = await comfyFolders(origin).catch(() => undefined);
  return folders ? withoutBroken(models, folders, sources.models) : models;
}

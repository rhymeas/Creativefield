/* A ComfyUI on a network drive. Its folders there are never used (paths.ts localFolder), and Python names a mapped drive
   by its share name (\\server\share), so such a ComfyUI names no folder that counts. Nothing is mapped back to a drive letter: which
   letter a share has cannot be told reliably from here. The person is told the truth instead. Judged by the text of the
   path alone: no call touches it. */

/** \\host\share, //host/share and \\?\UNC\…; not a long or device path on a drive of this computer. */
export const networkPath = (value: unknown) => typeof value === "string" && /^[\\/]{2}(?!\?[\\/](?!UNC[\\/])|\.[\\/])/i.test(value);

export const NETWORK_COMFY = "This ComfyUI is on a network drive. CreativeField installs only on a drive of this computer, so nothing was installed. Move ComfyUI to this computer, then try again.";

type Folders = {network?: (key: string) => boolean};

/** Why there is no folder for a file of this kind. */
export const noFolder = (folders: Folders, kind: string, name: string) => folders.network?.(kind)
  ? `This ComfyUI keeps its ${kind} models on a network drive. CreativeField downloads only to a drive of this computer, so nothing was installed. Give ComfyUI a models folder on this computer, then try again.`
  : `ComfyUI has no ${kind} folder for ${name}.`;

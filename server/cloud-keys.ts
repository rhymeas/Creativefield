/* A visitor's own Comfy Cloud key. The key lives in that person's browser; every request from it
   carries the key in one header, and the server keeps it in memory only, for the workspace it came
   with, so runs that are still working can poll and download. Nothing here writes it to the
   database, a file or a log, and a restart forgets it until the browser's next request. The key
   from the environment (COMFY_CLOUD_API_KEY) stays the fallback for a server with its own key. */

import {comfyCloudKey} from "./config";

/** The header a browser sends its own key in. */
export const CLOUD_KEY_HEADER = "x-comfy-cloud-key";

/** Who entered that key. A browser another person used before never hands theirs to this one's workspace. */
export const CLOUD_KEY_OWNER_HEADER = "x-comfy-cloud-key-owner";

type Credential = {readonly key:string; used:number};
const browserKeys = new Map<string, Credential>();

/** A key as Comfy hands it out: one token, no spaces, of a sane length. */
export function plausibleCloudKey(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && value.length <= 512 && !/\s/.test(value);
}

export function rememberBrowserCloudKey(workspaceId: string, key: string) {
  const old=browserKeys.get(workspaceId);
  if(old?.key===key)old.used=Date.now();
  else browserKeys.set(workspaceId,{key,used:Date.now()});
}
export function forgetBrowserCloudKey(workspaceId: string) { browserKeys.delete(workspaceId); }
/** A new credential object on replacement lets SDK clients share the exact same lifetime. */
export function browserCredential(workspaceId:string|undefined){
  const entry=workspaceId?browserKeys.get(workspaceId):undefined;
  if(entry)entry.used=Date.now();
  return entry;
}
export function browserCloudKey(workspaceId: string | undefined): string | undefined {
  return browserCredential(workspaceId)?.key;
}

/** Linked members keep their workspace indefinitely. Only the idle, browser-restorable key expires. */
export async function forgetIdleKeys(before:number,busy:(ids:string[])=>Promise<Set<string>>){
  const candidates=[...browserKeys].filter(([,entry])=>entry.used<before);
  if(!candidates.length)return;
  const active=await busy(candidates.map(([id])=>id));
  for(const [id,entry] of candidates){
    if(!active.has(id)&&browserKeys.get(id)===entry&&entry.used<before)forgetBrowserCloudKey(id);
  }
}

/** A hosted try-out (GUEST_PER_BROWSER=1) never lends the server's own key to a guest. */
export const guestsOnly = () => process.env.GUEST_PER_BROWSER === "1";

/** A Router run that uses the visitor's browser key, not a stored provider credential, is pinned to revision 0 of this id. */
export const BROWSER_KEY_CONNECTION = "00000000-0000-0000-0000-000000000000";

/** On a hosted try-out a signed-in guest's own key also runs Comfy Router models, which bill the same Comfy credits. */
export function guestRouterKey(workspaceId: string | undefined): string | undefined {
  return guestsOnly() ? browserCloudKey(workspaceId) : undefined;
}

/** The key a workspace's cloud worker uses: the visitor's own, else (not on a hosted try-out) the server's. */
export function cloudKeyFor(workspaceId: string | undefined): string | undefined {
  return browserCloudKey(workspaceId) ?? (guestsOnly() ? undefined : comfyCloudKey());
}

/** What a person reads when this server has no Comfy Cloud key to send the run with. */
export const CLOUD_KEY_REASON = "Comfy Cloud needs its key on this server. Set COMFY_CLOUD_API_KEY or COMFY_CLOUD_API_KEY_FILE.";

/** What a hosted visitor reads when they have not signed in with their own Comfy Cloud key yet. */
export const CLOUD_GUEST_KEY_REASON = "Sign in with your Comfy API key in this browser to render on Comfy Cloud.";

/** Picks the visitor-facing message on hosted try-outs and the server-admin message everywhere else. */
export function missingCloudKeyReason(): string {
  return guestsOnly() ? CLOUD_GUEST_KEY_REASON : CLOUD_KEY_REASON;
}

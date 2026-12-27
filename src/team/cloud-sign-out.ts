/* "Sign out of Comfy": the key leaves this browser first, whatever the server then answers. */
import {storeCloudKey,workspacePath,type Call} from "./api";

export async function signOutOfComfy(call:Call,workspaceId:string,signedOut:()=>void){
  storeCloudKey("");signedOut();
  await call(workspacePath(workspaceId,"cloud-key"),"DELETE");
}

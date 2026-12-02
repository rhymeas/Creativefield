/** A run takes pictures of its own project only: a saved picture from another project (a saved style's or a saved
 *  material's) is copied into this one once per session and that copy is used. Shared by styles and materials. */
import {assetUrl,type Call} from "./api";
import {uploadAsset} from "./canvas/boards-api";

const copies=new Map<string,string>();
export async function assetHere(call:Call,workspaceId:string,projectId:string,asset:{id:string;projectId:string|null},name:string):Promise<string>{
  if(asset.projectId===projectId)return asset.id;
  const key=`${projectId}:${asset.id}`,known=copies.get(key);if(known)return known;
  const response=await fetch(assetUrl(workspaceId,asset.id),{credentials:"same-origin"});
  if(!response.ok)throw new Error(`The picture "${name}" could not be read.`);
  const blob=await response.blob(),made=await uploadAsset(call,workspaceId,projectId,new File([blob],`${name}.png`,{type:blob.type||"image/png"}));
  copies.set(key,made.id);return made.id;
}

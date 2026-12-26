/** What a FotoField link (#imageedit/layers/<id>) opens. The id is a picture of the Library or a saved layered
 *  document: the link then loads what its card under "Recent documents" loads (GitHub issue #2).
 *  The picture is tried first, so an ordinary link costs no extra request. A picture that does not load is asked for
 *  through the API, which also renews an expired local session, and then loaded once more. */
import {ApiError,workspacePath,type Call} from "../../team/api";

export async function openLinked({workspaceId,id,call,load,picture,document}:{
  workspaceId:string;id:string;call:Call;/** Loads the picture's pixels; rejects when it cannot. */load:()=>Promise<unknown>;
  picture:()=>unknown;document:(id:string)=>Promise<unknown>;
}):Promise<"picture"|"document">{
  try{await load();}
  catch{
    const missing=await call(workspacePath(workspaceId,`assets/${encodeURIComponent(id)}`)).then(()=>false,error=>error instanceof ApiError&&error.status===404);
    if(missing){await document(id);return "document";}
  }
  await picture();
  return "picture";
}

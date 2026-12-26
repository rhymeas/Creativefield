import {copyItems,isMedia,itemById,type Board,type Clip} from "./board";
import {writeImageToClipboard} from "./clipboard-image";

/** Copied items (one per tab): pasted only into a board of the same project, whose assets they use. */
export const CANVAS_CLIP_MIME="application/x-creativefield-canvas";
export const CANVAS_CLIP_PREFIX="creativefield-canvas:";
let clipboard:{projectId:string;clip:Clip;token:string}|null=null;

/** What this tab copied last, if it belongs to this project (and, given a token, to that copy). */
export function canvasClip(projectId:string,token?:string):Clip|undefined{
  return clipboard?.projectId===projectId&&(token===undefined||clipboard.token===token)?clipboard.clip:undefined;
}

/** Copy (Ctrl+C): kept for this tab and marked on the OS clipboard so later external copies win on Ctrl+V.
 *  For a single picture, also writes the real PNG bytes onto the OS clipboard so pasting outside Canvas works. */
export function copyBoardItems(board:Board,ids:readonly string[],projectId:string,imageUrl:(assetId:string)=>string,data?:DataTransfer|null){
  const token=crypto.randomUUID();
  clipboard={projectId,clip:copyItems(board,ids),token};
  if(data){data.setData(CANVAS_CLIP_MIME,token);data.setData("text/plain","");}
  const mark=()=>{if(!data)void navigator.clipboard?.writeText?.(`${CANVAS_CLIP_PREFIX}${token}`).catch(()=>{});};
  const one=ids.length===1?itemById(board,ids[0]):undefined;
  if(isMedia(one)&&one.kind==="image"){void writeImageToClipboard(imageUrl(one.assetId),token).then(ok=>{if(!ok)mark();});return;}
  mark();
}

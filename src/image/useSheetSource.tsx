/** The character-sheet question in the product: Canvas and Studio call `decide` when the person starts a
 *  sheet and render `dialog`. Photos the app did not make get the DS ChoiceDialog (rule 24: pick one of several);
 *  closing it does nothing. Rules and states: sheet-source.ts. */
import {useRef,useState,type ReactNode} from "react";
import {ChoiceDialog} from "../ds";
import {assetUrl,type Call} from "../team/api";
import {canvasToPngFile} from "./layer-decompose-dom";
import {photoSheetCanvas} from "./editor/reference-sheet";
import {SHEET_SOURCE_OPTIONS,SHEET_SOURCE_TITLE,rememberSource,sheetSourceFor,type SheetSource} from "./sheet-source";

export function useSheetSource({call,workspaceId}:{call:Call;workspaceId:string}):{decide:(assetIds:readonly string[],known?:readonly string[])=>Promise<SheetSource|null>;dialog:ReactNode}{
  const [asking,setAsking]=useState(false);
  const answer=useRef<((source:SheetSource|null)=>void)|null>(null);
  async function decide(assetIds:readonly string[],known:readonly string[]=[]):Promise<SheetSource|null>{
    const {source,photo}=await sheetSourceFor(call,workspaceId,assetIds,{known});
    if(source!=="ask")return source;
    answer.current?.(null);
    const picked=await new Promise<SheetSource|null>(resolve=>{answer.current=resolve;setAsking(true);});
    if(picked&&photo)rememberSource(photo,picked);
    return picked;
  }
  const finish=(source:SheetSource|null)=>{setAsking(false);const done=answer.current;answer.current=null;done?.(source);};
  const dialog=<ChoiceDialog open={asking} title={SHEET_SOURCE_TITLE} options={[...SHEET_SOURCE_OPTIONS]} onPick={finish} onClose={()=>finish(null)}/>;
  return {decide,dialog};
}

/** "Keep the photo as it is": the pictures laid on the sheet's grey backdrop, as a PNG file to upload. */
export async function photoSheetFile(workspaceId:string,assetIds:readonly string[]):Promise<File>{
  return canvasToPngFile(await photoSheetCanvas(assetIds.map(id=>assetUrl(workspaceId,id))),"character-sheet-photo.png");
}

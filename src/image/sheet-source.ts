/** Where a character sheet's picture comes from, and what the person chose for it (user 2026-12-07,: "ask if
 *  the user wants it or not so the user can decide"). The character-sheet method says a photographed real person is not
 *  redrawn by an image model, because the face can change. CreativeField cannot tell a real person's photo from any
 *  other upload, so for a picture it did not make itself it asks once:
 *    redraw -> the AI draws the person again as the three-panel sheet (cf-templates.js characterSheet)
 *    keep   -> the photo is laid on the sheet's grey backdrop as it is (editor/reference-sheet.ts photoSheetCanvas)
 *  A picture the app made (a run's output, or a crop or copy of one) is redrawn without asking, as before. The answer is
 *  remembered per picture on this computer, so the same photo is not asked about twice.
 *
 *  States per press: deciding (looking up where the picture came from) -> redraw | keep | asking -> redraw | keep |
 *  cancelled (dialog closed, nothing happens). */
import {workspacePath,type Asset,type Call} from "../team/api";

export type SheetSource="redraw"|"keep";
type AssetInfo=Pick<Asset,"parent_id"|"metadata">&{producer_run_id?:string|null};

export const SHEET_SOURCE_TITLE="Character sheet from a photo";
export const SHEET_SOURCE_OPTIONS:ReadonlyArray<{value:SheetSource;label:string;note:string}>=[
  {value:"redraw",label:"Redraw it as a sheet",note:"The AI draws this person again in three views on grey. A real person's face can change."},
  {value:"keep",label:"Keep the photo as it is",note:"The photo goes on the grey sheet backdrop unchanged. Nothing is redrawn."},
];

/** Did a run of this app make the file itself (not counting where it was copied from)? Pure. */
export function madeHere(asset:AssetInfo):boolean{
  const m=asset.metadata??{};
  return !!(asset.producer_run_id||m.generatedBy||m.generation||m.storyboardRenderId);
}

/** Did this app make the picture, or the picture it was cropped or copied from (up to three steps back)? An unreadable
 *  picture counts as not made here, so the person is asked rather than the photo silently redrawn. */
export async function appMade(call:Call,workspaceId:string,assetId:string,depth=0):Promise<boolean>{
  const asset=await call<AssetInfo>(workspacePath(workspaceId,`assets/${encodeURIComponent(assetId)}`)).catch(()=>undefined);
  if(!asset)return false;
  if(madeHere(asset))return true;
  return !!asset.parent_id&&depth<3&&appMade(call,workspaceId,asset.parent_id,depth+1);
}

const KEY="cf.sheet-source.";
/** The answer given for this picture before, if any. */
export function rememberedSource(assetId:string,store:Pick<Storage,"getItem">|undefined=globalThis.localStorage):SheetSource|undefined{
  try{const value=store?.getItem(KEY+assetId);return value==="redraw"||value==="keep"?value:undefined;}catch{return undefined;}
}
export function rememberSource(assetId:string,source:SheetSource,store:Pick<Storage,"setItem">|undefined=globalThis.localStorage){
  try{store?.setItem(KEY+assetId,source);}catch{/* private mode: it is asked again next time */}
}

/** What happens for these pictures without asking: "redraw" when the app made every one (or `known` says so), else the
 *  answer remembered for the first photo it did not make, or "ask"; `photo` is that picture, the one the answer is
 *  remembered for. */
export async function sheetSourceFor(call:Call,workspaceId:string,assetIds:readonly string[],{known=[] as readonly string[],store=globalThis.localStorage as Pick<Storage,"getItem">|undefined}={}):Promise<{source:SheetSource|"ask";photo?:string}>{
  for(const id of assetIds){
    if(known.includes(id)||await appMade(call,workspaceId,id))continue;
    return {source:rememberedSource(id,store)??"ask",photo:id};
  }
  return {source:"redraw"};
}

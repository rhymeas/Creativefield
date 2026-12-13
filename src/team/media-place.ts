/* "Open in Canvas" / "Open in chat" in the full view of any picture or clip (user 2026-12-07): jump straight to the
   board and project where the piece sits, the board opened on that piece. The server answers where it sits
   (server/boards.ts assetPlaces): the boards that hold it, newest first, then the chat or board whose run made it.
   A piece that sits nowhere offers nothing (rule 26). */
import {workspacePath,type Call} from "./api";
import {focusCanvasItem} from "./reference-return";
import {BoundedCache} from "../bounded-cache";

export type AssetPlace={kind:"board"|"chat";id:string;title:string;project_id:string;item_id?:string};
export type MediaPlace={kind:"board"|"chat";label:string;run:()=>void};

/* One answer per piece for a short while: every toolbar under a chat's pictures asks, and the full view asks again. */
const KEEP_MS=30_000;
const asked=new BoundedCache<string,{at:number;places:Promise<AssetPlace[]>}>(256);
function placesOf(call:Call,workspaceId:string,assetId:string,now=Date.now()):Promise<AssetPlace[]>{
  const key=`${workspaceId}/${assetId}`,hit=asked.get(key);
  if(hit&&now-hit.at<KEEP_MS)return hit.places;
  const places=call<AssetPlace[]>(workspacePath(workspaceId,`assets/${assetId}/places`)).catch(()=>[] as AssetPlace[]);
  asked.set(key,{at:now,places});
  return places;
}

/** The place to jump to: the first board that holds the piece, else where it was made. The chat the piece is
 *  already shown in (`here`) is not a place to go. */
export function pickPlace(places:readonly AssetPlace[],here?:string):AssetPlace|undefined{
  return places.find(place=>place.id!==here||place.kind==="board");
}

export function placeHash(place:AssetPlace){return place.kind==="board"?`canvas/${place.id}`:`chat/${place.id}`;}

/** Goes there: the piece's project becomes the open one, the board opens on the piece (or the chat opens). */
export function goToPlace(place:AssetPlace,onProject:(projectId:string)=>void){
  onProject(place.project_id);
  if(place.kind==="board"&&place.item_id)focusCanvasItem(place.id,place.item_id);
  const hash=placeHash(place);
  if(location.hash===`#${hash}`)dispatchEvent(new HashChangeEvent("hashchange"));   // already on that board: it re-centres
  else location.hash=hash;
}

/** The menu entry keeps one line: a long board name is cut at a word. */
export function placeName(title:string,max=20){
  const text=title.replace(/\s+/g," ").replace(/…$/,"").trim();
  if(text.length<=max)return text;
  const cut=text.slice(0,max),space=cut.lastIndexOf(" ");
  return `${(text[max]===" "||space<=max/2?cut:cut.slice(0,space)).replace(/[\s,.;:]+$/,"")}…`;
}

/** For the app's media tools (MediaToolSet.place). */
export function mediaPlace(options:{call:Call;workspaceId:string;assetId:string;here?:string;onProject:(projectId:string)=>void}){
  return async():Promise<MediaPlace|undefined>=>{
    const place=pickPlace(await placesOf(options.call,options.workspaceId,options.assetId),options.here);
    if(!place)return undefined;
    /* A board is named by the person ("Board 4"); a chat by its first prompt, which says little in one line. */
    return {kind:place.kind,label:place.kind==="board"?`Open in Canvas · ${placeName(place.title)}`:"Open in chat",run:()=>goToPlace(place,options.onProject)};
  };
}

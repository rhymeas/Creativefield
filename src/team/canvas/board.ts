import type {WorkbenchView} from "../../ds/workbench-view";

/** Canvas mode: the board document and every change to it, as pure functions.
 *  A board is laid out as a workbench: pictures, videos and 3D cards are items; a block (Create, Modify,
 *  New view, Extract, Make 3D, Animate, Iterate) is an item too, with wires from its inputs. Results land to the
 *  right of the block that made them, newest below, joined to it by a wire. No React, storage or network here. */

export type MediaKind="image"|"video"|"model";
export type ItemKind=MediaKind|"block"|"note"|"text"|"section"|"swatch";
export type BlockType="create"|"modify"|"style"|"view"|"variate"|"extract"|"swap"|"render"|"tryon"|"make3d"|"animate"|"extend"|"iterate"|"keyframes";

type Box={id:string;x:number;y:number;w:number;h:number;name?:string};
export type MediaItem=Box&{kind:MediaKind;assetId:string;/** The run that made it, when a block made it. */runId?:string;prompt?:string;
  /** Automatic 4K finishes the existing picture. Keep its draft for replay and provenance. */
  finish?:{runId:string;draftRun:string;draftAsset:string};
  /** The run's own result this picture had before an edit replaced it: a replayed run must not place it again. */editedFrom?:string;
  /** Runs sent from this picture itself (quick actions, Smart Dropper): their results land right of it. */runs?:string[];labels?:Record<string,string>;
  /** A 3D card's camera, projection, lens, zoom & lighting as last turned on the card: a picture block or pass export uses this view. */camera?:{azimuth:number;elevation:number;projection?:"perspective"|"orthographic";lens?:number;zoom?:number;lightAzimuth?:number;lightElevation?:number;lightPreset?:string};
  /** A clip's position where it was last stopped (seconds, user 2026-12-07): a picture block it is wired into takes that frame. */at?:number;
  /** Material drops made on this picture, by run id: enough to send one again at another texture scale. */drops?:Record<string,DropRecord>};
/** One material drop: the picture it changed (the picture or an earlier drop's result), the part, the material. */
export type DropRecord={source:string;part:string;mask:string;/** Sent, its stitched result not landed yet: a board opened now finishes it (drop-resume.ts,). */stitching?:boolean;/** Crisp part mask at the patch size for client-side seamless stitching. */partMask?:string;object?:string;material:string;scale:number;light?:string;
  /** A small part's crop (crop-stitch.ts): its box in the source and the cropped source the edit got; `mask` is the crop's. */crop?:{box:{x:number;y:number;w:number;h:number};source:string};
  /** The edit got no mask: only the part is stitched back (PreparedDrop.strict). */strict?:boolean};
export type BlockItem=Box&{kind:"block";block:BlockType;prompt:string;/** The block's own choices (tab, view, length…), by control id. */params:Record<string,string|number|boolean>;/** A model the person picked; otherwise the task's first ready one. */model?:string;/** Runs this block sent, oldest first. */runs:string[];/** A name for a run's result (Extract › Material: the material it shows), by run id. */labels?:Record<string,string>;
  /** Clips to join into one, in order (Key frames with 3-4 pictures, Continue): each part is a run id or "asset:<id>";
   *  steps are the join runs sent so far, step i joining everything up to part i+1. */chain?:{parts:string[];steps:string[]};
  /** Frozen when submitted. Never substitute another provider on reopen. */
  restores?:Record<string,{id:string;version:string;enlarge:boolean}>;
  /** Runs sent at Resolution 4K whose pictures still go through the upscaler (four-k.ts), by run id. */fourK?:string[];
  /** The runs of the last press, so its failures are counted and tried again together (block-alert.tsx). */press?:string[];
  /** Runs of the last press that were never sent. */notSent?:number};
/** A post-it: its words and its paper colour (DS NOTE_COLORS; yellow when unset). */
export type NoteItem=Box&{kind:"note";text:string;color?:"yellow"|"peach"|"mint"|"sky"|"paper"};
/** Free text on the board (key T): a title or a label, no paper behind it. */
export type TextItem=Box&{kind:"text";text:string};
export type SectionItem=Box&{kind:"section";name:string;/** A group (Ctrl+G): grey outline, folder chip; folded it shows as a small folder and hides what it holds. */group?:boolean;folded?:boolean};
export type SwatchItem=Box&{kind:"swatch";color:string};
export type Item=MediaItem|BlockItem|NoteItem|TextItem|SectionItem|SwatchItem;
export type Edge={id:string;from:string;to:string};
export type View=WorkbenchView;
export type Board={version:1;items:Item[];edges:Edge[];view?:View;/** Where a run's result lands when the person moved its placeholder (by run id); `w` when they resized it. */spots?:Record<string,{x:number;y:number;w?:number}>};

/** Up to four images go into one block, named @1 to @4 in its prompt. */
export const MAX_INPUTS=4;
export const GAP=48;
export const BLOCK_SIZE={w:248,h:300};
export const MEDIA_SIZE=320;

export const emptyBoard=():Board=>({version:1,items:[],edges:[]});
export const isMedia=(item:Item|undefined):item is MediaItem=>!!item&&(item.kind==="image"||item.kind==="video"||item.kind==="model");
export const isBlock=(item:Item|undefined):item is BlockItem=>item?.kind==="block";

type BoardIndex={byId:Map<string,Item>;incoming:Map<string,Edge[]>;outgoing:Map<string,Edge[]>};
const boardIndices=new WeakMap<Board,BoardIndex>();
function getIndex(board:Board):BoardIndex{
  let idx=boardIndices.get(board);
  if(idx)return idx;
  const byId=new Map<string,Item>();
  for(const item of board.items)byId.set(item.id,item);
  const incoming=new Map<string,Edge[]>(),outgoing=new Map<string,Edge[]>();
  for(const edge of board.edges){
    let inc=incoming.get(edge.to);if(!inc){inc=[];incoming.set(edge.to,inc);}
    inc.push(edge);
    let out=outgoing.get(edge.from);if(!out){out=[];outgoing.set(edge.from,out);}
    out.push(edge);
  }
  idx={byId,incoming,outgoing};
  boardIndices.set(board,idx);
  return idx;
}

export const itemById=(board:Board,id:string)=>getIndex(board).byId.get(id);

let counter=0;
/** A short id that is unique within a board (time + counter + random). */
export const newItemId=(prefix="i")=>`${prefix}${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2,6)}`;

/** A media item sized to its picture: the long side is `MEDIA_SIZE`, the shape is the picture's. */
export function mediaSize(aspect?:number){
  const ratio=aspect&&Number.isFinite(aspect)&&aspect>0?aspect:1;
  return ratio>=1?{w:MEDIA_SIZE,h:Math.round(MEDIA_SIZE/ratio)}:{w:Math.round(MEDIA_SIZE*ratio),h:MEDIA_SIZE};
}

export const addItems=(board:Board,items:Item[]):Board=>({...board,items:[...board.items,...items]});

export function moveItems(board:Board,ids:readonly string[],dx:number,dy:number):Board{
  if(!dx&&!dy)return board;
  const moving=new Set(ids);
  /* A section carries what lies inside it, like a frame. */
  for(const item of board.items)if(item.kind==="section"&&moving.has(item.id))for(const inner of inside(board,item))moving.add(inner.id);
  return {...board,items:board.items.map(item=>moving.has(item.id)?{...item,x:item.x+dx,y:item.y+dy}:item)};
}

export const updateItem=<T extends Item>(board:Board,id:string,change:Partial<T>):Board=>({...board,items:board.items.map(item=>item.id===id?{...item,...change} as Item:item)});

/** Removes items and every wire touching them. A removed section leaves its contents (Remove section). */
/** Moves a placeholder: the run's result will land at this spot. */
export const moveSpot=(board:Board,runId:string,x:number,y:number,w?:number):Board=>{
  const kept=w??board.spots?.[runId]?.w;
  return {...board,spots:{...board.spots,[runId]:{x:Math.round(x),y:Math.round(y),...(kept?{w:Math.round(kept)}:{})}}};
};
/** A result still being made is selected as "ghost:<run id>"; deleting it cancels that run. */
export const GHOST_PREFIX="ghost:";
export const ghostId=(runId:string)=>`${GHOST_PREFIX}${runId}`;
/** Split a selection into board items and the runs of selected placeholders. */
export function splitGhosts(ids:readonly string[]):{items:string[];runs:string[]}{
  return {items:ids.filter(id=>!id.startsWith(GHOST_PREFIX)),runs:ids.filter(id=>id.startsWith(GHOST_PREFIX)).map(id=>id.slice(GHOST_PREFIX.length))};
}
/** The board stops waiting for a run: it leaves every item's run list, and a keyframe film ("storyboard:<render>")
 *  leaves its Keyframes node's renders. Its placeholder disappears with it. */
/** The runs a press sent, on the block or picture that asked, with their names. `more` adds to the press before it
 *  (a turnaround's later pictures). */
export function addRuns(board:Board,ownerId:string,ids:readonly string[],labels:Record<string,string>={},{more=false,patch}:{more?:boolean;patch?:(item:BlockItem|MediaItem)=>object}={}):Board{
  const owner=board.items.find(item=>item.id===ownerId);
  if(!owner||owner.kind!=="block"&&owner.kind!=="image"&&owner.kind!=="video"&&owner.kind!=="model")return board;
  const next={...owner,runs:[...owner.runs??[],...ids],labels:{...owner.labels,...labels},
    ...(owner.kind==="block"?{press:[...(more?owner.press??[]:[]),...ids]}:{}),...(patch?.(owner as BlockItem|MediaItem)??{})} as Item;
  return {...board,items:board.items.map(item=>item.id===ownerId?next:item)};
}
export function forgetRun(board:Board,runId:string):Board{
  const render=runId.startsWith("storyboard:")?runId.slice("storyboard:".length):null;
  const spots=board.spots&&runId in board.spots?(()=>{const {[runId]:_gone,...rest}=board.spots;return Object.keys(rest).length?rest:undefined;})():board.spots;
  return {...board,items:board.items.map(item=>{
    if(render&&isBlock(item)&&item.block==="keyframes"){const renders=String(item.params.renders??"").split(",").filter(Boolean);
      return renders.includes(render)?{...item,params:{...item.params,renders:renders.filter(r=>r!==render).join(",")}}:item;}
    if(!render&&(isBlock(item)||isMedia(item))&&item.runs?.includes(runId))return {...item,runs:item.runs.filter(r=>r!==runId)};
    return item;
  }),...(spots?{spots}:{spots:undefined})};
}
export function removeItems(board:Board,ids:readonly string[]):Board{
  const gone=new Set(ids);
  const removedRuns=new Set<string>();
  for(const item of board.items)if(gone.has(item.id)&&isMedia(item)&&item.runId){
    removedRuns.add(item.runId);
    if(item.finish)removedRuns.add(item.finish.draftRun);
  }
  const items=board.items.filter(item=>!gone.has(item.id)).map(item=>{
    if(!removedRuns.size||(!isBlock(item)&&!isMedia(item))||!item.runs?.some(r=>removedRuns.has(r)))return item;
    return {...item,runs:item.runs.filter(r=>!removedRuns.has(r))};
  });
  return {...board,items,edges:board.edges.filter(edge=>!gone.has(edge.from)&&!gone.has(edge.to))};
}

/** A text the person left empty when they stopped editing it is removed: an empty one shows only its "Text" placeholder
 *  and is never meant to stay on the board. Notes are kept; an empty coloured note can be a placeholder on purpose. */
export function dropEmptyText(board:Board,id:string):Board{
  const item=itemById(board,id);
  return item?.kind==="text"&&!item.text.trim()?removeItems(board,[id]):board;
}

/** The media wired into a block, in wire order: the order of @1, @2… in its prompt. */
export function inputsOf(board:Board,blockId:string):MediaItem[]{
  const idx=getIndex(board),edges=idx.incoming.get(blockId);
  if(!edges)return [];
  const out:MediaItem[]=[];
  for(const edge of edges){const item=idx.byId.get(edge.from);if(isMedia(item))out.push(item);}
  return out;
}
/** What a block made, oldest first. */
export function resultsOf(board:Board,blockId:string):MediaItem[]{
  const idx=getIndex(board),edges=idx.outgoing.get(blockId);
  if(!edges)return [];
  const out:MediaItem[]=[];
  for(const edge of edges){const item=idx.byId.get(edge.to);if(isMedia(item))out.push(item);}
  return out;
}

/** Whether connecting `from` into `to` would close a directed cycle of any hop length. */
export function hasCyclePath(board:Board,from:string,to:string):boolean{
  if(from===to)return true;
  const idx=getIndex(board);
  const seen=new Set<string>([to]);
  const queue=[to];
  for(let q=0;q<queue.length;q++){
    const edges=idx.outgoing.get(queue[q]);
    if(!edges)continue;
    for(const edge of edges){
      if(edge.to===from)return true;
      if(!seen.has(edge.to)){seen.add(edge.to);queue.push(edge.to);}
    }
  }
  return false;
}

export type ConnectProblem="same"|"not-block"|"not-media"|"full"|"exists";
/** Why `from` cannot be wired into block `to`, or null when it can. */
export function connectProblem(board:Board,from:string,to:string):ConnectProblem|null{
  if(from===to)return "same";
  const idx=getIndex(board),source=idx.byId.get(from),target=idx.byId.get(to);
  if(!isBlock(target))return "not-block";
  if(!isMedia(source))return "not-media";
  const incoming=idx.incoming.get(to);
  if(incoming?.some(edge=>edge.from===from))return "exists";
  /* A result may go back into the block that made it (or any block before it) for another round (user 2026-12-14:
     "images not able to connect to node", a Create block's own results). Nothing walks the wires, so a loop is safe. */
  let mediaCount=0;
  if(incoming)for(const edge of incoming)if(isMedia(idx.byId.get(edge.from)))mediaCount++;
  if(mediaCount>=MAX_INPUTS)return "full";
  return null;
}
export function connect(board:Board,from:string,to:string,id=newItemId("e")):Board{
  return connectProblem(board,from,to)?board:{...board,edges:[...board.edges,{id,from,to}]};
}
export const disconnect=(board:Board,edgeId:string):Board=>({...board,edges:board.edges.filter(edge=>edge.id!==edgeId)});
/** Moves input `from` to position `to` among a block's inputs (drag the thumbnails to reorder). */
export function reorderInput(board:Board,blockId:string,from:number,to:number):Board{
  const mine=board.edges.filter(edge=>edge.to===blockId),others=board.edges.filter(edge=>edge.to!==blockId);
  if(from<0||from>=mine.length||to<0||to>=mine.length||from===to)return board;
  const next=[...mine],[moved]=next.splice(from,1);next.splice(to,0,moved);
  return {...board,edges:[...others,...next]};
}

/** A new block to the right of its inputs (or at `at`), wired to them. */
export function addBlock(board:Board,block:BlockItem["block"],inputs:readonly string[],at?:{x:number;y:number},prompt=""):{board:Board;id:string}{
  const sources=inputs.map(id=>itemById(board,id)).filter(isMedia).slice(0,MAX_INPUTS);
  const box=sources.length?bounds(sources):undefined;
  const position=at??(box?{x:box.x+box.w+GAP*2,y:box.y+box.h/2-BLOCK_SIZE.h/2}:{x:0,y:0});
  const id=newItemId("b");
  const item:BlockItem={id,kind:"block",block,prompt,params:{},runs:[],...free(board,{...position,...BLOCK_SIZE})};
  let next=addItems(board,[item]);
  for(const source of sources)next=connect(next,source.id,id);
  return {board:next,id};
}

/** Results sit in a grid at most four wide right next to what made them (`resultCell`). */
export const RESULTS_PER_ROW=4;
const RESULT_GAP=32;
const spotOverlaps=(board:Board,box:{x:number;y:number;w:number;h:number},ignoreId?:string)=>
  board.items.some(item=>item.kind!=="section"&&item.id!==ignoreId&&box.x<item.x+item.w&&item.x<box.x+box.w&&box.y<item.y+item.h&&item.y<box.y+box.h);
/** Places a drop beside its source picture (right first, left if right is occupied, else `resultSpot`). */
export function sideBySideSpot(board:Board,ownerId:string,size:{w:number;h:number}){
  const owner=itemById(board,ownerId);
  if(!owner)return free(board,{x:0,y:0,...size});
  const y=owner.y+owner.h/2-size.h/2;
  const right={x:owner.x+owner.w+RESULT_GAP,y,...size};
  if(!spotOverlaps(board,right,ownerId))return right;
  const left={x:owner.x-size.w-RESULT_GAP,y,...size};
  if(!spotOverlaps(board,left,ownerId))return left;
  return resultSpot(board,ownerId,size);
}
/** The cell of a block's n-th result (user 2026-12-14): two rows, filled two columns at a time, so 2 sit side by side,
 *  4 make a 2x2 block, 5 are 3 over 2, 6 are 3 over 3, up to 4 over 4; the 9th starts a new row of four, and so on.
 *  It depends only on n, so a new result never moves the earlier ones. */
export function resultCell(index:number):{col:number;row:number}{
  if(index<4)return {col:index%2,row:Math.floor(index/2)};
  if(index<8)return {col:2+Math.floor((index-4)/2),row:(index-4)%2};
  return {col:(index-8)%RESULTS_PER_ROW,row:2+Math.floor((index-8)/RESULTS_PER_ROW)};
}
/** Where a block's (or picture's) next result goes (user 2026-12-14: "wherever there is space as close to the input node
 *  it should land there, and the next ones aligned to it"). The results sit on one lattice anchored at the block, not
 *  at its first result: the cell is the new result's size, 32 apart, column 0 right of the block, row 0 centred on its
 *  middle. A first result the person moved away or scaled up therefore neither drags new ones after it nor spreads
 *  them by its own size (user 2026-12-14: "appear far away from the input node", "80% too much gap").
 *  The pattern (`resultCell`: 2 side by side, 2x2, 3 over 2 ...) is followed while its next free cell is at most three
 *  cells further than the nearest free cell of the lattice; otherwise the nearest free cell (the nearest gap) wins. */
export function resultSpot(board:Board,blockId:string,size:{w:number;h:number}){
  const owner=itemById(board,blockId);
  if(!owner)return free(board,{x:0,y:0,...size});
  const stepX=size.w+RESULT_GAP,stepY=size.h+RESULT_GAP;
  const origin={x:owner.x+owner.w+RESULT_GAP,y:owner.y+owner.h/2-size.h/2};
  const at=(col:number,row:number)=>({x:origin.x+col*stepX,y:origin.y+row*stepY,...size});
  /* Keeps half a gap to everything else; the owner counts, so nothing lands on it. */
  const open=(spot:{x:number;y:number;w:number;h:number})=>!spotOverlaps(board,{x:spot.x-RESULT_GAP/2+1,y:spot.y-RESULT_GAP/2+1,w:spot.w+RESULT_GAP-2,h:spot.h+RESULT_GAP-2});
  /* Distance from the block's out side (middle of its right edge) to the cell's nearest edge point. */
  const out={x:owner.x+owner.w,y:owner.y+owner.h/2};
  const far=(spot:{x:number;y:number})=>Math.hypot(Math.max(spot.x-out.x,out.x-(spot.x+size.w),0),Math.max(spot.y-out.y,out.y-(spot.y+size.h),0));
  let nearest:ReturnType<typeof at>|undefined,nearestDistance=Infinity;
  for(let ring=0;ring<=24;ring++){
    if(nearest&&(ring-1)*Math.min(stepX,stepY)>nearestDistance)break;
    for(let dc=-ring;dc<=ring;dc++)for(let dr=-ring;dr<=ring;dr++){
      if(Math.max(Math.abs(dc),Math.abs(dr))!==ring)continue;
      const spot=at(dc,dr),distance=far(spot);
      if(distance<nearestDistance&&open(spot)){nearest=spot;nearestDistance=distance;}
    }
  }
  if(!nearest)return free(board,at(0,0));
  for(let index=0;index<16;index++){
    const {col,row}=resultCell(index),spot=at(col,row);
    if(far(spot)>nearestDistance+3*Math.max(stepX,stepY))continue;
    if(open(spot))return spot;
  }
  return nearest;
}

/** Keeps one run's results in a row of their own (a model comparison,): the first free spot beside the owner
 *  wide enough for all of them becomes the run's spot, so each result lands right of the one before. */
export function reserveRow(board:Board,runId:string,ownerId:string,aspect:number,count:number):Board{
  if(board.spots?.[runId])return board;
  const size=mediaSize(aspect),first=resultSpot(board,ownerId,size),row={...first,w:count*size.w+(count-1)*RESULT_GAP};
  const spot=spotOverlaps(board,row,ownerId)?free(board,row,new Set([ownerId])):row;
  return moveSpot(board,runId,spot.x,spot.y);
}

/** The run results a board has not placed yet: one media item per output, beside the block that sent the run. */
/** `blockId`: the block or picture that sent the run. */
export type RunOutput={runId:string;blockId:string;assetId:string;kind:MediaKind;aspect?:number;size?:{w:number;h:number};prompt?:string;name?:string;replaces?:readonly string[]};
export function placeResults(board:Board,outputs:readonly RunOutput[]):Board{
  if(!outputs.length)return board;
  const seen=new Set<string>();
  for(const item of board.items)if(isMedia(item)&&item.runId){
    seen.add(`${item.runId}\0${item.assetId}`);if(item.editedFrom)seen.add(`${item.runId}\0${item.editedFrom}`);
    if(item.finish)seen.add(`${item.finish.draftRun}\0${item.finish.draftAsset}`);
  }
  let next=board;
  for(const output of outputs){
    const key=`${output.runId}\0${output.assetId}`;
    if(seen.has(key))continue;
    const owner=itemById(next,output.blockId);
    if(!isBlock(owner)&&!isMedia(owner))continue;
    if(isMedia(owner)&&owner.finish?.runId===output.runId){
      // The board also uses this function to lay out temporary pending cards.
      if(output.assetId.startsWith("pending-")||owner.assetId!==owner.finish.draftAsset)continue;
      next=updateItem<MediaItem>(next,owner.id,{assetId:output.assetId,runId:output.runId});
      continue;
    }
    if(output.replaces?.length){
      const superseded=new Set(output.replaces);
      const existing=next.items.find(item=>isMedia(item)&&item.runId===output.runId&&superseded.has(item.assetId));
      if(existing){
        seen.add(key);
        next=updateItem<MediaItem>(next,existing.id,{assetId:output.assetId});
        continue;
      }
    }
    seen.add(key);
    const natural=output.size??(output.kind==="model"?{w:MEDIA_SIZE,h:MEDIA_SIZE}:mediaSize(output.aspect)),moved=next.spots?.[output.runId],id=newItemId("r");
    /* A placeholder the person resized: the result keeps its own shape at that width. */
    const size=moved?.w?{w:moved.w,h:Math.round(moved.w*natural.h/natural.w)}:natural;
    /* A placeholder the person moved: the run's results land there, side by side. */
    const before=moved?next.items.filter(item=>isMedia(item)&&item.runId===output.runId).length:0;
    const spot=moved?{x:moved.x+before*(size.w+RESULT_GAP),y:moved.y,...size}:resultSpot(next,output.blockId,size);
    const item:MediaItem={id,kind:output.kind,assetId:output.assetId,runId:output.runId,prompt:output.prompt,...(output.name?{name:output.name}:{}),...spot};
    next={...addItems(next,[item]),edges:[...next.edges,{id:newItemId("e"),from:output.blockId,to:id}]};
  }
  return next;
}

/** Wraps items in a titled section (Shift+S). */
export function wrapSection(board:Board,ids:readonly string[],name="Section"):{board:Board;id:string}{
  const wanted=new Set(ids);
  const chosen=board.items.filter(item=>wanted.has(item.id));
  if(!chosen.length)return {board,id:""};
  const box=bounds(chosen),pad=GAP/2,id=newItemId("s");
  const section:SectionItem={id,kind:"section",name,x:box.x-pad,y:box.y-pad*2,w:box.w+pad*2,h:box.h+pad*3};
  /* Sections sit under their contents. */
  return {board:{...board,items:[section,...board.items]},id};
}
/** The order things are drawn in: sections always under everything else, each group in its saved order. Paste,
 *  Duplicate and Bring to front add at the top, so a section could land over its own contents and catch every press
 *  meant for them (user 2026-12-07: "sections seem to be locked"); drawing follows this, whatever the saved order. */
export function drawOrder<T extends {kind:string}>(items:readonly T[]):T[]{
  return [...items.filter(item=>item.kind==="section"),...items.filter(item=>item.kind!=="section")];
}
/** Groups the items (Ctrl+G): a section marked as a group, named "Group" until the person names it. */
export function groupItems(board:Board,ids:readonly string[],name="Group"):{board:Board;id:string}{
  const made=wrapSection(board,ids,name);
  return made.id?{board:updateItem<SectionItem>(made.board,made.id,{group:true}),id:made.id}:made;
}
/** A folded group shows as a small folder of this size at its corner; what it holds keeps its places. */
export const FOLDER_SIZE={w:200,h:150};
export const foldGroup=(board:Board,id:string,folded:boolean):Board=>updateItem<SectionItem>(board,id,{folded});
/** Items hidden in folded groups: not drawn, not picked, and their wires rest. */
export function hiddenInFolders(board:Board):Set<string>{
  const hidden=new Set<string>();
  for(const item of board.items)if(item.kind==="section"&&item.group&&item.folded)for(const inner of inside(board,item))hidden.add(inner.id);
  return hidden;
}
/** Items whose box lies inside a section. */
export function inside(board:Board,section:Item){
  return board.items.filter(item=>item.id!==section.id&&item.kind!=="section"&&item.x>=section.x&&item.y>=section.y&&item.x+item.w<=section.x+section.w&&item.y+item.h<=section.y+section.h);
}

/** The items in reading order as the person laid them out: rows are items whose boxes overlap vertically, each row
 *  read left to right (sorting by y alone scrambled rows whose items sat a few pixels apart). */
export function readingOrder<T extends Box>(items:readonly T[]):T[]{
  const rows:{top:number;bottom:number;items:T[]}[]=[];
  for(const item of [...items].sort((a,b)=>a.y-b.y||a.x-b.x)){
    const middle=item.y+item.h/2,row=rows.find(r=>middle>=r.top&&middle<=r.bottom);
    if(row){row.items.push(item);row.bottom=Math.max(row.bottom,item.y+item.h);}else rows.push({top:item.y,bottom:item.y+item.h,items:[item]});
  }
  return rows.flatMap(row=>row.items.sort((a,b)=>a.x-b.x));
}
/** Tidies items into a clean grid (Arrange): reading order kept, about as many columns as rows, each column as wide
 *  as its widest item and each row as tall as its tallest, every item centred in its cell, 32 apart. Sizes never change. */
export function arrange(board:Board,ids:readonly string[]):Board{
  const wanted=new Set(ids);
  const chosen=readingOrder(board.items.filter(item=>wanted.has(item.id)&&item.kind!=="section"));
  if(chosen.length<2)return board;
  const columns=Math.ceil(Math.sqrt(chosen.length)),rowCount=Math.ceil(chosen.length/columns),origin=bounds(chosen);
  const widths=new Array<number>(columns).fill(0),heights=new Array<number>(rowCount).fill(0);
  for(let i=0;i<chosen.length;i++){
    const c=i%columns,r=Math.floor(i/columns),item=chosen[i];
    if(item.w>widths[c])widths[c]=item.w;
    if(item.h>heights[r])heights[r]=item.h;
  }
  const colLeft=new Array<number>(columns),rowTop=new Array<number>(rowCount);
  let xCursor=origin.x;for(let c=0;c<columns;c++){colLeft[c]=xCursor;xCursor+=widths[c]+RESULT_GAP;}
  let yCursor=origin.y;for(let r=0;r<rowCount;r++){rowTop[r]=yCursor;yCursor+=heights[r]+RESULT_GAP;}
  const place=new Map<string,{x:number;y:number}>();
  for(let i=0;i<chosen.length;i++){
    const c=i%columns,r=Math.floor(i/columns),item=chosen[i];
    place.set(item.id,{x:Math.round(colLeft[c]+(widths[c]-item.w)/2),y:Math.round(rowTop[r]+(heights[r]-item.h)/2)});
  }
  return {...board,items:board.items.map(item=>place.has(item.id)?{...item,...place.get(item.id)}:item)};
}

/** Copies items offset down-right (Ctrl+D). */
export function duplicate(board:Board,ids:readonly string[]):{board:Board;ids:string[]}{
  const wanted=new Set(ids),map=new Map<string,string>();
  const copies=board.items.filter(item=>wanted.has(item.id)).map(item=>{
    const id=newItemId(item.id[0]);map.set(item.id,id);
    const cloned=structuredClone(item);
    return {...cloned,id,x:cloned.x+GAP,y:cloned.y+GAP,...(isBlock(cloned)?{runs:[]}:{})} as Item;
  });
  /* Wires among the copies are copied; a copied block also keeps the pictures wired into it (copy a block to try
     another model on the same inputs). */
  const wires=board.edges.filter(edge=>map.has(edge.to)&&(map.has(edge.from)||isBlock(itemById(board,edge.to))&&isMedia(itemById(board,edge.from))))
    .map(edge=>({id:newItemId("e"),from:map.get(edge.from)??edge.from,to:map.get(edge.to)!}));
  return {board:{...board,items:[...board.items,...copies],edges:[...board.edges,...wires]},ids:[...map.values()]};
}

/** Bring to front / send to back (] and [): items later in the list draw over earlier ones. */
export function reorder(board:Board,ids:readonly string[],to:"front"|"back"):Board{
  const wanted=new Set(ids);
  const moving=board.items.filter(item=>wanted.has(item.id)),rest=board.items.filter(item=>!wanted.has(item.id));
  return {...board,items:to==="front"?[...rest,...moving]:[...moving,...rest]};
}
/** What Copy keeps: the items and the wires among them (runs stay with the originals). */
export type Clip={items:Item[];edges:Board["edges"]};
export function copyItems(board:Board,ids:readonly string[]):Clip{
  const wanted=new Set(ids);
  return {items:board.items.filter(item=>wanted.has(item.id)).map(item=>structuredClone(item)),edges:board.edges.filter(edge=>wanted.has(edge.from)&&wanted.has(edge.to)).map(edge=>({...edge}))};
}
/** Paste: the copied items with new ids, their box's corner at `at`; blocks start without runs. */
export function pasteItems(board:Board,clip:Clip,at:{x:number;y:number}):{board:Board;ids:string[]}{
  const box=bounds(clip.items),map=new Map<string,string>();
  const items=clip.items.map(item=>{const id=newItemId(item.id[0]);map.set(item.id,id);return {...item,id,x:Math.round(at.x+item.x-box.x),y:Math.round(at.y+item.y-box.y),...(isBlock(item)?{runs:[]}:{})} as Item;});
  const edges=clip.edges.filter(edge=>map.has(edge.from)&&map.has(edge.to)).map(edge=>({id:newItemId("e"),from:map.get(edge.from)!,to:map.get(edge.to)!}));
  return {board:{...board,items:[...board.items,...items],edges:[...board.edges,...edges]},ids:[...map.values()]};
}

/** The box around items. */
export function bounds(items:readonly Pick<Item,"x"|"y"|"w"|"h">[]){
  if(!items.length)return {x:0,y:0,w:0,h:0};
  const x=Math.min(...items.map(i=>i.x)),y=Math.min(...items.map(i=>i.y));
  return {x,y,w:Math.max(...items.map(i=>i.x+i.w))-x,h:Math.max(...items.map(i=>i.y+i.h))-y};
}
const overlaps=(a:{x:number;y:number;w:number;h:number},b:{x:number;y:number;w:number;h:number})=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;
/** The first spot at or below `box` that overlaps nothing on the board (sections and `ignore` excepted). */
export function free(board:Board,box:{x:number;y:number;w:number;h:number},ignore=new Set<string>()){
  const others=board.items.filter(item=>item.kind!=="section"&&!ignore.has(item.id));
  let spot={...box};
  for(let tries=0;tries<200;tries++){
    /* Keep a gap to neighbours, not only no overlap. */
    const hit=others.find(item=>overlaps({x:spot.x-GAP/4,y:spot.y-GAP/4,w:spot.w+GAP/2,h:spot.h+GAP/2},item));
    if(!hit)return spot;
    spot={...spot,y:hit.y+hit.h+GAP/2};
  }
  return spot;
}

/** A block got taller (Segment rows, a longer prompt): it takes its new height, and what stood under it in the same
 *  columns moves down by the overlap, keeping its layout, so a grown block never covers its neighbour. */
export function growBlock(board:Board,id:string,h:number):Board{
  const block=itemById(board,id);
  if(!block||!(h>0))return board; /* a hidden block measures 0; the server refuses a board with h 0 */
  const resized=updateItem(board,id,{h});
  if(h<=block.h)return resized;
  const oldBottom=block.y+block.h,below=board.items.filter(item=>item.id!==id&&item.kind!=="section"&&item.y>=oldBottom-1&&item.x<block.x+block.w&&block.x<item.x+item.w);
  if(!below.length)return resized;
  const shift=block.y+h+GAP/2-Math.min(...below.map(item=>item.y));
  if(shift<=0)return resized;
  const moved=new Set(below.map(item=>item.id));
  return {...resized,items:resized.items.map(item=>moved.has(item.id)?{...item,y:item.y+shift}:item)};
}

export {clampZoom,fitView,toScreen,toWorld,zoomAt,MIN_ZOOM,MAX_ZOOM} from "../../ds/workbench-view";
/** Items whose box meets a world rectangle (marquee selection). */
export function within(board:Board,rect:{x:number;y:number;w:number;h:number}){
  const r={x:Math.min(rect.x,rect.x+rect.w),y:Math.min(rect.y,rect.y+rect.h),w:Math.abs(rect.w),h:Math.abs(rect.h)};
  return board.items.filter(item=>item.kind!=="section"&&overlaps(r,item)).map(item=>item.id);
}

/** Topmost item at a world point without forcing a DOM layout query. */
export function topItemAt(board:Board,at:{x:number;y:number},exceptId?:string,hidden?:ReadonlySet<string>):Item|undefined{
  for(let pass=0;pass<2;pass++){
    for(let i=board.items.length-1;i>=0;i--){
      const item=board.items[i];
      if(item.id===exceptId||hidden?.has(item.id))continue;
      if((pass===0&&item.kind==="section")||(pass===1&&item.kind!=="section"))continue;
      const w=item.kind==="section"&&item.group&&item.folded?FOLDER_SIZE.w:item.w;
      const h=item.kind==="section"&&item.group&&item.folded?FOLDER_SIZE.h:item.h;
      if(at.x>=item.x&&at.x<=item.x+w&&at.y>=item.y&&at.y<=item.y+h)return item;
    }
  }
  return undefined;
}

/** Extract › Color: one swatch per colour in a row right of the block, wired to it; earlier swatches are replaced. */
export function placeSwatches(board:Board,blockId:string,colors:readonly string[]):Board{
  const block=itemById(board,blockId);
  if(!isBlock(block))return board;
  const old=new Set(board.edges.filter(edge=>edge.from===blockId).map(edge=>edge.to).filter(id=>itemById(board,id)?.kind==="swatch"));
  let next=removeItems(board,[...old]);
  const size=72,start=resultSpot(next,blockId,{w:colors.length*(size+GAP/4),h:size+24});
  const swatches:SwatchItem[]=colors.map((color,index)=>({id:newItemId("w"),kind:"swatch",color,x:start.x+index*(size+GAP/4),y:start.y,w:size,h:size+24}));
  next=addItems(next,swatches);
  return {...next,edges:[...next.edges,...swatches.map(swatch=>({id:newItemId("e"),from:blockId,to:swatch.id}))]};
}

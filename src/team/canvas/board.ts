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
  /** Runs sent from this picture itself (quick actions, Smart Dropper): their results land right of it. */runs?:string[];labels?:Record<string,string>;
  /** A 3D card's camera, as last turned on the card: a picture block it is wired into gets this view. */camera?:{azimuth:number;elevation:number};
  /** Material drops made on this picture, by run id: enough to send one again at another texture scale. */drops?:Record<string,DropRecord>};
/** One material drop: the picture it changed (the picture or an earlier drop's result), the part, the material. */
export type DropRecord={source:string;part:string;mask:string;object?:string;material:string;scale:number;light?:string;
  /** A small part's crop (crop-stitch.ts): its box in the source and the cropped source the edit got; `mask` is the crop's. */crop?:{box:{x:number;y:number;w:number;h:number};source:string}};
export type BlockItem=Box&{kind:"block";block:BlockType;prompt:string;/** The block's own choices (tab, view, length…), by control id. */params:Record<string,string|number|boolean>;/** A model the person picked; otherwise the task's first ready one. */model?:string;/** Runs this block sent, oldest first. */runs:string[];/** A name for a run's result (Extract › Material: the material it shows), by run id. */labels?:Record<string,string>;
  /** Clips to join into one, in order (Key frames with 3-4 pictures, Continue): each part is a run id or "asset:<id>";
   *  steps are the join runs sent so far, step i joining everything up to part i+1. */chain?:{parts:string[];steps:string[]}};
/** A post-it: its words and its paper colour (DS NOTE_COLORS; yellow when unset). */
export type NoteItem=Box&{kind:"note";text:string;color?:"yellow"|"peach"|"mint"|"sky"|"paper"};
/** Free text on the board (key T): a title or a label, no paper behind it. */
export type TextItem=Box&{kind:"text";text:string};
export type SectionItem=Box&{kind:"section";name:string};
export type SwatchItem=Box&{kind:"swatch";color:string};
export type Item=MediaItem|BlockItem|NoteItem|TextItem|SectionItem|SwatchItem;
export type Edge={id:string;from:string;to:string};
export type View=WorkbenchView;
export type Board={version:1;items:Item[];edges:Edge[];view?:View};

/** Up to four images go into one block, named @1 to @4 in its prompt. */
export const MAX_INPUTS=4;
export const GAP=48;
export const BLOCK_SIZE={w:248,h:300};
export const MEDIA_SIZE=320;

export const emptyBoard=():Board=>({version:1,items:[],edges:[]});
export const isMedia=(item:Item|undefined):item is MediaItem=>!!item&&(item.kind==="image"||item.kind==="video"||item.kind==="model");
export const isBlock=(item:Item|undefined):item is BlockItem=>item?.kind==="block";
export const itemById=(board:Board,id:string)=>board.items.find(item=>item.id===id);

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
/** A result still being made is selected as "ghost:<run id>"; deleting it cancels that run. */
export const GHOST_PREFIX="ghost:";
export const ghostId=(runId:string)=>`${GHOST_PREFIX}${runId}`;
/** Split a selection into board items and the runs of selected placeholders. */
export function splitGhosts(ids:readonly string[]):{items:string[];runs:string[]}{
  return {items:ids.filter(id=>!id.startsWith(GHOST_PREFIX)),runs:ids.filter(id=>id.startsWith(GHOST_PREFIX)).map(id=>id.slice(GHOST_PREFIX.length))};
}
/** The board stops waiting for a run: it leaves every item's run list, and a keyframe film ("storyboard:<render>")
 *  leaves its Keyframes node's renders. Its placeholder disappears with it. */
export function forgetRun(board:Board,runId:string):Board{
  const render=runId.startsWith("storyboard:")?runId.slice("storyboard:".length):null;
  return {...board,items:board.items.map(item=>{
    if(render&&isBlock(item)&&item.block==="keyframes"){const renders=String(item.params.renders??"").split(",").filter(Boolean);
      return renders.includes(render)?{...item,params:{...item.params,renders:renders.filter(r=>r!==render).join(",")}}:item;}
    if(!render&&(isBlock(item)||isMedia(item))&&item.runs?.includes(runId))return {...item,runs:item.runs.filter(r=>r!==runId)};
    return item;
  })};
}
export function removeItems(board:Board,ids:readonly string[]):Board{
  const gone=new Set(ids);
  return {...board,items:board.items.filter(item=>!gone.has(item.id)),edges:board.edges.filter(edge=>!gone.has(edge.from)&&!gone.has(edge.to))};
}

/** The media wired into a block, in wire order: the order of @1, @2… in its prompt. */
export function inputsOf(board:Board,blockId:string):MediaItem[]{
  return board.edges.filter(edge=>edge.to===blockId).map(edge=>itemById(board,edge.from)).filter(isMedia);
}
/** What a block made, oldest first. */
export const resultsOf=(board:Board,blockId:string):MediaItem[]=>board.edges.filter(edge=>edge.from===blockId).map(edge=>itemById(board,edge.to)).filter(isMedia);

export type ConnectProblem="same"|"not-block"|"not-media"|"full"|"exists"|"loop";
/** Why `from` cannot be wired into block `to`, or null when it can. */
export function connectProblem(board:Board,from:string,to:string):ConnectProblem|null{
  if(from===to)return "same";
  const source=itemById(board,from),target=itemById(board,to);
  if(!isBlock(target))return "not-block";
  if(!isMedia(source))return "not-media";
  if(board.edges.some(edge=>edge.from===from&&edge.to===to))return "exists";
  if(resultsOf(board,to).some(item=>item.id===from))return "loop";
  if(inputsOf(board,to).length>=MAX_INPUTS)return "full";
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

/** Results sit in rows of four right next to what made them. */
export const RESULTS_PER_ROW=4;
const RESULT_GAP=32;
/** Where a block's (or picture's) next result goes: the next cell of its grid, rows of four to its right, top-aligned;
 *  running again adds the next take. A cell taken by something else falls back to the first free spot. */
export function resultSpot(board:Board,blockId:string,size:{w:number;h:number}){
  const owner=itemById(board,blockId);
  if(!owner)return free(board,{x:0,y:0,...size});
  const made=resultsOf(board,blockId),index=made.length,cell=made[0]??size;
  /* The first row is centred on the owner's middle, 32 from it, 32 between takes. */
  const spot={x:owner.x+owner.w+RESULT_GAP+(index%RESULTS_PER_ROW)*(cell.w+RESULT_GAP),y:owner.y+owner.h/2-cell.h/2+Math.floor(index/RESULTS_PER_ROW)*(cell.h+RESULT_GAP),...size};
  const taken=board.items.some(item=>item.kind!=="section"&&item.id!==blockId&&spot.x<item.x+item.w&&item.x<spot.x+spot.w&&spot.y<item.y+item.h&&item.y<spot.y+spot.h);
  return taken?free(board,spot,new Set([blockId])):spot;
}

/** The run results a board has not placed yet: one media item per output, beside the block that sent the run. */
/** `blockId`: the block or picture that sent the run. */
export type RunOutput={runId:string;blockId:string;assetId:string;kind:MediaKind;aspect?:number;prompt?:string;name?:string};
export function placeResults(board:Board,outputs:readonly RunOutput[]):Board{
  let next=board;
  for(const output of outputs){
    if(next.items.some(item=>isMedia(item)&&item.assetId===output.assetId&&item.runId===output.runId))continue;
    const owner=itemById(next,output.blockId);
    if(!isBlock(owner)&&!isMedia(owner))continue;
    const size=output.kind==="model"?{w:MEDIA_SIZE,h:MEDIA_SIZE}:mediaSize(output.aspect),spot=resultSpot(next,output.blockId,size),id=newItemId("r");
    const item:MediaItem={id,kind:output.kind,assetId:output.assetId,runId:output.runId,prompt:output.prompt,...(output.name?{name:output.name}:{}),...spot};
    next={...addItems(next,[item]),edges:[...next.edges,{id:newItemId("e"),from:output.blockId,to:id}]};
  }
  return next;
}

/** Wraps items in a titled section (Shift+S). */
export function wrapSection(board:Board,ids:readonly string[],name="Section"):{board:Board;id:string}{
  const chosen=board.items.filter(item=>ids.includes(item.id));
  if(!chosen.length)return {board,id:""};
  const box=bounds(chosen),pad=GAP/2,id=newItemId("s");
  const section:SectionItem={id,kind:"section",name,x:box.x-pad,y:box.y-pad*2,w:box.w+pad*2,h:box.h+pad*3};
  /* Sections sit under their contents. */
  return {board:{...board,items:[section,...board.items]},id};
}
/** Items whose box lies inside a section. */
export function inside(board:Board,section:Item){
  return board.items.filter(item=>item.id!==section.id&&item.kind!=="section"&&item.x>=section.x&&item.y>=section.y&&item.x+item.w<=section.x+section.w&&item.y+item.h<=section.y+section.h);
}

/** Lays items out in a grid in reading order (Arrange). */
export function arrange(board:Board,ids:readonly string[]):Board{
  const chosen=board.items.filter(item=>ids.includes(item.id)&&item.kind!=="section").sort((a,b)=>a.y-b.y||a.x-b.x);
  if(chosen.length<2)return board;
  const columns=Math.ceil(Math.sqrt(chosen.length)),cell={w:Math.max(...chosen.map(i=>i.w)),h:Math.max(...chosen.map(i=>i.h))},origin=bounds(chosen);
  const place=new Map(chosen.map((item,index)=>[item.id,{x:origin.x+(index%columns)*(cell.w+GAP/2),y:origin.y+Math.floor(index/columns)*(cell.h+GAP/2)}]));
  return {...board,items:board.items.map(item=>place.has(item.id)?{...item,...place.get(item.id)}:item)};
}

/** Copies items offset down-right (Ctrl+D). */
export function duplicate(board:Board,ids:readonly string[]):{board:Board;ids:string[]}{
  const map=new Map<string,string>();
  const copies=board.items.filter(item=>ids.includes(item.id)).map(item=>{const id=newItemId(item.id[0]);map.set(item.id,id);return {...item,id,x:item.x+GAP,y:item.y+GAP,...(isBlock(item)?{runs:[]}:{})} as Item;});
  /* Wires among the copies are copied; a copied block also keeps the pictures wired into it (copy a block to try
     another model on the same inputs). */
  const wires=board.edges.filter(edge=>map.has(edge.to)&&(map.has(edge.from)||isBlock(itemById(board,edge.to))&&isMedia(itemById(board,edge.from))))
    .map(edge=>({id:newItemId("e"),from:map.get(edge.from)??edge.from,to:map.get(edge.to)!}));
  return {board:{...board,items:[...board.items,...copies],edges:[...board.edges,...wires]},ids:[...map.values()]};
}

/** Bring to front / send to back (] and [): items later in the list draw over earlier ones. */
export function reorder(board:Board,ids:readonly string[],to:"front"|"back"):Board{
  const moving=board.items.filter(item=>ids.includes(item.id)),rest=board.items.filter(item=>!ids.includes(item.id));
  return {...board,items:to==="front"?[...rest,...moving]:[...moving,...rest]};
}
/** What Copy keeps: the items and the wires among them (runs stay with the originals). */
export type Clip={items:Item[];edges:Board["edges"]};
export function copyItems(board:Board,ids:readonly string[]):Clip{
  return {items:board.items.filter(item=>ids.includes(item.id)).map(item=>structuredClone(item)),edges:board.edges.filter(edge=>ids.includes(edge.from)&&ids.includes(edge.to)).map(edge=>({...edge}))};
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
  if(!block)return board;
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

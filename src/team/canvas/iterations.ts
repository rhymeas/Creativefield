import {isMedia,itemById,type Board,type MediaItem} from "./board";

/** Iterations as layers (user request 2026-12-04): every picture made from another picture on the board is a step of
 *  its root picture's chain. Opening any step in FotoField loads the chain as layers, oldest at the bottom; the steps
 *  that lead to the opened picture are shown, every newer or side version is a hidden layer.
 *
 *  No second record: the board already says where each picture came from.
 *  - A Material drop result: its owner keeps `drops[runId]` with the exact `source` picture it changed. Drops queued on
 *    one picture all sit on that picture, but each source is the previous drop's result, so `source` is the parent.
 *  - A picture action (upscale, cutout, sheet), a swatch drop or a FotoField copy: a wire from the picture that sent it.
 *  Pure: no React, storage or network. */

/** One layer of the stack, bottom to top. `opened` marks the picture FotoField was opened on. */
export type IterationLayer={itemId:string;assetId:string;name:string;visible:boolean;opened?:boolean};

/** Bitmaps cost memory on every computer: a long chain keeps the opened path first, then its newer versions. */
export const MAX_ITERATION_LAYERS=10;

const isImage=(item:unknown):item is MediaItem=>isMedia(item as MediaItem)&&(item as MediaItem).kind==="image";
const title=(text:string)=>text?text[0].toUpperCase()+text.slice(1):text;

/** The drop that made a picture, with the picture it was dropped on. */
function dropOf(board:Board,item:MediaItem){
  if(!item.runId)return undefined;
  for(const owner of board.items)if(isImage(owner)&&owner.drops?.[item.runId])return {owner,record:owner.drops[item.runId]};
  return undefined;
}

/** The picture this one was made from, or undefined for a root (uploaded, created by a block, or a lone picture). */
export function iterationParent(board:Board,item:MediaItem):MediaItem|undefined{
  const drop=dropOf(board,item);
  if(drop){
    if(drop.owner.assetId===drop.record.source)return drop.owner;
    /* An earlier drop's result: prefer a result of the same owner, then any picture showing that asset. */
    const shows=board.items.filter((other):other is MediaItem=>isImage(other)&&other.id!==item.id&&other.assetId===drop.record.source);
    return shows.find(other=>!!other.runId&&!!drop.owner.drops?.[other.runId])??shows[0]??drop.owner;
  }
  const wire=board.edges.find(edge=>edge.to===item.id&&isImage(itemById(board,edge.from)));
  return wire?itemById(board,wire.from) as MediaItem:undefined;
}

/** What a step is called in the layer panel: the material and part of a drop, else the picture's own name. */
export function stepName(board:Board,item:MediaItem,index:number):string{
  if(index===0)return item.name?`Original: ${item.name}`:"Original";
  const drop=dropOf(board,item);
  if(drop){
    const material=board.items.find(other=>isMedia(other)&&other.assetId===drop.record.material&&!!other.name)?.name;
    const part=drop.record.part||"part";
    return `Material${material?`: ${material}`:""} on ${part}`;
  }
  const parent=iterationParent(board,item),label=item.runId?parent?.labels?.[item.runId]:undefined;
  return title(item.name??label??`Step ${index}`);
}

/** The chain the picture belongs to, bottom to top, or undefined when it has no other step (nothing to stack). */
export function iterationLayers(board:Board,itemId:string,max=MAX_ITERATION_LAYERS):IterationLayer[]|undefined{
  const opened=itemById(board,itemId);
  if(!isImage(opened))return undefined;
  const images=board.items.filter(isImage),parent=new Map<string,string>();
  for(const image of images){const from=iterationParent(board,image);if(from&&from.id!==image.id)parent.set(image.id,from.id);}
  /* The root: follow parents up (a loop, which a hand-edited board could hold, stops the walk). */
  const path=[opened.id],seen=new Set(path);
  for(let at=parent.get(opened.id);at&&!seen.has(at);at=parent.get(at)){path.unshift(at);seen.add(at);}
  const root=path[0];
  const rootOf=(id:string)=>{const walked=new Set<string>();let at=id;while(parent.has(at)&&!walked.has(at)){walked.add(at);at=parent.get(at)!;}return at;};
  const family=images.filter(image=>rootOf(image.id)===root);
  if(family.length<2)return undefined;
  /* Oldest at the bottom: board order (results are appended as they land), with every picture after the one it came from. */
  const order:string[]=[],placed=new Set<string>();
  const place=(id:string,guard=new Set<string>())=>{
    if(placed.has(id)||guard.has(id))return;guard.add(id);
    const from=parent.get(id);if(from&&family.some(image=>image.id===from))place(from,guard);
    placed.add(id);order.push(id);
  };
  for(const image of family)place(image.id);
  /* Too many steps: keep the root and the steps just before the opened picture, then its newer versions, then side versions. */
  const onPath=new Set(path),descends=(id:string)=>{const walked=new Set<string>();for(let at=parent.get(id);at&&!walked.has(at);at=parent.get(at)){if(at===opened.id)return true;walked.add(at);}return false;};
  const keep=new Set(path.length<=max?path:[root,...path.slice(1-max)]);
  for(const id of order)if(keep.size<max&&descends(id))keep.add(id);
  for(const id of order)if(keep.size<max)keep.add(id);
  return order.filter(id=>keep.has(id)).map(id=>{
    const item=itemById(board,id) as MediaItem;
    return {itemId:id,assetId:item.assetId,name:stepName(board,item,id===root?0:order.indexOf(id)),visible:onPath.has(id),...(id===opened.id?{opened:true}:{})};
  });
}

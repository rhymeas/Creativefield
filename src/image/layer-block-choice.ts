/* The model chosen for a layer block on this computer ( step 2), set in Developer Mode (Settings › Workers ›
   Layer split models). Without a choice each block takes the first ready pack of its router list. `compare` asks the
   next Canvas Decompose to run once per ready model of that block and lay the results side by side; it is used once. */
import type {LayerBlock} from "./layer-blocks";

export type BlockChoice={packs:Partial<Record<LayerBlock,string>>;compare?:LayerBlock};
const KEY="cf.layerBlockChoice";

const storage=():Storage|null=>{try{return typeof localStorage==="undefined"?null:localStorage;}catch{return null;}};

export function readBlockChoice():BlockChoice{
  try{
    const saved=JSON.parse(storage()?.getItem(KEY)??"null") as Partial<BlockChoice>|null;
    return {packs:saved?.packs&&typeof saved.packs==="object"?saved.packs:{},...(saved?.compare?{compare:saved.compare}:{})};
  }catch{return {packs:{}};}
}
const write=(choice:BlockChoice)=>{try{storage()?.setItem(KEY,JSON.stringify(choice));}catch{/* private window: the choice lasts this page only */}};

/** The packs chosen per block; a block without one is automatic. */
export const chosenPacks=():BlockChoice["packs"]=>readBlockChoice().packs;

/** Picks a pack for a block, or back to automatic with null. */
export function chooseBlockPack(block:LayerBlock,id:string|null){
  const choice=readBlockChoice(),packs={...choice.packs};
  if(id)packs[block]=id;else delete packs[block];
  write({...choice,packs});
}

/** The next Canvas Decompose compares the ready models of this block (null: no comparison). */
export function compareNextSplit(block:LayerBlock|null){
  const {packs}=readBlockChoice();
  write(block?{packs,compare:block}:{packs});
}

/** The comparison asked for, cleared as it is read: it runs once. */
export function takeCompare():LayerBlock|undefined{
  const choice=readBlockChoice();
  if(choice.compare)write({packs:choice.packs});
  return choice.compare;
}

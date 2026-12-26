/** A blend set by the source picture's size (manifest `sourceSizeBlend`, 2026-12-02). The Z-Image 2K upscale has two
 *  enlargements: Real-ESRGAN, which gives a small or soft picture back its edges, and a clean ×2, which keeps fine
 *  texture as it is (on a picture that is already about 1 MP, ESRGAN wove soft linen into a mesh with blotchy patches,
 *  and a second upscale deepened them: output/experiments/upscale-mottle). The blend's factor is the clean share: 0 at
 *  or below `sharpenBelowMegapixels`, 1 at or above `cleanAboveMegapixels`, linear between. Without a measured size the
 *  template's own value stays. */
import type {ApiGraph} from "../workflow/build";
import {removeNode} from "./graph-prune";

export type SourceSizeBlend={node:string;field:string;sharpenBelowMegapixels:number;cleanAboveMegapixels:number};

/** The clean share for a source of `megapixels`. */
export function cleanShare(rule:Pick<SourceSizeBlend,"sharpenBelowMegapixels"|"cleanAboveMegapixels">,megapixels:number):number{
  const {sharpenBelowMegapixels:low,cleanAboveMegapixels:high}=rule;
  if(!(megapixels>low))return 0;
  if(megapixels>=high)return 1;
  return Math.round((megapixels-low)/(high-low)*100)/100;
}

/** A sharpening enlargement for a small source (manifest `sharpenSmallSource`, user 2026-12-14: a 0.1 MP chair photo came
 *  back from an Ideogram edit as soft as it went in, where MiniMax and Fibo cleaned it up). An edit model copies its
 *  reference closely, blur included, and the snap-back pastes the reference's unchanged pixels back; Real-ESRGAN first
 *  gives both clean edges (same seed, 2 MP: chair edge sharpness 0.93 -> 2.12, a 0.35 MP car 2.8 -> 5.4).
 *  `node` is the upscale node; it stays only when the measured source is below `belowShare` of the chosen size
 *  (`sizeControl`, megapixels) and below `maxMegapixels`. Otherwise, and without a measured size, it is cut out and its
 *  consumers read its image input again, so a large photo runs exactly as before. */
export type SharpenSmallSource={node:string;sizeControl:string;belowShare:number;maxMegapixels:number};

export function sharpensSource(rule:Pick<SharpenSmallSource,"belowShare"|"maxMegapixels">,sourceMegapixels:number,targetMegapixels:number):boolean{
  return sourceMegapixels>0&&targetMegapixels>0&&sourceMegapixels<Math.min(targetMegapixels*rule.belowShare,rule.maxMegapixels);
}

/** Removes an image step from a graph: its consumers read its `image` input, and a loader nothing else uses goes too. */
export function bypassImageNode(graph:ApiGraph,id:string){
  if(graph[id])removeNode(graph,id,graph[id].inputs.image);
}

export function applySharpenSmallSource(graph:ApiGraph,rule:SharpenSmallSource|undefined,values:Record<string,unknown>,controls:readonly {id:string;default?:unknown}[],size:{width:number;height:number}|undefined){
  if(!rule)return;
  if(!graph[rule.node])throw new Error(`Unbound source sharpening: ${rule.node}`);
  const target=Number(values[rule.sizeControl]??controls.find(control=>control.id===rule.sizeControl)?.default);
  const source=size&&size.width>0&&size.height>0?size.width*size.height/1048576:0;
  if(!sharpensSource(rule,source,target))bypassImageNode(graph,rule.node);
}

export function applySourceSizeBlend(graph:ApiGraph,rule:SourceSizeBlend|undefined,size:{width:number;height:number}|undefined){
  if(!rule||!size||!(size.width>0&&size.height>0))return;
  const node=graph[rule.node];
  if(!node||!(rule.field in node.inputs))throw new Error(`Unbound source-size blend: ${rule.node}.${rule.field}`);
  node.inputs[rule.field]=cleanShare(rule,size.width*size.height/1e6);
}

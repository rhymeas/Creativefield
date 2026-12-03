/** A blend set by the source picture's size (manifest `sourceSizeBlend`, 2026-12-02). The Z-Image 2K upscale has two
 *  enlargements: Real-ESRGAN, which gives a small or soft picture back its edges, and a clean ×2, which keeps fine
 *  texture as it is (on a picture that is already about 1 MP, ESRGAN wove soft linen into a mesh with blotchy patches,
 *  and a second upscale deepened them: output/experiments/upscale-mottle). The blend's factor is the clean share: 0 at
 *  or below `sharpenBelowMegapixels`, 1 at or above `cleanAboveMegapixels`, linear between. Without a measured size the
 *  template's own value stays. */
import type {ApiGraph} from "../workflow/build";

export type SourceSizeBlend={node:string;field:string;sharpenBelowMegapixels:number;cleanAboveMegapixels:number};

/** The clean share for a source of `megapixels`. */
export function cleanShare(rule:Pick<SourceSizeBlend,"sharpenBelowMegapixels"|"cleanAboveMegapixels">,megapixels:number):number{
  const {sharpenBelowMegapixels:low,cleanAboveMegapixels:high}=rule;
  if(!(megapixels>low))return 0;
  if(megapixels>=high)return 1;
  return Math.round((megapixels-low)/(high-low)*100)/100;
}

export function applySourceSizeBlend(graph:ApiGraph,rule:SourceSizeBlend|undefined,size:{width:number;height:number}|undefined){
  if(!rule||!size||!(size.width>0&&size.height>0))return;
  const node=graph[rule.node];
  if(!node||!(rule.field in node.inputs))throw new Error(`Unbound source-size blend: ${rule.node}.${rule.field}`);
  node.inputs[rule.field]=cleanShare(rule,size.width*size.height/1e6);
}

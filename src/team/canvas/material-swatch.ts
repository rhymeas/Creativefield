/** A saved material's swatch (2026-12-02): in the background a saved material picture is run through the Extract ›
 *  Material builder once (the same pipeline as the Extract block), at the model's smallest size, so the tray shows and
 *  drops the flat material instead of the whole photo. The run goes through the normal queue, so it waits for an idle
 *  graphics card and free memory like any run (low footprint). States per material: none -> extracting (swatchRun set)
 *  -> swatch (swatch set) | failed (swatchRun cleared, the photo stays). */
import {blockControls,blockModel,blockRunBodies,controlChoices,type RunBody} from "./blocks";
import type {BlockItem,MediaItem} from "./board";
import {composerReadyWorker} from "../state";
import type {CapabilityManifestV2 as Manifest} from "../../capabilities/types";
import type {Worker} from "../api";

/** The run that makes the swatch, or undefined when no material model is ready here. */
export function swatchRunBody(material:{assetId:string;name:string},ready:readonly Manifest[],catalogue:Manifest[],workers:Worker[],scope:{projectId:string;threadId:string}):RunBody|undefined{
  const picture:MediaItem={id:"material",kind:"image",assetId:material.assetId,x:0,y:0,w:1,h:1};
  const block:BlockItem={id:"swatch",kind:"block",block:"extract",prompt:material.name,params:{tab:"material"},runs:[],x:0,y:0,w:1,h:1};
  const model=blockModel("image.material",ready,[picture]);if(!model)return undefined;
  const workerId=composerReadyWorker(model,workers);if(!workerId)return undefined;
  /* The smallest size the model offers: a swatch is a small tile. */
  for(const control of blockControls(model))if(control.sizeChoice||control.id==="megapixels"){const choices=controlChoices(control).map(Number).filter(Number.isFinite);if(choices.length)block.params[control.id]=Math.min(...choices);}
  return blockRunBodies(block,[picture],model,catalogue,{projectId:scope.projectId,workerId,idempotencyKey:crypto.randomUUID(),threadId:scope.threadId,seed:Math.floor(Math.random()*2147483647)})[0];
}

import type {CapabilityManifestV2} from "./types";
import type {ApiGraph} from "../workflow/build";
import {removeNode} from "./graph-prune";

/** A prompt writer that runs only for a short edit prompt (manifest `shortPromptWriter`, user 2026-12-14). Ideogram's
 *  edit model reads "imagine @Image 1 realistic" as "keep it" and returned the clay car unchanged; its own Magic Prompt
 *  writer turns the same words into a full instruction and the car came back as a real one (+13 s). A long prompt, and
 *  one with quoted lettering, still reaches the model word for word: there the writer cost time and rewrote the text
 *. `node` is the writer, `textNode` the text encoder whose `text` the prompt control fills. */
export type ShortPromptWriter={node:string;textNode:string;maxWords:number};

/** At most `maxWords` words besides the picture mentions, and no lettering: no quoted text and no word in capitals
 *  ("Make the sign say OPEN"), which the writer would retype. */
export function shortEditPrompt(text:string,maxWords:number):boolean{
  if(/["“”„«»]/.test(text))return false;
  const words=text.replace(/@(?:Image\s*)?\d+/gi," ").split(/\s+/).filter(word=>/[\p{L}\p{N}]/u.test(word));
  if(words.some(word=>/^\P{L}*\p{Lu}{2,}\P{L}*$/u.test(word)))return false;
  return words.length>0&&words.length<=maxWords;
}

export function applyShortPromptWriter(graph:ApiGraph,rule:ShortPromptWriter|undefined){
  if(!rule)return;
  const writer=graph[rule.node],encoder=graph[rule.textNode];
  if(!writer||!encoder)throw new Error(`Unbound prompt writer: ${rule.node}`);
  const text=encoder.inputs.text;
  if(typeof text==="string"&&shortEditPrompt(text,rule.maxWords)){
    writer.inputs.prompt=text;
    encoder.inputs.text=[rule.node,0];
    return;
  }
  removeNode(graph,rule.node);
}

/** True when a FotoField edit should switch the pack's prompt improver off (manifest `editPrompt`, default "direct"),
 *  so the edit model reads the user's own words. A pack that needs its improver to edit at all says "improved". */
export function directEditPrompt(manifest: Pick<CapabilityManifestV2, "controls" | "editPrompt">): boolean {
  return manifest.editPrompt !== "improved" && manifest.controls.some(control => control.id === "improve_prompt");
}

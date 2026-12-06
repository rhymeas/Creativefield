/* The app needs four facts per native workflow to queue it (src/capabilities/lookup.ts): its id, its version, the ids
   of its controls and its output contract's kind. Importing the manifests themselves put all 90 of them (about 900 KB
   of JSON, mostly routes and licences) into the first download of every page. This plugin reads the same files at
   build time and serves only those facts as `virtual:workflow-index`; the manifests stay the one source. */
import {existsSync,readdirSync,readFileSync} from "node:fs";
import {join} from "node:path";
import type {Plugin} from "vite";

const ID="virtual:workflow-index",RESOLVED=`\0${ID}`;

export type WorkflowIndexRow={id:string;version:string;controls:string[];contract?:string;keepsDraft?:true;draftTwoK?:string;quality?:string[]};

/** The facts of every `native-workflows/<pack>/manifest.json` under `dir`. Pure apart from reading files; tested. */
export function readWorkflowIndex(dir:string):{rows:WorkflowIndexRow[];files:string[]}{
  const rows:WorkflowIndexRow[]=[],files:string[]=[];
  for(const pack of readdirSync(dir).sort()){
    const file=join(dir,pack,"manifest.json");
    if(!existsSync(file))continue;
    files.push(file);
    const manifest=JSON.parse(readFileSync(file,"utf8")) as {id:string;version:string;keepsDraft?:boolean;draftTwoK?:string;controls?:{id:string;options?:unknown[]}[];outputContract?:{kind?:string}};
    const quality=manifest.controls?.find(control=>control.id==="quality"&&Array.isArray(control.options))?.options?.map(String);
    rows.push({id:manifest.id,version:manifest.version,controls:(manifest.controls??[]).map(control=>control.id),
      ...(manifest.outputContract?.kind?{contract:manifest.outputContract.kind}:{}),
      ...(manifest.keepsDraft?{keepsDraft:true as const}:{}),
      ...(manifest.draftTwoK?{draftTwoK:manifest.draftTwoK}:{}),
      ...(quality?.length?{quality}:{})});
  }
  return {rows,files};
}

export function workflowIndex():Plugin{
  let dir="native-workflows";
  return {
    name:"workflow-index",
    configResolved(config){dir=join(config.root,"native-workflows");},
    resolveId:id=>id===ID?RESOLVED:undefined,
    load(id){
      if(id!==RESOLVED)return;
      const {rows,files}=readWorkflowIndex(dir);
      for(const file of files)this.addWatchFile(file);
      return `export default ${JSON.stringify(rows)};`;
    },
  };
}

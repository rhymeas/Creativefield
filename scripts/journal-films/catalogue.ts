import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {ROUTES} from "../../src/team/route-state";
import {START_TASKS} from "../../src/team/start-tasks";
import {BLOCKS} from "../../src/team/canvas/blocks";
import {THREE_D_TOOLS} from "../../src/team/three-d/tools";
import {TASKS} from "../../src/capabilities/tasks";
import {audioOperationLabels} from "../../src/team/audio/state";

const ts:typeof import("typescript")=createRequire(import.meta.url)("typescript");

// Read the type-only mode definitions without importing the full React application.
// Fail closed if the declaration changes shape instead of silently dropping coverage.
function choices(file:string,name:string):string[]{
  const src=ts.createSourceFile(file,readFileSync(file,"utf8"),ts.ScriptTarget.Latest,true);
  for(const node of src.statements){
    const type=ts.isTypeAliasDeclaration(node)&&node.name.text===name?node.type:
      ts.isFunctionDeclaration(node)&&node.name?.text===name?node.type:null;
    if(!type||!ts.isUnionTypeNode(type))continue;
    return type.types.flatMap(t=>{
      if(ts.isTypeReferenceNode(t)&&ts.isIdentifier(t.typeName))return choices(file,t.typeName.text);
      if(ts.isLiteralTypeNode(t)&&ts.isStringLiteral(t.literal))return [t.literal.text];
      if(ts.isLiteralTypeNode(t)&&t.literal.kind===ts.SyntaxKind.NullKeyword)return [];
      throw new Error("Check journal discovery for "+name);
    });
  }
  throw new Error("Missing feature definitions for "+name);
}
export function inventory(){
  const features=new Map<string,string>();
  const add=(group:string,id:string,title=id)=>features.set(group+"."+id,title);
  for(const route of ROUTES)add("route",route);
  for(const row of START_TASKS)add("tool",row.id,row.label);
  for(const row of BLOCKS)add("block",row.type,row.label);
  for(const row of THREE_D_TOOLS)add("3d",row.id,row.title);
  for(const [key,value] of Object.entries(TASKS))add("task",key,value.label);
  for(const [key,label] of Object.entries(audioOperationLabels))add("audio",key,label);
  for(const id of choices("src/team/api.ts","WorkspaceMode"))add("mode",id);
  for(const id of choices("src/team/navigation.ts","ImageTab"))add("image",id);
  for(const id of choices("src/team/video-edit/state.ts","videoModeFromHash"))add("video",id);
  for(const id of choices("src/team/transform-video-state.ts","ChangeChoice"))add("change",id);
  for(const id of choices("src/team/transform-video-state.ts","RestyleKind"))add("restyle",id);
  return features;
}

export function gaps(features:Map<string,string>,guides:{slug:string;covers:string[]}[]){
  const assigned=new Map<string,string>();
  for(const guide of guides){
    if(!guide.covers.length)throw Error("Missing feature keys on "+guide.slug);
    for(const id of guide.covers){
      if(assigned.has(id))throw Error("Two primary guides for "+id);
      if(!features.has(id)&&!id.startsWith("extra."))throw Error("Retired or incorrect feature key "+id);
      assigned.set(id,guide.slug);
    }
  }
  return [...features].filter(([key])=>!assigned.has(key));
}

/** A 3D result in other file formats: the GLB is read here and written again
 *  with three.js's own exporters, nothing leaves the computer. GLB is the original file. */
import type {Object3D} from "three";

export const MESH_FORMATS=[{id:"glb",label:"GLB"},{id:"obj",label:"OBJ"},{id:"obj-quads",label:"OBJ (Clean Quads)"},{id:"stl",label:"STL"},{id:"usdz",label:"USDZ"}] as const;
export type MeshFormat=typeof MESH_FORMATS[number]["id"];

export async function exportMesh(glbUrl:string,format:MeshFormat):Promise<Blob>{
  const original=await fetch(glbUrl,{credentials:"same-origin"});
  if(!original.ok)throw new Error("The 3D file could not be read.");
  if(format==="glb")return original.blob();
  const rawBuffer=await original.arrayBuffer();
  if(format==="obj-quads"){
    const {glbToCleanQuadObj}=await import("../team/three-d/mesh-pipeline");
    return new Blob([await glbToCleanQuadObj(new Uint8Array(rawBuffer))],{type:"model/obj"});
  }
  const {GLTFLoader}=await import("three/examples/jsm/loaders/GLTFLoader.js");
  const scene:Object3D=(await new GLTFLoader().parseAsync(rawBuffer,"")).scene;
  if(format==="obj"){const {OBJExporter}=await import("three/examples/jsm/exporters/OBJExporter.js");return new Blob([new OBJExporter().parse(scene)],{type:"model/obj"});}
  if(format==="stl"){const {STLExporter}=await import("three/examples/jsm/exporters/STLExporter.js");return new Blob([new STLExporter().parse(scene,{binary:true}) as DataView],{type:"model/stl"});}
  const {USDZExporter}=await import("three/examples/jsm/exporters/USDZExporter.js");
  return new Blob([await new USDZExporter().parseAsync(scene)],{type:"model/vnd.usdz+zip"});
}

/** Saves the 3D result in a format, named after it. */
export async function downloadMesh(glbUrl:string,format:MeshFormat,name:string){
  const ext=format==="obj-quads"?"obj":format;
  const blob=await exportMesh(glbUrl,format),link=document.createElement("a");
  link.href=URL.createObjectURL(blob);link.download=`${name.replace(/\.[a-z0-9]+$/i,"")||"model"}.${ext}`;link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),10_000);
}

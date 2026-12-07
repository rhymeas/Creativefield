import {LoadingManager,Mesh,TextureLoader,type Object3D} from "three";
import {GLTFLoader} from "three/examples/jsm/loaders/GLTFLoader.js";
import {inspectGlb} from "../team/three-d/glb-document";

/* Shared GLB download + parse cache so Canvas cards and Studio3DViewer never duplicate downloads. */
const GLB_CACHE_MAX=8;
const glbCache=new Map<string,Promise<ArrayBuffer>>();

/** Download and validate a binary GLB once (LRU 8). */
export function loadGlbBytes(url:string):Promise<ArrayBuffer>{
  const hit=glbCache.get(url);
  if(hit){glbCache.delete(url);glbCache.set(url,hit);return hit;}
  const next=fetch(url).then(async r=>{
    if(!r.ok)throw new Error("Model unavailable");
    const buf=await r.arrayBuffer();
    inspectGlb(new Uint8Array(buf));
    return buf;
  }).catch(err=>{glbCache.delete(url);throw err;});
  glbCache.set(url,next);
  while(glbCache.size>GLB_CACHE_MAX)glbCache.delete(glbCache.keys().next().value!);
  return next;
}

/** Parse a validated GLB ArrayBuffer while blocking any external network resource fetches. */
export function parseGlbScene(buf:ArrayBuffer){
  const manager=new LoadingManager();
  manager.setURLModifier(resource=>{
    if(/^(blob:|data:)/.test(resource))return resource;
    throw new Error("External model resources are unsupported");
  });
  return new GLTFLoader(manager)
    .register(parser=>{parser.textureLoader=new TextureLoader(manager);return {name:"COMFYFIELD_local_images"};})
    .parseAsync(buf.slice(0),"");
}

/** Dispose all geometries, materials, and textures attached to a parsed Three.js hierarchy. */
export function disposeSceneObject(root:Object3D|undefined){
  root?.traverse(node=>{
    const mesh=node as Mesh;
    if(!mesh.isMesh)return;
    mesh.geometry.dispose();
    for(const mat of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
      for(const val of Object.values(mat))if(val&&typeof val==="object"&&(val as {isTexture?:boolean}).isTexture)(val as {dispose:()=>void}).dispose();
      mat.dispose();
    }
  });
}

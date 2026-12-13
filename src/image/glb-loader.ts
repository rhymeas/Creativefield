import {LoadingManager,TextureLoader,type Material,type Mesh,type Object3D,type Texture,type SkinnedMesh,type InstancedMesh} from "three";
import {GLTFLoader} from "three/examples/jsm/loaders/GLTFLoader.js";
import {inspectGlb} from "../team/three-d/glb-document";

/* Share validated bytes, never a mutable scene. Eight legal files could otherwise retain 512 MiB. */
const GLB_CACHE_MAX=8;
const GLB_CACHE_BYTES=96*1024*1024;
type Download={promise:Promise<ArrayBuffer>;bytes:number};
const glbCache=new Map<string,Download>();

function trimDownloads(){
  let bytes=0;
  for(const item of glbCache.values())bytes+=item.bytes;
  for(const [key,item] of glbCache){
    if(glbCache.size<=GLB_CACHE_MAX&&bytes<=GLB_CACHE_BYTES)break;
    if(!item.bytes&&glbCache.size<=GLB_CACHE_MAX)continue;
    bytes-=item.bytes;
    glbCache.delete(key);
  }
}

/** Download and validate a binary GLB once (LRU 8). */
export function loadGlbBytes(url:string):Promise<ArrayBuffer>{
  const hit=glbCache.get(url);
  if(hit){glbCache.delete(url);glbCache.set(url,hit);return hit.promise;}
  const next=fetch(url).then(async r=>{
    if(!r.ok)throw new Error("Model unavailable");
    const buf=await r.arrayBuffer();
    inspectGlb(new Uint8Array(buf));
    if(glbCache.get(url)===entry){
      entry.bytes=buf.byteLength;
      trimDownloads();
    }
    return buf;
  }).catch(err=>{if(glbCache.get(url)===entry)glbCache.delete(url);throw err;});
  const entry:Download={promise:next,bytes:0};
  glbCache.set(url,entry);
  trimDownloads();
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

/** Only for owned resources. A GLB can share a material, texture or skeleton across many primitives. */
export function disposeSceneObject(root:Object3D|undefined,extra:Iterable<Material>=[]){
  const materials=new Set(extra);
  const resources=new Set<{dispose():void}>();
  const images=new Set<ImageBitmap>();
  root?.traverse(node=>{
    const mesh=node as Mesh;
    if(mesh.geometry)resources.add(mesh.geometry);
    if(mesh.material)for(const mat of Array.isArray(mesh.material)?mesh.material:[mesh.material])materials.add(mat);
    const skin=node as SkinnedMesh;
    if(skin.isSkinnedMesh&&skin.skeleton)resources.add(skin.skeleton);
    const instances=node as InstancedMesh;
    if(instances.isInstancedMesh)resources.add(instances);
  });
  for(const mat of materials){
    for(const value of Object.values(mat)){
      const texture=value as Texture|undefined;
      if(!texture?.isTexture)continue;
      resources.add(texture);
      if(typeof ImageBitmap!=="undefined"&&texture.image instanceof ImageBitmap)images.add(texture.image);
    }
    resources.add(mat);
  }
  for(const resource of resources)resource.dispose();
  for(const image of images)image.close();
}

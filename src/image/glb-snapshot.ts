import {
  ACESFilmicToneMapping,Box3,DirectionalLight,HemisphereLight,OrthographicCamera,PerspectiveCamera,Scene,
  Sphere,Vector3,WebGLRenderer,type Mesh,type Object3D,
} from "three";
import {disposeSceneObject,loadGlbBytes,parseGlbScene} from "./glb-loader";
import {focalToVerticalFov,orbitDistanceForSphere,orthoHalfExtents,type OrbitProjection} from "./orbit-render";
import type {OrbitCameraState} from "./OrbitPreview";
import {orbitPosition} from "./true-angles";
import {waitForCanvasIdle} from "../ds/canvas-motion";

const SNAP_SIZE=448;
const SNAP_QUALITY=0.88;
const RAM_CAP=64;
const IDB_CAP=128;
const DB_NAME="cf-glb-thumbs-v3";
const STORE_NAME="thumbs";

const DEFAULT_AZ=28;
const DEFAULT_EL=16;
const DEFAULT_LENS=45;
const DEFAULT_ZOOM=1.0;
const MIN_ZOOM=0.5;
const MAX_ZOOM=4.0;
const DEFAULT_BG="transparent";

export const DEFAULT_THUMB_CAMERA:OrbitCameraState={
  azimuth:DEFAULT_AZ,
  elevation:DEFAULT_EL,
  lens:DEFAULT_LENS,
  zoom:DEFAULT_ZOOM,
  projection:"perspective",
  lightPreset:"studio",
};

const clamp=(v:number,min:number,max:number)=>Math.min(max,Math.max(min,v));
const wrapAzimuth=(deg:number)=>((((deg+180)%360)+360)%360)-180;

const LIGHT_DIRS:Record<string,{az:number;el:number;key:number;fill:number;rim:number}>={
  studio:{az:35,el:38,key:2.2,fill:0.65,rim:1.15},
  rim:{az:145,el:20,key:2.4,fill:0.35,rim:1.65},
  top:{az:0,el:78,key:2.5,fill:0.55,rim:0.75},
  raking:{az:-72,el:10,key:2.6,fill:0.35,rim:0.9},
};

const ramCache=new Map<string,string>();
const inflight=new Map<string,Promise<string>>();
let tail:Promise<unknown>=Promise.resolve();
let renderer:WebGLRenderer|undefined;
let canvas:HTMLCanvasElement|undefined;
let idle:ReturnType<typeof setTimeout>|undefined;

// Only the thumbnail queue owns this offscreen canvas. Never lose a visible viewer's context.
function releaseWhenIdle(){
  if(idle)clearTimeout(idle);
  idle=setTimeout(()=>{
    const previous=renderer;
    renderer=canvas=idle=undefined;
    previous?.dispose();
    previous?.forceContextLoss();
  },30_000);
}

type StoredThumb={key:string;blob:Blob;updatedAt:number};

function openDb():Promise<IDBDatabase|null>{
  if(typeof indexedDB==="undefined")return Promise.resolve(null);
  return new Promise(resolve=>{
    try{
      const req=indexedDB.open(DB_NAME,1);
      req.onupgradeneeded=()=>{
        const db=req.result;
        if(!db.objectStoreNames.contains(STORE_NAME)){
          const store=db.createObjectStore(STORE_NAME,{keyPath:"key"});
          store.createIndex("updatedAt","updatedAt",{unique:false});
        }
      };
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>resolve(null);
      req.onblocked=()=>resolve(null);
    }catch{resolve(null);}
  });
}

async function readIdbThumb(key:string):Promise<Blob|undefined>{
  const db=await openDb();
  if(!db)return undefined;
  try{
    return await new Promise<Blob|undefined>(resolve=>{
      const tx=db.transaction(STORE_NAME,"readonly");
      const req=tx.objectStore(STORE_NAME).get(key);
      req.onsuccess=()=>{const r=req.result as StoredThumb|undefined;resolve(r?.blob instanceof Blob?r.blob:undefined);};
      req.onerror=()=>resolve(undefined);
    });
  }catch{return undefined;}
  finally{db.close();}
}

async function writeIdbThumb(key:string,blob:Blob):Promise<void>{
  const db=await openDb();
  if(!db)return;
  try{
    await new Promise<void>(resolve=>{
      const tx=db.transaction(STORE_NAME,"readwrite");
      const store=tx.objectStore(STORE_NAME);
      store.put({key,blob,updatedAt:Date.now()} satisfies StoredThumb);
      const countReq=store.count();
      countReq.onsuccess=()=>{
        const excess=countReq.result-IDB_CAP;
        if(excess<=0)return;
        let left=excess;
        const curReq=store.index("updatedAt").openCursor();
        curReq.onsuccess=()=>{
          const cursor=curReq.result;
          if(!cursor||left<=0)return;
          cursor.delete();
          left--;
          cursor.continue();
        };
      };
      tx.oncomplete=()=>resolve();
      tx.onerror=()=>resolve();
      tx.onabort=()=>resolve();
    });
  }catch{/* best-effort persistent cache */}
  finally{db.close();}
}

function putRam(key:string,blobUrl:string){
  const old=ramCache.get(key);
  if(old&&old!==blobUrl)URL.revokeObjectURL(old);
  ramCache.delete(key);
  ramCache.set(key,blobUrl);
  while(ramCache.size>RAM_CAP){
    const k=ramCache.keys().next().value!;
    const u=ramCache.get(k);
    ramCache.delete(k);
    if(u)URL.revokeObjectURL(u);
  }
  return blobUrl;
}

/** Deterministic cache key shared across grid tiles, Studio3DViewer posters, and Canvas cards. */
export function snapshotCacheKey(url:string,cam?:OrbitCameraState,_bg=DEFAULT_BG){
  const p=LIGHT_DIRS[cam?.lightPreset??"studio"]??LIGHT_DIRS.studio;
  const az=(cam?.azimuth??DEFAULT_AZ).toFixed(1);
  const el=(cam?.elevation??DEFAULT_EL).toFixed(1);
  const proj=cam?.projection??"perspective";
  const lens=cam?.lens??DEFAULT_LENS;
  const zoom=clamp(cam?.zoom??DEFAULT_ZOOM,MIN_ZOOM,MAX_ZOOM).toFixed(2);
  const laz=(cam?.lightAzimuth??p.az).toFixed(1);
  const lel=(cam?.lightElevation??p.el).toFixed(1);
  return `v3|${url}|${az}|${el}|${proj}|${lens}|${zoom}|${laz}|${lel}|transparent`;
}

/** Synchronous RAM cache check for instant render on frame 0. */
export function peekGlbSnapshot(url:string,cam?:OrbitCameraState,bg=DEFAULT_BG):string|undefined{
  const key=snapshotCacheKey(url,cam,bg);
  const hit=ramCache.get(key);
  if(hit){ramCache.delete(key);ramCache.set(key,hit);}
  return hit;
}

/** Pre-download and validate GLB bytes on hover so opening the full 3D viewer is instantaneous. */
export function prefetchGlb(url:string):void{
  void loadGlbBytes(url).catch(()=>{});
}

/** Persist a live WebGL canvas bitmap into both RAM and IndexedDB caches. */
export function saveGlbSnapshot(canvasEl:HTMLCanvasElement,url:string,cam:OrbitCameraState,bg=DEFAULT_BG):void{
  const key=snapshotCacheKey(url,cam,bg);
  canvasEl.toBlob(blob=>{
    if(!blob)return;
    putRam(key,URL.createObjectURL(blob));
    void writeIdbThumb(key,blob);
  },"image/webp",SNAP_QUALITY);
}

/** Resolve a studio-lit 3D WebP thumbnail via RAM -> IndexedDB -> shared offscreen WebGLRenderer queue. */
export function getGlbSnapshot(url:string,cam?:OrbitCameraState,bg=DEFAULT_BG):Promise<string>{
  const key=snapshotCacheKey(url,cam,bg);
  const hit=ramCache.get(key);
  if(hit){ramCache.delete(key);ramCache.set(key,hit);return Promise.resolve(hit);}
  const running=inflight.get(key);
  if(running)return running;

  const task:Promise<string>=(async()=>{
    const stored=await readIdbThumb(key);
    if(stored)return putRam(key,URL.createObjectURL(stored));

    const prev=tail;
    const renderJob=prev.then(async()=>{
      await waitForCanvasIdle();
      await new Promise<void>(r=>typeof requestAnimationFrame==="function"?requestAnimationFrame(()=>r()):setTimeout(r,0));
      const again=await readIdbThumb(key);
      if(again)return again;
      const buf=await loadGlbBytes(url);
      await waitForCanvasIdle();
      const gltf=await parseGlbScene(buf);
      await waitForCanvasIdle();
      const subject=gltf.scene;
      if(idle)clearTimeout(idle);
      try{
        subject.traverse((node:Object3D)=>{
          const mesh=node as Mesh;
          if(mesh.isMesh&&!mesh.geometry.attributes.normal)mesh.geometry.computeVertexNormals();
        });
        if(!canvas||!renderer){
          canvas=document.createElement("canvas");
          renderer=new WebGLRenderer({canvas,antialias:true,alpha:true,preserveDrawingBuffer:true});
          renderer.setPixelRatio(1);
          renderer.setSize(SNAP_SIZE,SNAP_SIZE,false);
        }
        renderer.setClearColor(0x000000,0);
        renderer.toneMapping=ACESFilmicToneMapping;
        renderer.toneMappingExposure=1.05;
        const box=new Box3().setFromObject(subject);
        const center=box.getCenter(new Vector3());
        const sphere=box.getBoundingSphere(new Sphere());
        subject.position.sub(center);

        const scene=new Scene();
        scene.background=null;
        scene.add(subject);

        const p=LIGHT_DIRS[cam?.lightPreset??"studio"]??LIGHT_DIRS.studio;
        const rSafe=Math.max(0.1,sphere.radius),dist=rSafe*4;
        const laz=cam?.lightAzimuth??p.az,lel=cam?.lightElevation??p.el;
        const hemi=new HemisphereLight(0xf2f5f9,0x2a2f3a,0.9);
        const keyLight=new DirectionalLight(0xfffaf2,p.key);
        const fillLight=new DirectionalLight(0xdce8f8,p.fill);
        const rimLight=new DirectionalLight(0xe6f2ff,p.rim);
        keyLight.position.set(...orbitPosition(laz,lel,dist));
        fillLight.position.set(...orbitPosition(wrapAzimuth(laz-120),clamp(lel*0.35-8,-20,35),dist));
        rimLight.position.set(...orbitPosition(wrapAzimuth(laz+155),clamp(28-lel*0.25,12,55),dist));
        scene.add(hemi,keyLight,fillLight,rimLight);

        const zoom=clamp(cam?.zoom??DEFAULT_ZOOM,MIN_ZOOM,MAX_ZOOM);
        const lens=cam?.lens??DEFAULT_LENS;
        const proj:OrbitProjection=cam?.projection??"perspective";
        const margin=1.04;
        const baseR=orbitDistanceForSphere(sphere.radius,focalToVerticalFov(lens),1,margin);
        const effDist=baseR/zoom;
        let cameraObj:PerspectiveCamera|OrthographicCamera;
        if(proj==="orthographic"){
          const {halfW,halfH}=orthoHalfExtents(sphere.radius,1,margin);
          cameraObj=new OrthographicCamera(-halfW,halfW,halfH,-halfH,0.01,1000);
          cameraObj.zoom=zoom;
          cameraObj.updateProjectionMatrix();
        }else{
          cameraObj=new PerspectiveCamera(focalToVerticalFov(lens),1,Math.max(0.002,effDist-sphere.radius*1.4),Math.max(100,effDist+sphere.radius*4));
        }
        cameraObj.position.set(...orbitPosition(cam?.azimuth??DEFAULT_AZ,cam?.elevation??DEFAULT_EL,proj==="perspective"?effDist:baseR));
        cameraObj.lookAt(0,0,0);
        renderer.render(scene,cameraObj);

        const blob=await new Promise<Blob>((resolve,reject)=>canvas!.toBlob(b=>b?resolve(b):reject(new Error("Snapshot failed")),"image/webp",SNAP_QUALITY));
        void writeIdbThumb(key,blob);
        return blob;
      }finally{
        releaseWhenIdle();
        disposeSceneObject(subject);
      }
    });
    tail=renderJob.then(()=>{},()=>{});
    const rendered=await renderJob;

    return putRam(key,URL.createObjectURL(rendered));
  })();

  inflight.set(key,task);
  void task.catch(()=>{}).finally(()=>inflight.delete(key));
  return task;
}

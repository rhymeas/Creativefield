import type {PhotoParts} from "./part-photo";
import type {PartMap} from "./part-map";

// Separate database: a native contour must never be interpreted as a SAM grid.
// Bump the recipe whenever the contour or edge rules change.
const DB="cf-native-contours", STORE="sources", RECIPE="photo-1";
const EXACT="exact";

function open():Promise<IDBDatabase|undefined>{
  return new Promise(resolve=>{
    let expired=false;
    const timer=setTimeout(()=>{expired=true;resolve(undefined);},45);
    const done=(db?:IDBDatabase)=>{
      clearTimeout(timer);
      if(expired)db?.close();
      else resolve(db);
    };
    try{
      const request=indexedDB.open(DB,2);
      request.onupgradeneeded=()=>{
        for(const name of [STORE,EXACT])if(!request.result.objectStoreNames.contains(name))
          request.result.createObjectStore(name,{keyPath:"key"}).createIndex("age","age");
      };
      request.onerror=request.onblocked=()=>{done();expired=true;};
      request.onsuccess=()=>done(request.result);
    }catch{done();}
  });
}

export function validContour(s:PhotoParts|undefined,width:number,height:number):s is PhotoParts{
  const n=width*height;
  if(!s||s.width!==width||s.height!==height||!Number.isInteger(s.count)||s.count<2||s.count>8||
    !(s.labels instanceof Uint8Array)||s.labels.length!==n||
    !(s.alpha instanceof Uint8ClampedArray)||s.alpha.length!==n||
    (s.openings!==undefined&&(!(s.openings instanceof Uint8Array)||s.openings.length!==n))||
    (s.backdrop!==undefined&&typeof s.backdrop!=="boolean"))return false;
  let seen=0;
  for(let i=0;i<n;i++){
    if(s.labels[i]>s.count+1)return false;
    seen|=1<<s.labels[i];
  }
  return seen===(1<<(s.count+2))-1;
}

const digests=new WeakMap<ArrayBufferView,Promise<string>>();
function digest(bytes:ArrayBufferView){
  let hash=digests.get(bytes);
  if(!hash){
    hash=crypto.subtle.digest("SHA-256",bytes).then(hash=>new Uint32Array(hash).join("/"));
    digests.set(bytes,hash);
  }
  return hash;
}

/** Run in the image worker on immutable snapshots. Hash the decoded pixels
 * so edits, orientation and color conversion are part of the key. */
export function storedContour(pixels:Uint8ClampedArray,width:number,height:number,measure:()=>PhotoParts|undefined){
  return cached(STORE,async()=>[RECIPE,width,height,await digest(pixels)].join("/"),measure,
    s=>validContour(s,width,height),8);
}

type Mask={rgba:Uint8ClampedArray;area:number};
type Coverage={alpha:Uint8Array;area:number};
/** The guide, all segmentation bits and the original full picture participate
 * in the key. Do not persist point masks clipped against another photo. */
export async function storedExact(map:PartMap,part:number,width:number,height:number,pixels:Uint8ClampedArray|undefined,measure:()=>Mask){
  const n=width*height;
  if(map.photo||!pixels||pixels.length!==4*n||n>4_194_304||typeof indexedDB==="undefined")return measure();
  const key=async()=>{
    const hashes=await Promise.all([digest(pixels),digest(map.bits),map.guide?digest(map.guide):"-"]);
    return ["edge-1",width,height,map.size,map.count,part,...map.areas,...hashes].join("/");
  };
  let computed:Mask|undefined;
  const coverage=await cached<Coverage>(EXACT,key,()=>{
    computed=measure();
    const {rgba,area}=computed,alpha=new Uint8Array(n);
    for(let i=0;i<n;i++)alpha[i]=rgba[4*i+3];
    return {alpha,area};
  },hit=>hit?.alpha instanceof Uint8Array&&hit.alpha.length===n&&Number.isInteger(hit.area)&&hit.area>=0&&hit.area<=n,24);
  if(computed)return computed;
  if(!coverage)return measure();
  const rgba=new Uint8ClampedArray(n*4).fill(255);
  for(let i=0;i<n;i++)rgba[4*i+3]=coverage.alpha[i];
  return {rgba,area:coverage.area};
}

async function cached<T>(name:string,identity:()=>Promise<string>,measure:()=>T|undefined,valid:(hit:T|undefined)=>boolean,limit:number){
  if(typeof indexedDB==="undefined"||!globalThis.crypto?.subtle)return measure();
  let db:IDBDatabase|undefined,key:string;
  try{
    key=await identity();
    db=await open();
    if(db){
      const hit=await new Promise<T|undefined>(resolve=>{
        const read=db!.transaction(name).objectStore(name).get(key);
        const timer=setTimeout(()=>resolve(undefined),40);
        read.onsuccess=()=>{clearTimeout(timer);resolve(read.result?.source);};
        read.onerror=()=>{clearTimeout(timer);resolve(undefined);};
      });
      if(valid(hit)){db.close();return hit;}
    }
  }catch{db?.close();db=undefined;}
  if(!db)return measure();
  try{
    const source=measure();
    if(source)try{
      // put clones before the worker transfers the original arrays to the UI.
      const store=db.transaction(name,"readwrite").objectStore(name);
      store.put({key:key!,age:Date.now(),source});
      const keys=store.index("age").getAllKeys();
      keys.onsuccess=()=>{for(const old of keys.result.slice(0,-limit))store.delete(old);};
    }catch{/* Quota exhaustion never invalidates a measured result. */}
    return source;
  }finally{db.close();}
}

export async function clearContours(){
  if(typeof indexedDB==="undefined")return;
  const db=await open();
  if(!db)return;
  try{
    await new Promise<void>(resolve=>{
      const tx=db.transaction([STORE,EXACT],"readwrite");
      tx.objectStore(STORE).clear();
      tx.objectStore(EXACT).clear();
      tx.oncomplete=tx.onabort=tx.onerror=()=>resolve();
    });
  }catch{/* Storage may be disabled. */}finally{db.close();}
}

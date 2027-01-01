import {useEffect,useState} from "react";
import {request} from "./api";

export type Profile={
  id:string; email:string; displayName:string; photo:string|null; sessions:number; sharing:boolean;
  operator:boolean; hasPassword?:boolean; emailVerified?:boolean; linkedAt:string; deletionRequestedAt:string|null; history:{action:string;at:string}[];
  /** False while the site counts nothing (CREATIVEFIELD_TELEMETRY=off). */
  counting?:boolean;
};
export type Overview={
  accounts:number;joined:number;participating:number;daily:number;weekly:number;monthly:number;
  areas:{area:string;people:number}[];retention:{gap:number;eligible:number;returned:number}[];
  runs:{total:number;failed:number;creators:number};requests:number;
  pending:{id:string;email:string;requestedAt:string}[];
  totals:{source:"web"|"desktop";event:string;detail:string;count:number}[];
  days:{day:string;source:"web"|"desktop";event:string;detail:string;count:number}[];
  counting:boolean;
  /** Why the newest release is not offered for download, when it is not. */
  releaseProblem?:string;
};

export function activityArea(hash:string){
  const area=hash.replace(/^#/,"").split("/")[0];
  if(!area||area==="make")return "studio";
  if(area==="imageedit")return "image";
  return ["video","image","audio","3d","canvas","library","projects","chat"].includes(area)?area:"other";
}
export function useHostedProfile(id:string|undefined){
  const [record,setRecord]=useState<Profile>();
  const [failed,setFailed]=useState(false);
  const profile=id&&record?.id===id?record:undefined;
  async function refresh(){
    setFailed(false);
    try{
      const data=await request<Profile>("/auth/profile");
      if(data.id!==id)throw Error("The account changed. Reload to continue.");
      setRecord(data);
    }catch(error){setFailed(true);throw error;}
  }
  useEffect(()=>{
    if(id)void refresh().catch(()=>{});
    else setRecord(undefined);
  },[id]);
  useEffect(()=>{
    if(!profile?.sharing)return;
    const seen=new Set<string>();
    function visit(){
      if(document.hidden)return;
      const area=activityArea(location.hash);
      const key=new Date().toISOString().slice(0,10)+area;
      if(seen.has(key))return;
      seen.add(key);
      void request("/auth/profile/usage","POST",{area}).catch(()=>seen.delete(key));
    }
    visit();
    window.addEventListener("hashchange",visit);
    document.addEventListener("visibilitychange",visit);
    return ()=>{window.removeEventListener("hashchange",visit);document.removeEventListener("visibilitychange",visit);};
  },[profile?.sharing,id]);
  return {profile,failed,refresh};
}

export async function accountPhoto(file:File){
  if(!["image/jpeg","image/webp","image/png"].includes(file.type)||file.size>10_000_000)
    throw Error("Choose a PNG, WebP or JPG under 10 MB.");
  const bitmap=await createImageBitmap(file);
  try {
    const canvas=document.createElement("canvas");
    canvas.width=canvas.height=192;
    const side=Math.min(bitmap.width,bitmap.height);
    const context=canvas.getContext("2d");
    if(!context)throw Error("This browser cannot prepare the picture.");
    context.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,192,192);
    return canvas.toDataURL("image/jpeg",0.9);
  } finally {bitmap.close();}
}
export async function exportProfile(){
  const data=await request("/auth/profile/export","POST");
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  const link=document.createElement("a");
  link.href=url;link.download="creativefield-profile.json";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

/** The canvas's quick-access boxes (boxes.ts, user 2026-12-09): load, make, rename, delete, fill and empty. Renames,
 *  deletes and taking an item out show at once and go back if the server refuses; an item put in shows once the server
 *  says what it is (picture or clip). */
import type {Say} from "./CanvasProblems";
import {useCallback,useEffect,useState} from "react";
import {assetUrl,type Call} from "../api";
import {addToBox,boxTile,createBox,deleteBox,listBoxes,renameBox,takeFromBox,type QuickBox} from "../boxes";
import {pictureSrc} from "./viewport";

export function useQuickBoxes({call,workspaceId,onError}:{call:Call;workspaceId:string;onError:Say}){
  const [boxes,setBoxes]=useState<QuickBox[]>([]),[fresh,setFresh]=useState<string>(),[failed,setFailed]=useState("");
  const reload=useCallback(()=>listBoxes(call,workspaceId).then(list=>{setBoxes(list);setFailed("");},e=>setFailed((e as Error).message)),[call,workspaceId]);
  useEffect(()=>{void reload();},[reload]);
  const fail=useCallback((before:QuickBox[],title:string,retry:()=>unknown)=>(e:unknown)=>{setBoxes(before);onError((e as Error).message,title,retry);},[onError]);

  const create=useCallback(async function createNamed(name:string):Promise<string|undefined>{
    try{const made=await createBox(call,workspaceId,name);setBoxes(list=>[...list,made]);return made.id;}catch(e){onError((e as Error).message,"The box was not made",()=>createNamed(name));return undefined;}
  },[call,workspaceId,onError]);
  const rename=useCallback(function renameOne(id:string,name:string){
    const before=boxes;setBoxes(list=>list.map(b=>b.id===id?{...b,name}:b));void renameBox(call,workspaceId,id,name).catch(fail(before,"The box was not renamed",()=>renameOne(id,name)));
  },[boxes,call,workspaceId,fail]);
  const remove=useCallback(function removeBox(id:string){
    const before=boxes;setBoxes(list=>list.filter(b=>b.id!==id));void deleteBox(call,workspaceId,id).catch(fail(before,"The box was not removed",()=>removeBox(id)));
  },[boxes,call,workspaceId,fail]);
  const add=useCallback(async function addOne(id:string,assetId:string):Promise<void>{
    if(boxes.find(b=>b.id===id)?.items.some(i=>i.assetId===assetId))return;
    try{const item=await addToBox(call,workspaceId,id,assetId);setBoxes(list=>list.map(b=>b.id===id&&!b.items.some(i=>i.assetId===item.assetId)?{...b,items:[...b.items,item]}:b));setFresh(item.assetId);}
    catch(e){onError((e as Error).message,"The picture was not put in the box",()=>addOne(id,assetId));}
  },[boxes,call,workspaceId,onError]);
  const take=useCallback(function takeOne(id:string,assetId:string){
    const before=boxes;setBoxes(list=>list.map(b=>b.id===id?{...b,items:b.items.filter(i=>i.assetId!==assetId)}:b));
    void takeFromBox(call,workspaceId,id,assetId).catch(fail(before,"The picture was not taken out of the box",()=>takeOne(id,assetId)));
  },[boxes,call,workspaceId,fail]);

  const tiles=(box:QuickBox)=>box.items.map(item=>boxTile(item,id=>pictureSrc(assetUrl(workspaceId,id),88),id=>assetUrl(workspaceId,id)));
  return {boxes,fresh,failed,reload,tiles,create,rename,remove,add,take};
}

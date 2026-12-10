/** The canvas's quick-access boxes (boxes.ts, user 2026-12-09): load, make, rename, delete, fill and empty. Renames,
 *  deletes and taking an item out show at once and go back if the server refuses; an item put in shows once the server
 *  says what it is (picture or clip). */
import {useCallback,useEffect,useState} from "react";
import {assetUrl,type Call} from "../api";
import {addToBox,boxTile,createBox,deleteBox,listBoxes,renameBox,takeFromBox,type QuickBox} from "../boxes";
import {pictureSrc} from "./viewport";

export function useQuickBoxes({call,workspaceId,onError}:{call:Call;workspaceId:string;onError:(message:string)=>void}){
  const [boxes,setBoxes]=useState<QuickBox[]>([]),[fresh,setFresh]=useState<string>();
  useEffect(()=>{void listBoxes(call,workspaceId).then(setBoxes).catch(()=>{});},[call,workspaceId]);
  const fail=useCallback((before:QuickBox[])=>(e:unknown)=>{setBoxes(before);onError((e as Error).message);},[onError]);

  const create=useCallback(async(name:string)=>{
    try{const made=await createBox(call,workspaceId,name);setBoxes(list=>[...list,made]);return made.id;}catch(e){onError((e as Error).message);return undefined;}
  },[call,workspaceId,onError]);
  const rename=useCallback((id:string,name:string)=>{
    const before=boxes;setBoxes(list=>list.map(b=>b.id===id?{...b,name}:b));void renameBox(call,workspaceId,id,name).catch(fail(before));
  },[boxes,call,workspaceId,fail]);
  const remove=useCallback((id:string)=>{
    const before=boxes;setBoxes(list=>list.filter(b=>b.id!==id));void deleteBox(call,workspaceId,id).catch(fail(before));
  },[boxes,call,workspaceId,fail]);
  const add=useCallback(async(id:string,assetId:string)=>{
    if(boxes.find(b=>b.id===id)?.items.some(i=>i.assetId===assetId))return;
    try{const item=await addToBox(call,workspaceId,id,assetId);setBoxes(list=>list.map(b=>b.id===id&&!b.items.some(i=>i.assetId===item.assetId)?{...b,items:[...b.items,item]}:b));setFresh(item.assetId);}
    catch(e){onError((e as Error).message);}
  },[boxes,call,workspaceId,onError]);
  const take=useCallback((id:string,assetId:string)=>{
    const before=boxes;setBoxes(list=>list.map(b=>b.id===id?{...b,items:b.items.filter(i=>i.assetId!==assetId)}:b));
    void takeFromBox(call,workspaceId,id,assetId).catch(fail(before));
  },[boxes,call,workspaceId,fail]);

  const tiles=(box:QuickBox)=>box.items.map(item=>boxTile(item,id=>pictureSrc(assetUrl(workspaceId,id),88),id=>assetUrl(workspaceId,id)));
  return {boxes,fresh,tiles,create,rename,remove,add,take};
}

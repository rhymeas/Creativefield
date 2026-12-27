/* FotoField's two splitting actions of the Layers menu: Cut out subject (one RGBA layer from the matte model) and
   Decompose into layers (Clean plate, Foreground cutout, Text / graphics). Both read the routes they are given
   (src/image/editor/edit-routes.ts) and never name a model; each lands as one undo step and keeps the original. */
import {useEffect,useRef,type Dispatch,type MutableRefObject,type SetStateAction} from "react";
import {assetUrl,type Asset,type Call,type Run} from "../../team/api";
import {commit,updateLayer,type Doc,type History,type Layer} from "./doc";
import {blankCanvas,loadBitmap,setBitmap} from "./bitmaps";
import {layerCanvas} from "./render";
import {addAiResultLayer} from "./ai-layer";
import {decomposeDoc,flatDoc} from "./layer-pixel-ops";
import {askAhead,withAnswers,type DecomposeAhead} from "../decompose-ahead";
import {imageSignature} from "./region-tools";
import {keepSourceAlpha} from "./matting";
import type {AiMode} from "./ai";
import type {InpaintRoute} from "./ImageEditor";
import type {useEditorProblems} from "./use-editor-problems";
import {layerRunner,usesWordSearch} from "../layer-blocks";
import {conceptAsker} from "../concepts-client";
import {quickEditor} from "../quick-edit-client";
import {useUncoverCompletion} from "./uncover-complete";

export type LayerSplitDeps={
  doc:Doc|null;layer:Layer|null|undefined;liveDoc:MutableRefObject<Doc|null>;alive:MutableRefObject<boolean>;workspaceId:string;
  segment?:InpaintRoute;matte?:InpaintRoute;
  /** Decompose's soft object edges and its redraw (layer blocks `edges` and `draw`, src/image/layer-blocks.ts). */
  edges?:InpaintRoute;draw?:InpaintRoute;
  /** The masked Remove route: with it the clean plate is made the way Remove works, the edit route as fallback. */
  precision?:InpaintRoute;
  /** Fills a masked area from its surroundings with no prompt (LaMa): the background's first fill. */
  remove?:InpaintRoute;call:Call;
  /** Busy, read-only or signed out: nothing starts. */
  locked:boolean;
  uploadPng:(canvas:HTMLCanvasElement,kind:"image"|"mask",name:string)=>Promise<Asset>;
  runAndWait:(route:InpaintRoute,inputs:Record<string,string>,extra:Record<string,unknown>)=>Promise<Run|null>;
  setAiBusy:(mode:AiMode|null)=>void;clearOverlay:()=>void;setHist:Dispatch<SetStateAction<History|null>>;
  clearThumbs:()=>void;refreshBitmaps:()=>void;
  /** Success only; a failure goes to `problems`. */toast:(text:string)=>void;problems:Pick<ReturnType<typeof useEditorProblems>,"fail"|"need"|"clear">;
};

export function useLayerSplitActions(deps:LayerSplitDeps){
  const {liveDoc,alive,workspaceId,matte,uploadPng,runAndWait,toast,problems}=deps;
  /* Try again runs with the state of the latest render. */
  const latest=useRef({cutOutSubject,decomposeLayers});
  const watchCovered=useUncoverCompletion(deps);
  const finished=async(route:InpaintRoute,inputs:Record<string,string>,extra:Record<string,unknown>={})=>{
    const done=await runAndWait(route,inputs,extra);
    /* Cancelled by the person: said as such, so no card. */
    if(done?.state==="canceled")throw new Error("Cancelled");
    return !done||!alive.current||done.state!=="succeeded"?null:done.output_ids[0]??null;
  };
  /** Put the new layers in as one undo step, unless the picture changed while the model ran. */
  const land=(signature:string,make:(live:Doc)=>Doc):boolean=>{
    if(!alive.current||!liveDoc.current||imageSignature(liveDoc.current)!==signature)return false;
    const next=make(liveDoc.current);
    deps.clearThumbs();deps.setHist(h=>(h&&imageSignature(h.present)===signature?commit(h,next):h));deps.refreshBitmaps();
    return true;
  };
  const stored=(prefix:string,canvas:HTMLCanvasElement)=>{const key=`bmp:${prefix}-${crypto.randomUUID()}`;setBitmap(key,canvas);return key;};

  /** The selected layer's subject as its own RGBA layer on top; the layer itself is hidden, not changed. */
  async function cutOutSubject(){
    const {doc,layer}=deps;
    if(!doc||!layer||layer.kind==="adjust"||!matte||deps.locked)return;
    const snapshot=doc,signature=imageSignature(snapshot),source=layerCanvas(snapshot,layer);
    if(!source){problems.need("The subject was not cut out","The selected layer is still loading. Try again in a moment.");return;}
    problems.clear();deps.setAiBusy("modify");
    try{
      const uploaded=await uploadPng(source,"image",`cutout-source-${Date.now()}.png`);
      const out=await finished(matte,{source_image:uploaded.id});
      if(!alive.current)return;
      if(!out)throw new Error("The cut-out did not finish.");
      const {bitmap}=await loadBitmap(assetUrl(workspaceId,out));
      const {width,height}=snapshot,result=blankCanvas(width,height),context=result.getContext("2d",{willReadFrequently:true})!;
      context.drawImage(bitmap,0,0,width,height);
      const pixels=context.getImageData(0,0,width,height);
      const kept=keepSourceAlpha(pixels.data,source.getContext("2d",{willReadFrequently:true})!.getImageData(0,0,width,height).data);
      if(!kept)throw new Error("No subject was found on this layer.");
      context.putImageData(pixels,0,0);
      const landed=land(signature,live=>updateLayer(addAiResultLayer(live,stored("cutout",result),`${layer.name} cut-out`),layer.id,{visible:false}));
      if(landed)toast("Subject cut out as its own layer. The original layer is hidden.");else changed("The subject was not cut out",()=>latest.current.cutOutSubject());
    }catch(error){problems.fail("The subject was not cut out",error,{retry:()=>latest.current.cutOutSubject()});}
    finally{if(alive.current){deps.setAiBusy(null);deps.clearOverlay();}}
  }

  /* The shared layer blocks (src/image/layer-blocks.ts): the same models Canvas splits a picture with. */
  const models=()=>layerRunner({blocks:{objects:deps.segment,edges:deps.edges,fill:deps.remove,plate:deps.precision,draw:deps.draw},
    runAndWait,alive:()=>alive.current,workspaceId,call:deps.call,concepts:usesWordSearch()?conceptAsker(workspaceId,deps.segment?.workerId):undefined,
    quick:quickEditor(workspaceId,deps.segment?.workerId)});
  const ahead=useRef<DecomposeAhead|null>(null);
  /* The warm edges and fill take about 9 s to start, longer than anyone takes to reach Decompose: they are woken when
     the editor opens (building the runner wakes them) and end by themselves after 5 idle minutes. */
  const quickPacks=`${deps.edges?.manifest.id}|${deps.remove?.manifest.id}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(()=>{if(!deps.locked)models();},[workspaceId,quickPacks,deps.segment?.workerId]);
  /** Decompose asked ahead (src/image/decompose-ahead.ts): the Layers menu calls this when the pointer comes over it,
   *  so the picture is stored and read before Decompose is clicked. Once per picture. */
  function prepareDecompose(){
    const {doc}=deps;
    if(!doc||deps.locked)return;
    const signature=imageSignature(doc);
    if(ahead.current?.signature===signature)return;
    const runner=models();
    if(!runner)return;
    const flat=flatDoc(doc);
    ahead.current=askAhead(signature,runner,()=>uploadPng(flat,"image",`decompose-src-${Date.now()}.png`).then(asset=>asset.id));
  }

  /** Split the current flat image into Clean plate, one layer per object (edges from the matte model when one is
   *  ready), and optional Text layers, in one undoable step. */
  async function decomposeLayers(){
    const {doc}=deps;
    if(!doc||deps.locked)return;
    const runner=models();
    if(!runner)return;
    const snapshot=doc,signature=imageSignature(snapshot);
    problems.clear();prepareDecompose();
    const early=ahead.current?.signature===signature?ahead.current:undefined;
    deps.setAiBusy("modify");
    try{
      const sourceId=(await early?.sourceId)??undefined;
      const out=await decomposeDoc(snapshot,assetId=>assetUrl(workspaceId,assetId),{...withAnswers(runner,early),uploadPng:(canvas,kind,name)=>uploadPng(canvas,kind,name)},sourceId);
      const plateKey=stored("decomp-plate",out.cleanPlate);
      const textKey=out.text?stored("decomp-text",out.text):null,objectKeys=out.objects.map(object=>stored("decomp-fg",object));
      const landed=land(signature,live=>{
        let next=addAiResultLayer(live,plateKey,"Clean plate");
        /* A text layer an object covers (a hand on a poster) lies under the objects. */
        if(textKey&&out.textBelow)next=addAiResultLayer(next,textKey,"Text / graphics");
        objectKeys.forEach((key,index)=>{next=addAiResultLayer(next,key,out.names[index]??`Object ${index+1}`);});
        return textKey&&!out.textBelow?addAiResultLayer(next,textKey,"Text / graphics"):next;
      });
      /* Covered parts are drawn when a layer in front moves away, not now (src/image/editor/uncover-complete.ts). */
      if(landed)watchCovered((out.covered??[]).flatMap(one=>{
        const covered=one.layer==="text"?textKey:objectKeys[one.layer];
        return covered?[{covered,front:one.front.map(index=>objectKeys[index]),complete:one.complete}]:[];
      }));
      if(landed)toast(`Decomposed into Clean plate, ${out.names.join(", ")}${out.text?" and Text":""}`);else changed("The picture was not split into layers",()=>latest.current.decomposeLayers());
      /* The layers came back with the fast fill: the redrawn background follows by itself, as one more undo step,
         while that Clean plate layer is still there. */
      if(landed&&out.improvedPlate)void out.improvedPlate.then(better=>{
        if(!better||!alive.current||!liveDoc.current)return;
        const plate=liveDoc.current.layers.find(layer=>layer.src===plateKey);
        if(!plate)return;
        const key=stored("decomp-plate",better);
        deps.clearThumbs();deps.setHist(h=>h&&h.present.layers.some(layer=>layer.id===plate.id)?commit(h,updateLayer(h.present,plate.id,{src:key})):h);deps.refreshBitmaps();
        toast("Clean plate redrawn.");
      });
    }catch(error){ahead.current=null;problems.fail("The picture was not split into layers",error,{retry:()=>latest.current.decomposeLayers()});}
    finally{if(alive.current){deps.setAiBusy(null);deps.clearOverlay();}}
  }
  function changed(title:string,run:()=>unknown){problems.need(title,"The picture changed while this was running.",{action:{label:"Try again",run}});}
  latest.current={cutOutSubject,decomposeLayers};
  return {cutOutSubject,decomposeLayers,prepareDecompose};
}

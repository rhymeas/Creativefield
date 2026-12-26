/** Canvas mode's Workbench (, rule 81), set up as a workbench: pictures, videos and 3D cards on an infinite
 *  canvas; blocks wired to them; results land to the right. Everything a block runs is an ordinary run of the shared
 *  pipeline (`blocks.ts`), filed under this board, so it is also in the Library and in Jobs. */
import {lazy,startTransition,Suspense,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent} from "react";
import {MAX_PICTURES} from "../../capabilities/reference-ports";
import {ArrowLeft,Box as Box3D,Gem,Grid2x2,PencilLine,BookmarkPlus,Layers,MoreHorizontal,Repeat,Type,CircleHelp,Copy,Download,LayoutGrid,LayoutPanelLeft,Maximize2,Pipette,Scissors,Trash2,MousePointer2,Plus,Redo2,SquareDashed,StickyNote,Undo2} from "lucide-react";
import {clipboardFiles,isCanvasMoving,whenCanvasIdle,WorkbenchEdgeHints,ContextMenu,MenuButton,PromptHelp,OrbitLoader,RenameText,ShortcutSheet,WorkbenchTip,WorkbenchText,WorkbenchSketch,WorkbenchSketchPad,TextField,ResultSlot,SparkleLoader,chooseDeviceFiles,WorkbenchMedia,Button,Dialog,EmptyState,IconButton,Meta,Notice,PillMenu,ShimmerText,WorkbenchBar,WorkbenchCorner,WorkbenchDivider,WorkbenchFar,WorkbenchFrame,WorkbenchMarquee,WorkbenchMaskOverlay,WorkbenchFloat,WorkbenchFolder,WorkbenchMenu,WorkbenchNote,WorkbenchNoteColors,WorkbenchStage,WorkbenchSwatch,WorkbenchTool,WorkbenchToolbar,WorkbenchWires,MediaViewer,fitView,toScreen,toWorld,zoomAt,type WorkbenchView,type WorkbenchWire} from "../../ds";
import {expandPromptText,templateFromPictures} from "../prompt-enhance";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {beginCanvasEdit,takeCanvasEdit,takeCanvasFocus} from "../reference-return";
import {iterationLayers} from "./iterations";
import {assetUrl,postRun,workspacePath,type Call,type Project,type Run,type Worker,type Workspace} from "../api";
import {readPngRecipe} from "../png-recipe";
import {rebuildBlockFromPngRecipe,rebuildBlockFromRun} from "./rebuild";
import {noteModifyPrompt,noteTargetPicture,strokesToMotionPrompt} from "./spatial-intent";
import {composerReadyWorker} from "../state";
import {toolGap} from "../tool-gap";
import {useToolInstall} from "../ToolInstall";
import {pasteItems,reorder,reorderInput,addBlock,addItems,arrange,bounds,connect,connectProblem,disconnect,duplicate,growBlock,inputsOf,isBlock,isMedia,itemById,mediaSize,moveItems,newItemId,placeResults,placeSwatches,removeItems,updateItem,within,wrapSection,type BlockItem,type BlockType,type Board,type Item,type MediaItem,type NoteItem,type RunOutput} from "./board";
import {expectedRuns,isStarting,resultKind,startingOutputs,useStarting} from "./starting";
import {BLOCKS,materialParts,blockModel,blockModels,blockProblemDetail,blockRunBodies,blockTask,continueVideoModel,pendingAspect,pictureInputs,canFeed,isClipFrame,prepare3DViewRun} from "./blocks";
import {uploadAsset} from "./boards-api";
import {usePhoneLink} from "./PhoneUpload";
import {useMaterialLibrary} from "./useMaterialLibrary";
import {useQuickBoxes} from "./useQuickBoxes";
import {CanvasShelf} from "./CanvasShelf";
import {MATERIAL_TRAY,dropTipShows,trayAt,trayRects,type TrayRect} from "./shelf";
import {PerformanceSlot} from "../performance";
import {PictureDetails} from "./PictureDetails";
import {resizeBox,scaleGroup,type Corner,type GroupPart} from "./resize";
import {storyboardRunId,useKeyframeNode} from "./useKeyframeNode";
import {useEdgeHints} from "./useEdgeHints";
import {boardMenuItems} from "./context-menu";
import {FOLDER_SIZE,drawOrder,foldGroup,forgetRun,ghostId,groupItems,hiddenInFolders,inside,moveSpot,splitGhosts,topItemAt,type SectionItem} from "./board";
import {SKETCH_INKS,SKETCH_WIDTH_PX,addPoint,findSketchUnderlay,sketchFile,snapPoint,strokePath,type SketchInk,type Stroke} from "./sketch";
import {isOriginal,pictureSrc,progressiveItems,seenFar,viewRect,visibleItems} from "./viewport";
import {inHiddenScreen} from "../kept-screens";
import {MAX_STYLE_PICTURES,listStyles,markStyleTrained,saveStyle,styleInputs,styleRun,type SavedStyle} from "./styles";
import {MESH_FORMATS,type MeshFormat} from "../../image/mesh-export";
import {turntable,viewsFrom3D} from "./PipelineActions";
import {ClipFrameButtons} from "./ClipFrameButtons";
import {dockAt,dockTarget} from "./drag-dock";
import {subjectForMesh} from "./subject";import {awaitRun} from "../run-poll";
import {CanvasBlockCard,blockIcons,extraIcons} from "./CanvasBlockCard";
import {dropStageText,type DropStage} from "./drop-stage";
import {readPalette} from "./palette";
import {useMaterialDrop} from "./useMaterialDrop";
import {useBoard} from "./useBoard";
import {pictureMenu} from "./picture-menu";
import {usePixelSize} from "./usePixelSize";
import {useRunModel} from "./useRunModel";
import {useDropEmptyText} from "./useDropEmptyText";
import {runWorking,useBoardRuns} from "./useBoardRuns";
import {WEB_CANVAS_CLIP_MIME,writeImageToClipboard} from "./clipboard-image";
import {clipSeconds,useCanvasActions} from "./useCanvasActions";
import {useSheetSource} from "../../image/useSheetSource";
import {RunDevelop} from "../RunDevelop";
import type {DropperAspect} from "./blocks";
import {FOUR_K,nativeFourK,offersFourK} from "./four-k";
import {selectedRestorer,pendingFinish} from "./restoration";
import {manualUpscalers} from "../picture-upscale";
import {useFourK} from "./useFourK";
import {applyReturnedCanvasEdit} from "./returned-edit";
import {CANVAS_CLIP_MIME,CANVAS_CLIP_PREFIX,canvasClip,copyBoardItems} from "./canvas-copy";
import {CANVAS_SHORTCUTS as SHORTCUTS} from "./canvas-shortcuts";
import {useBatchedPorts,useStageSize} from "./useStageLayout";

const DROPPER_LABELS:Record<DropperAspect,string>={style:"Style",colors:"Colours",environment:"Setting"};


const TIP_KEY="cf.canvas.tip.material-drop";
/** Back from FotoField: the edited picture fills the view, up to this zoom, with this much room (px) for its toolbar. */
const FOCUS_ZOOM=4,FOCUS_MARGIN=96;
const OrbitPreview=lazy(()=>import("../../image/OrbitPreview").then(m=>({default:m.OrbitPreview})));
const Studio3DViewer=lazy(()=>import("../../image/Studio3DViewer").then(m=>({default:m.Studio3DViewer})));
type Menu={at:{x:number;y:number};world:{x:number;y:number};inputs:string[];kind:"handle"|"insert";/** The + handle the wire came from: it stays drawn to the menu. */from?:string};
type Drag={kind:"resize";id:string;corner:Corner;start:{x:number;y:number};box:{x:number;y:number;w:number;h:number};keep:boolean;/** Several picked: all scale together. */group?:GroupPart[]}|{kind:"move";ids:string[];start:{x:number;y:number};last:{x:number;y:number};moved:boolean;/** Pressed inside a larger selection: a click without moving picks only this. */pick?:string}|{kind:"spotsize";runId:string;corner:Corner;start:{x:number;y:number};box:{x:number;y:number;w:number;h:number}}|{kind:"marquee";start:{x:number;y:number};end:{x:number;y:number};add:boolean}|{kind:"wire";from:string;to:{x:number;y:number}}|{kind:"spot";runId:string;grab:{x:number;y:number}};

export function CanvasBoard({workspace,project,call,canEdit,boardId,title,catalogue,ready,workers,onBack,onRename}:{
  workspace:Workspace;project:Project;call:Call;canEdit:boolean;boardId:string;title:string;
  catalogue:CapabilityManifestV2[];/** Every ready capability. */ready:readonly CapabilityManifestV2[];workers:Worker[];onBack:()=>void;/** Double-click the board's name to rename it (rule 84). */onRename?:(title:string)=>void;
}){
  const stage=useRef<HTMLDivElement>(null);
  const {state,change,checkpoint,undo,redo,flush}=useBoard(call,workspace.id,boardId,()=>isCanvasMoving()||inHiddenScreen(stage.current));
  const board=state.status==="ready"?state.board:undefined;
  const place=useCallback((update:(b:Board)=>Board)=>change(update,false),[change]);
  const activeDropRunsRef=useRef<ReadonlySet<string>>(new Set());
  const {runs,error:runsError}=useBoardRuns(call,workspace.id,boardId,board,place,activeDropRunsRef);
  const [dropper,setDropper]=useState<{aspect:DropperAspect;source?:string}|null>(null);
  /** Workflow titles by id, for the Details panel. */
  const titles=useMemo(()=>Object.fromEntries(catalogue.map(m=>[m.id,m.title])),[catalogue]);
  const {starting,begin}=useStarting();/* a placeholder the moment a run is asked for (starting.ts) */
  const actions=useCanvasActions({board,change,runs,ready,catalogue,workers,call,workspaceId:workspace.id,projectId:project.id,boardId,onError:message=>setError(message),begin});
  /* Resolution 4K: the canvas upscaler enlarges each result of a 4K card once it lands (four-k.ts). */
  const upscaler=actions.pictureModel("upscale",[]);
  const restorers=manualUpscalers(ready,workers).filter(m=>m.manualUpscale?.restoration);
  useFourK({board,change,runPicture:actions.runPicture,upscaler,canEdit,restorers});
  const install=useToolInstall({call,workspace,workers,canInstall:canEdit});
  const sheetSource=useSheetSource({call,workspaceId:workspace.id});
  /* Keyframes node: Studio's Keyframes pipeline on the canvas (useKeyframeNode.ts). */
  const keyframeNode=useKeyframeNode({board,change,place,call,workspaceId:workspace.id,projectId:project.id,workers,onError:message=>setError(message)});
  /* Material drop: carry a picture or a file onto a part of another picture (useMaterialDrop.tsx). */
  /* The board's zoom when a drop's result lands, so the result is decoded at the copy the board will draw. */
  const zoomRef=useRef(1);
  const drop=useMaterialDrop({board,change,ready,workers,call,workspaceId:workspace.id,projectId:project.id,boardId,onError:message=>setError(message),
    shownSrc:(assetId,width)=>pictureSrc(assetUrl(workspace.id,assetId),width*zoomRef.current,window.devicePixelRatio||1)});
  activeDropRunsRef.current=useMemo(()=>new Set(drop.waiting.map(w=>w.runId).filter((id):id is string=>!!id)),[drop.waiting]);
  /* Material part maps are primed strictly on user intent (selecting a picture, hovering the shelf, dragging a picture or file), never automatically on reload so initial pan/zoom stay free of /part-grid and full-res original fetches. */
  const copyPictureToClipboard=async(item:MediaItem)=>{if(!await writeImageToClipboard(assetUrl(workspace.id,item.assetId)))setError("Could not copy that image to the clipboard.");};
  const copySelection=(ids:readonly string[],data?:DataTransfer|null)=>{if(board)copyBoardItems(board,ids,project.id,id=>assetUrl(workspace.id,id),data);};
  const pointerAt=useRef<{x:number;y:number}|null>(null);
  const pasteAt=(at:{x:number;y:number})=>{const clip=canvasClip(project.id);if(!clip)return;let made:string[]=[];change(b=>{const r=pasteItems(b,clip,at);made=r.ids;return r.board;});setTimeout(()=>setSelected(made));};
  /** The topmost picture under a world point. */
  /** The pictures on screen, nearest to a point first (what a carried material may land on). */
  const picturesInView=(near:{x:number;y:number;w?:number;h?:number},except?:string)=>board?visibleItems(board.items,viewRect(view,size()),new Set()).filter((i):i is MediaItem=>isMedia(i)&&i.kind==="image"&&i.id!==except)
    .sort((a,b)=>Math.hypot(a.x-near.x,a.y-near.y)-Math.hypot(b.x-near.x,b.y-near.y)):[];
  const pictureAt=(at:{x:number;y:number})=>board?[...board.items].reverse().find((i):i is MediaItem=>isMedia(i)&&i.kind==="image"&&!hidden.has(i.id)&&at.x>=i.x&&at.x<=i.x+i.w&&at.y>=i.y&&at.y<=i.y+i.h):undefined;
  const [view,setView]=useState<WorkbenchView>({x:120,y:120,zoom:1}),[selected,setSelected]=useState<string[]>([]),[drag,setDrag]=useState<Drag|null>(null);
  useEffect(()=>{const one=selected.length===1&&board?itemById(board,selected[0]):undefined;if(isMedia(one)&&one.kind==="image")drop.prime([one]);},[selected]); // eslint-disable-line react-hooks/exhaustive-deps -- a selected picture is read ahead of a material drop
  /* The … menu of a selection: where it opens and for which items. */
  /* The right-click / … menu: the selection's (ids) or, on empty ground, the board's at that world point. */
  const [more,setMore]=useState<{x:number;y:number;ids:string[];at?:{x:number;y:number}}|null>(null);
  const [tipOpen,setTipOpen]=useState(()=>{try{return !localStorage.getItem(TIP_KEY);}catch{return false;}});
  const [menu,setMenu]=useState<Menu|null>(null),[query,setQuery]=useState(""),[editing,setEditing]=useState<string|null>(null),[hover,setHover]=useState<string|null>(null),[renaming,setRenaming]=useState<string|null>(null);
  useDropEmptyText(editing,change);
  /* Saved styles: the workspace's named picture sets the Style block can learn from on any board. */
  /* Where each block's ports sit (measured by the block, batched per frame), and what the pointer is over: wires land on their input row and wake. */
  const {ports,reportPorts}=useBatchedPorts(),[pointerOn,setPointerOn]=useState<string|null>(null);
  const handleStageView=useCallback((next:WorkbenchView)=>{startTransition(()=>setView(next));},[]);
  const [styles,setStyles]=useState<SavedStyle[]>([]),[styleDialog,setStyleDialog]=useState<{blockId:string;assetIds:string[];name:string}|null>(null);
  useEffect(()=>{void listStyles(call,workspace.id).then(setStyles).catch(()=>{});},[call,workspace.id]);
  /* The material library: saved materials as tiles (bottom left) to drag onto parts; a picture saves itself as one,
     and gets its extracted swatch in the background (useMaterialLibrary). */
  const [materialDialog,setMaterialDialog]=useState<{assetId:string;name:string}|null>(null);
  const library=useMaterialLibrary({call,workspaceId:workspace.id,projectId:project.id,boardId,ready,catalogue,workers,onError:message=>setError(message)});
  const saveAsMaterial=(assetId:string,name:string)=>void library.save(assetId,name);
  /* Desktop files dropped on the tray are uploaded and saved under their file names. */
  const boxes=useQuickBoxes({call,workspaceId:workspace.id,onError:message=>setError(message)});
  const boxFiles=async(boxId:string,files:File[])=>{for(const file of files){try{const asset=await uploadAsset(call,workspace.id,project.id,file);await boxes.add(boxId,asset.id);}catch(e){setError((e as Error).message);}}};
  const materialFiles=async(files:File[])=>{for(const file of files){try{const asset=await uploadAsset(call,workspace.id,project.id,file);saveAsMaterial(asset.id,file.name.replace(/\.[^.]+$/,""));}catch(e){setError((e as Error).message);}}};
  const [error,setError]=useState(""),[blockErrors,setBlockErrors]=useState<Record<string,string>>({}),[sending,setSending]=useState<string[]>([]),[uploading,setUploading]=useState(0),[viewer,setViewer]=useState<MediaItem|null>(null),[model3d,setModel3d]=useState<MediaItem|null>(null),[details,setDetails]=useState<MediaItem|null>(null),[help,setHelp]=useState(false);
  const setBlockError=(id:string,msg:string|null)=>setBlockErrors(old=>{if(!msg){if(!(id in old))return old;const{[id]:_,...rest}=old;return rest;}return old[id]===msg?old:{...old,[id]:msg};});
  const fitted=useRef(false),[pixels,setPixels]=useState<Record<string,string>>({}),[trayNear,setTrayNear]=useState<string|null>(null);
  const {stageSize,stageRectRef}=useStageSize(stage,!!board);
  const url=(item:MediaItem)=>assetUrl(workspace.id,item.assetId);
  const size=()=>({w:stage.current?.clientWidth||stageSize.w||1200,h:stage.current?.clientHeight||stageSize.h||800});
  const effectiveView=useMemo(()=>!fitted.current&&board?.items.length?fitView(bounds(board.items),stageSize):view,[board,stageSize,view]);
  zoomRef.current=effectiveView.zoom;
  const centre=()=>toWorld(view,{x:size().w/2,y:size().h/2});

  /* When Canvas stays mounted via Keep-Alive, re-check FotoField return tickets whenever the user navigates back here. */
  const [returnTick,setReturnTick]=useState(0);
  useEffect(()=>{
    const onHash=()=>{if(location.hash.startsWith("#canvas"))setReturnTick(n=>n+1);};
    addEventListener("hashchange",onHash);
    return()=>removeEventListener("hashchange",onHash);
  },[]);

  /* Open where the work is synchronously before first paint so initial thumbnails fetch at the fitted zoom (never double-fetching). */
  useLayoutEffect(()=>{
    if(!board)return;
    const focusId=takeCanvasFocus(boardId);
    const focused=focusId?itemById(board,focusId):undefined;
    if(!fitted.current){
      fitted.current=true;
      if(focused){setView(fitView(bounds([focused]),size(),FOCUS_MARGIN,FOCUS_ZOOM));setSelected([focused.id]);return;}
      if(board.items.length)setView(fitView(bounds(board.items),size()));
      return;
    }
    if(focused){setView(fitView(bounds([focused]),size(),FOCUS_MARGIN,FOCUS_ZOOM));setSelected([focused.id]);}
  },[board,boardId,returnTick]);

  /** Enter FotoField editor mode for a Canvas image and remember this board item for the return trip. */
  function openInEditor(item:MediaItem){
    if(item.kind!=="image"||!canEdit)return;
    beginCanvasEdit({workspaceId:workspace.id,boardId,itemId:item.id,itemName:item.name,sourceAssetId:item.assetId,returnHash:`canvas/${boardId}`,layers:board?iterationLayers(board,item.id):undefined});
    void flush();
    location.hash=`imageedit/layers/${encodeURIComponent(item.assetId)}`;
  }

  /* Apply an edit saved in FotoField when returning from double-click editor mode. */
  useEffect(()=>{
    if(!board||!canEdit)return;
    const returned=takeCanvasEdit(boardId);
    if(!returned)return;
    const owner=itemById(board,returned.itemId);
    if(!isMedia(owner))return;
    void measure(assetUrl(workspace.id,returned.assetId),"image").catch(()=>owner.w/Math.max(1,owner.h)).then(aspect=>{
      let selectedId:string|undefined,focusIds:string[]=[];
      if(returned.mode!=="copy")checkpoint();
      change(b=>{
        const applied=applyReturnedCanvasEdit(b,returned,aspect);
        selectedId=applied.selectedId;focusIds=applied.focusIds;
        return applied.board;
      },returned.mode==="copy");
      if(selectedId)setSelected([selectedId]);
      setTimeout(()=>{
        change(latest=>{
          const items=focusIds.map(id=>itemById(latest,id)).filter((i):i is Item=>!!i);
          if(items.length)setView(fitView(bounds(items),size(),FOCUS_MARGIN,FOCUS_ZOOM));
          return latest;
        },false);
      },0);
    });
  },[board,returnTick]); // eslint-disable-line react-hooks/exhaustive-deps -- consume once when board loads or returns from editor

  /* ── adding things ── */
  async function addFiles(files:File[],at:{x:number;y:number}){
    if(!canEdit)return;
    const usable=files.filter(f=>/^(image|video)\//.test(f.type)||/\.(glb|gltf)$/i.test(f.name));
    if(!usable.length){setError("Drop pictures, videos or .glb 3D files.");return;}
    setUploading(n=>n+usable.length);
    let x=at.x;
    for(const f of usable){
      try{
        const asset=await uploadAsset(call,workspace.id,project.id,f);
        const kind=f.type.startsWith("video/")?"video":f.type.startsWith("image/")?"image":"model";
        const aspect=kind==="model"?1:await measure(assetUrl(workspace.id,asset.id),kind);
        const box={x,y:at.y,...mediaSize(aspect)};x+=box.w+24;
        const item:MediaItem={id:newItemId("m"),kind,assetId:asset.id,name:f.name.replace(/\.[^.]+$/,""),...box};
        change(b=>addItems(b,[item]));setSelected([item.id]);
      }catch(e){setError((e as Error).message);}
      finally{setUploading(n=>n-1);}
    }
  }
  /* A crop made in the full view stays on the board: the cropped copy (the original stays in the Library) replaces the
     picture in place, keeping its width; one undo step brings the original back. */
  async function rebuildFromPicture(pic:MediaItem){
    if(!board||!canEdit)return;
    try{
      if(pic.runId&&!pic.runId.startsWith("frame-")&&!pic.runId.startsWith("render-")){
        const run=await call<Run>(workspacePath(workspace.id,`runs/${encodeURIComponent(pic.runId)}`));
        let nextId="";
        checkpoint();
        change(b=>{const made=rebuildBlockFromRun(b,pic,run,catalogue);nextId=made.blockId;return made.board;});
        if(nextId)setSelected([nextId]);
        return;
      }
      if(pic.kind==="image"){
        const response=await fetch(url(pic),{credentials:"include"});
        if(!response.ok)throw new Error("Could not read image metadata.");
        const recipe=readPngRecipe(new Uint8Array(await response.arrayBuffer()));
        if(!recipe){setError("No generation recipe was found in this file.");return;}
        let nextId="";
        checkpoint();
        change(b=>{const made=rebuildBlockFromPngRecipe(b,pic,recipe);nextId=made.blockId;return made.board;});
        if(nextId)setSelected([nextId]);
      }
    }catch(e){setError((e as Error).message);}
  }
  async function cropOnBoard(file:File){
    const item=viewer;if(!item||!canEdit)return;
    const asset=await uploadAsset(call,workspace.id,project.id,file),aspect=await measure(assetUrl(workspace.id,asset.id),"image");
    change(b=>{const current=itemById(b,item.id);return isMedia(current)?updateItem<MediaItem>(b,item.id,{assetId:asset.id,h:Math.round(current.w/aspect)}):b;});
    return {src:assetUrl(workspace.id,asset.id),name:file.name};
  }
  /* Delete: board items go; a selected placeholder cancels its run on the worker (which frees it) and leaves the board. */
  /** Group the picked items (Ctrl+G, or the selection menu) and name the group in place. */
  function groupSelection(ids:readonly string[]){
    if(!canEdit)return;let made="";
    change(x=>{const r=groupItems(x,splitGhosts(ids).items);made=r.id;return r.board;});
    setTimeout(()=>{if(made){setSelected([made]);setRenaming(made);}});
  }
  function removeSelection(ids:readonly string[]){
    const {items,runs:cancel}=splitGhosts(ids);
    if(items.length)change(x=>removeItems(x,items));
    for(const runId of cancel){
      change(x=>forgetRun(x,runId));
      const render=runId.startsWith("storyboard:")?runId.slice("storyboard:".length):null;
      void call(workspacePath(workspace.id,render?`storyboard-renders/${encodeURIComponent(render)}/cancel`:`runs/${encodeURIComponent(runId)}/cancel`),"POST",{})
        .catch(e=>setError(`Could not stop that run: ${(e as Error).message}`));
    }
    setSelected([]);
    void flush();
  }
  const chooseFiles=(at?:{x:number;y:number})=>{const where=at??centre();void chooseDeviceFiles({accept:"image/*,video/*,.glb,.gltf",multiple:true}).then(files=>{if(files.length)void addFiles(files,where);});};
  const copyRef=useRef<(event:ClipboardEvent)=>void>(()=>{});
  copyRef.current=(event:ClipboardEvent)=>{
    if(isTyping(event.target)||inHiddenScreen(stage.current)||!board||viewer||model3d||details||help||!selected.length)return;
    event.preventDefault();
    copySelection(selected,event.clipboardData);
  };
  const pasteRef=useRef<(event:ClipboardEvent)=>void>(()=>{});
  pasteRef.current=(event:ClipboardEvent)=>{
    if(event.defaultPrevented||isTyping(event.target)||inHiddenScreen(stage.current)||!board||!canEdit||viewer||model3d||details||help)return;
    const data=event.clipboardData;
    const text=data?.getData("text/plain")??"";
    const clipToken=data?.getData(CANVAS_CLIP_MIME)||data?.getData(WEB_CANVAS_CLIP_MIME)||(text.startsWith(CANVAS_CLIP_PREFIX)?text.slice(CANVAS_CLIP_PREFIX.length):"");
    if(clipToken&&canvasClip(project.id,clipToken)){event.preventDefault();pasteAt(pointerAt.current??centre());return;}
    const files=clipboardFiles(data);
    if(files.length){event.preventDefault();void addFiles(files,pointerAt.current??centre());return;}
    if(!text&&canvasClip(project.id)){event.preventDefault();pasteAt(pointerAt.current??centre());}
  };
  useEffect(()=>{
    const copy=(event:ClipboardEvent)=>copyRef.current(event);
    const paste=(event:ClipboardEvent)=>pasteRef.current(event);
    window.addEventListener("copy",copy);window.addEventListener("paste",paste);
    return()=>{window.removeEventListener("copy",copy);window.removeEventListener("paste",paste);};
  },[]);
  const autoSend=useRef<string|null>(null);
  function newBlock(type:BlockType,inputs:string[],at?:{x:number;y:number},prompt="",run=false){
    if(!board)return;
    let id="";change(b=>{const made=addBlock(b,type,inputs,at,prompt);id=made.id;return made.board;});
    setSelected([id]);setMenu(null);setQuery("");
    if(run)autoSend.current=id;
  }
  /* Words typed into the + handle menu make the block and run it at once. */
  useEffect(()=>{const id=autoSend.current,block=id&&board?itemById(board,id):undefined;if(isBlock(block)){autoSend.current=null;void send(block);}},[board]); // eslint-disable-line react-hooks/exhaustive-deps
  /* Free text (key T): placed at the centre, typed straight away. */
  const addText=(at?:{x:number;y:number})=>{const c=at??centre(),id=newItemId("t");change(b=>addItems(b,[{id,kind:"text",text:"",x:c.x-160,y:c.y-30,w:320,h:60}]));setSelected([id]);setEditing(id);};
  /* Sketch (P): strokes with colour ink, straight/perspective snap & optional underlay over a board picture. */
  const [sketch,setSketch]=useState<Stroke[]|null>(null),[sketchInk,setSketchInk]=useState<SketchInk>("ink"),[perspectiveSnap,setPerspectiveSnap]=useState(false);
  const startStroke=(event:ReactPointerEvent<HTMLDivElement>)=>{const p=world(event),straight=event.shiftKey||perspectiveSnap;
    setSketch(s=>s&&[...s,{points:[p],width:SKETCH_WIDTH_PX/view.zoom,ink:sketchInk,straight,timestamps:[event.timeStamp]}]);};
  const extendStroke=(event:ReactPointerEvent<HTMLDivElement>)=>{const raw=world(event);setSketch(s=>{if(!s?.length)return s;const cur=s[s.length-1];
    const center=centre(),span=Math.max(400,size().w/Math.max(0.2,view.zoom)*0.9);
    const pt=snapPoint(cur.points[0],raw,{shift:event.shiftKey||cur.straight,vanishingPoints:perspectiveSnap?[{x:center.x-span,y:center.y},{x:center.x+span,y:center.y}]:undefined});
    return [...s.slice(0,-1),addPoint(cur,pt,view.zoom,event.timeStamp)];});};
  async function finishSketch(){
    const strokes=sketch;setSketch(null);if(!strokes?.length||!canEdit)return;
    setUploading(n=>n+1);
    try{
      const under=board?findSketchUnderlay(strokes,board.items.filter(isMedia)):undefined;
      let underlay:{box:{x:number;y:number;w:number;h:number};source:HTMLImageElement}|undefined;
      if(under){
        const img=new Image();img.crossOrigin="anonymous";img.src=url(under);
        await img.decode().then(()=>{underlay={box:{x:under.x,y:under.y,w:under.w,h:under.h},source:img};}).catch(()=>{});
      }
      const made=await sketchFile(strokes,underlay);if(!made)return;
      const asset=await uploadAsset(call,workspace.id,project.id,made.file),item:MediaItem={id:newItemId("m"),kind:"image",assetId:asset.id,name:under?"Trace sketch":"Sketch",...made.box};
      change(b=>addItems(b,[item]));setSelected([item.id]);
    }catch(e){setError((e as Error).message);}finally{setUploading(n=>n-1);}
  }
  /* Upload from phone (Insert menu): a QR link; what arrives is placed in a row from where the menu opened. */
  const phoneAt=useRef({x:0,y:0}),phonePlaced=useRef(0);
  const placeFromPhone=async(assetId:string,mediaType:string)=>{
    if(mediaType!=="image"&&mediaType!=="video")return;
    const kind=mediaType,n=phonePlaced.current++,at=phoneAt.current;
    const aspect=await measure(assetUrl(workspace.id,assetId),kind).catch(()=>1),box=mediaSize(aspect),id=newItemId("m");
    change(x=>addItems(x,[{id,kind,assetId,x:at.x+n*(box.w+24),y:at.y,...box}]));setSelected([id]);
  };
  const phoneLink=usePhoneLink({call,workspaceId:workspace.id,projectId:project.id,onArrived:item=>void placeFromPhone(item.id,item.mediaType)});
  /* Rule 81: a thing new on the board pops in (uploads, phone files, results), so it is seen landing. */
  const known=useRef<Set<string>|null>(null),[arriving,setArriving]=useState<ReadonlySet<string>>(new Set());
  useEffect(()=>{
    const ids=(board?.items??[]).map(item=>item.id);if(!board)return;
    if(!known.current){known.current=new Set(ids);return;}
    const fresh=ids.filter(id=>!known.current!.has(id));known.current=new Set(ids);if(!fresh.length)return;
    setArriving(old=>new Set([...old,...fresh]));
    const t=setTimeout(()=>setArriving(old=>{const next=new Set(old);for(const id of fresh)next.delete(id);return next;}),700);return()=>clearTimeout(t);
  },[board]);
  const toggleSketch=()=>{if(sketch)void finishSketch();else{setSketch([]);setMenu(null);setDropper(null);setSelected([]);}};
  const addNote=(at?:{x:number;y:number})=>{const c=at??centre(),id=newItemId("n");change(b=>addItems(b,[{id,kind:"note",text:"",x:c.x-110,y:c.y-70,w:220,h:140}]));setSelected([id]);setEditing(id);};

  /* ── running blocks ── */
  const modelFor=(block:BlockItem,inputs:MediaItem[])=>{
    if(block.block==="extend"&&inputs.some(i=>i.kind==="video")){
      const direct=continueVideoModel(ready);
      if(direct&&(!block.model||block.model===direct.id))return direct;
    }
    const task=blockTask(block,inputs);
    return task&&task!=="palette"?blockModel(task,ready,inputs,block.model,block.block):undefined;
  };
  async function send(block:BlockItem){
    if(!board||sending.includes(block.id))return;
    const wired=inputsOf(board,block.id),listed=styleInputs(block,pictureInputs(block,wired),styles),task=blockTask(block,listed),model=modelFor(block,listed);
    if(blockProblemDetail(block,listed,model,catalogue))return;
    /* 4K on a model that offers it now; a card left on 4K after switching to a model that does not draws at that model's default. */
    /* 4K sends the model's largest size (blockRunBodies). A model that finishes at 4K itself is done then; the others'
       pictures go through the upscaler afterwards (fourK). */
    const wantsFourK=block.params.megapixels===FOUR_K&&offersFourK(model,restorers.find(r=>r.id===block.params.restoreWith)??upscaler),fourK=wantsFourK&&nativeFourK(model)===undefined;
    if(block.params.megapixels===FOUR_K&&!wantsFourK){const {megapixels:_,...params}=block.params;block={...block,params};}
    setSending(s=>[...s,block.id]);setBlockError(block.id,null);
    const end=task==="palette"||task==="video.keyframes"?undefined:begin(block.id,expectedRuns(block,listed,model,catalogue),resultKind(block),pendingAspect(board,block));
    try{
      const provider=selectedRestorer(block,model,restorers);
      /* A clip standing for its stopped frame becomes that frame now, after the placeholder is up. */
      const inputs=await Promise.all(listed.map(async item=>isClipFrame(item)?{...item,assetId:await actions.clipPicture(item)}:item));
      if(task==="palette"){const colors=await readPalette(url(inputs[0]),6);change(b=>placeSwatches(b,block.id,colors));return;}
      /* Keyframes: Studio's Keyframes pipeline (storyboard and its render); the film lands right of the block. */
      if(task==="video.keyframes"&&model){await keyframeNode.send(block,inputs,model);return;}
      /* New view of a 3D card: render its angles here (Studio's True angles views); with its picture wired too, each render
         is repainted on the image editor to look like the picture (True angles' own instruction). */
      if(task==="video.views"){await actions.viewsFromClip(block,inputs);return;}
      if(task==="model.views"){
        const mesh=inputs.find(item=>item.kind==="model")!,picture=inputs.find(item=>item.kind==="image");
        const made=await viewsFrom3D({modelUrl:url(mesh),pictureId:picture?.assetId,viewSet:String(block.params.views??"four"),method:block.params.subject==="person"?"turnaround":"repaint",block,
          context:{catalogue,ready,workers,call,workspaceId:workspace.id,projectId:project.id,threadId:boardId}});
        const place=(part:Omit<typeof made,"later">)=>{
          if(part.renders.length)change(b=>placeResults(b,part.renders.map(render=>({runId:`render-${render.assetId}`,blockId:block.id,assetId:render.assetId,kind:"image" as const,aspect:1,name:render.label}))));
          if(part.runs.length)change(b=>{const current=itemById(b,block.id);return isBlock(current)?updateItem<BlockItem>(b,block.id,{runs:[...current.runs,...part.runs.map(r=>r.id)],labels:{...current.labels,...Object.fromEntries(part.runs.map(r=>[r.id,r.label]))}}):b;},false);
        };
        place(made);
        /* A turnaround's pictures come once its clip is made; the block is free for another press meanwhile. */
        made.later?.then(place,e=>setBlockError(block.id,(e as Error).message));
        return;
      }
      /* Animate › Turntable: a 3D card and its picture make one full turn, as the subject of the picture. */
      const mesh=wired.find(item=>item.kind==="model"),still=wired.find(item=>item.kind==="image");
      if(block.block==="animate"&&block.params.mode==="turntable"&&mesh&&still){
        const made=await turntable({modelUrl:url(mesh),pictureId:still.assetId,context:{catalogue,ready,workers,call,workspaceId:workspace.id,projectId:project.id,threadId:boardId}});
        change(b=>{const current=itemById(b,block.id);return isBlock(current)?updateItem<BlockItem>(b,block.id,{runs:[...current.runs,made.id],labels:{...current.labels,[made.id]:"Turntable"}}):b;},false);
        return;
      }
      if(!model)return;
      /* Style with a saved style: trains once, then loads the trained LoRA (styles.ts styleRun). */
      const savedStyle=block.block==="style"?styles.find(style=>style.id===block.params.style):undefined;
      const plan=styleRun(savedStyle,model,ready,(m,preferred)=>composerReadyWorker(m,workers,undefined,preferred)),workerId=plan.workerId;
      if(!workerId)throw new Error("No worker is ready for this model. Open Models to set it up.");
      /* Continue video: the clip model starts from the source clip's last frame. */
      /* Make 3D: the picture's subject alone, on white (subject.ts), as the Simple chat's Make 3D sends it. */
      /* Replace subject: the swap takes clips of its Length range (OpenJutsu: 5 to 15 s); say so before a render is spent. */
      if(task==="video.replace"){
        const clip=inputs.find(item=>item.kind==="video"),least=model.controls.find(control=>control.id==="seconds")?.min;
        const seconds=clip&&least?await clipSeconds(url(clip)):0;
        if(least&&seconds&&seconds<least-0.05)throw new Error(`Replace subject needs a clip of at least ${least} s; this one is ${seconds.toFixed(1)} s. Continue the clip first, or use a longer one.`);
      }
      /* Style training a saved style: its pictures, copied into this project when they live in another one. */
      /* A wired 3D card is the picture of its current camera view: rendered here, with its own texture. */
      const pictures=await Promise.all(inputs.map(async(item,index)=>wired[index]?.kind!=="model"?item:{...item,assetId:await actions.cardPicture(wired[index])}));
      const prepared3D=prepare3DViewRun(block,wired,pictures);
      const directExtend=block.block==="extend"&&!!plan.model.continuesVideo;
      const runInputs=block.block==="extend"&&!directExtend?[await actions.continueFrame(inputs[0])]
        :task==="model.from-image"?[{...inputs[0],assetId:await subjectForMesh(inputs[0].assetId,{ready,workers,call,workspaceId:workspace.id,projectId:project.id})}]:prepared3D.inputs;
      const bodies=blockRunBodies(prepared3D.block,runInputs,plan.model,catalogue,{projectId:project.id,workerId,idempotencyKey:crypto.randomUUID(),threadId:boardId,seed:Math.floor(Math.random()*2147483647),styleKey:plan.styleKey})
        .map(body=>directExtend?{...body,audioPolicy:"preserve"}:body);
      const made:string[]=[];
      for(const body of bodies)made.push((await postRun(call,workspace.id,body)).id);
      /* A saved style's training run, once it succeeded, is recorded on the style: later uses skip the training. */
      if(savedStyle&&plan.trains&&made[0])void awaitRun(call,workspace.id,{id:made[0],state:"queued"} as Parameters<typeof awaitRun>[2],3000)
        .then(run=>run.state==="succeeded"?markStyleTrained(call,workspace.id,savedStyle.id,run.id):undefined)
        .then(trained=>{if(trained)setStyles(list=>list.map(style=>style.id===savedStyle.id?{...style,trained}:style));},()=>{});
      /* Key frames (3-4 pictures) and VACE Continue end as one clip: the board joins the parts in order.
         Native H3 Video Extend returns the seam-and-audio-stitched video in one single run. */
      if(block.block==="extend"&&!directExtend)actions.startChain(block,[`asset:${inputs[0].assetId}`,...made],Object.fromEntries(made.map(id=>[id,"Continuation"])));
      else if(block.block==="animate"&&made.length>1)actions.startChain(block,made,Object.fromEntries(made.map((id,index)=>[id,`Key frames ${index+1} to ${index+2}`])));
      /* Extract › Material: each result is named after the material it shows. */
      const parts=block.block==="extract"&&block.params.tab==="material"?materialParts(block.prompt):[];
      const labels=parts.length===made.length?Object.fromEntries(made.map((id,index)=>[id,parts[index]])):{};
      change(b=>{const current=itemById(b,block.id);return isBlock(current)?updateItem<BlockItem>(b,block.id,{runs:[...current.runs,...made],labels:{...current.labels,...labels},...pendingFinish(current,made,fourK,provider)}):b;},false);
    }catch(e){setBlockError(block.id,(e as Error).message);}
    finally{setSending(s=>s.filter(id=>id!==block.id));end?.();}
  }

  /* ── pointer: move, marquee, wires ── */
  const readStageRect=()=>{const r=stageRectRef.current??stage.current!.getBoundingClientRect();stageRectRef.current=r;return r;};
  const world=(event:{clientX:number;clientY:number})=>{const r=readStageRect();return toWorld(view,{x:event.clientX-r.left,y:event.clientY-r.top});};
  /* The insert menu opens centred under the toolbar's + (the menu centres itself on at.x). */
  const underInsert=()=>{const s=stage.current?.getBoundingClientRect(),t=stage.current?.querySelector<HTMLElement>('.ds-wb-tool[aria-label="Insert"]')?.getBoundingClientRect();return s&&t?{x:t.left+t.width/2-s.left,y:t.bottom-s.top+8}:{x:size().w/2,y:64};};
  const local=(event:{clientX:number;clientY:number})=>{const r=readStageRect();return {x:event.clientX-r.left,y:event.clientY-r.top};};
  const itemAt=(event:{clientX:number;clientY:number},except?:string)=>board?topItemAt(board,world(event),except,hidden)?.id:undefined;
  const dragRects=useRef<{stage?:DOMRect;trays:TrayRect[]}>({trays:[]});
  const dragRef=useRef<Drag|null>(drag);dragRef.current=drag;
  const captureRects=()=>{const r=stage.current?.getBoundingClientRect();if(r)stageRectRef.current=r;dragRects.current={stage:r,trays:trayRects(stage.current)};};
  function pressItem(event:ReactPointerEvent<HTMLDivElement>,item:Item){
    if(event.button!==0||!canEdit||editing===item.id)return;
    if((event.target as HTMLElement).closest("input,textarea,select,button,[role=tab],[role=menu],.ds-thumb,canvas"))return;
    event.stopPropagation();
    if(isTyping(document.activeElement))(document.activeElement as HTMLElement).blur();
    /* Smart Dropper (Y): first the picture to sample, then the picture to change. */
    if(dropper&&isMedia(item)&&item.kind==="image"){
      if(!dropper.source){setDropper({...dropper,source:item.id});setSelected([item.id]);return;}
      if(dropper.source!==item.id){const source=itemById(board!,dropper.source);if(isMedia(source))void actions.runPicture(dropper.aspect,item,[item,source],DROPPER_LABELS[dropper.aspect]);setSelected([item.id]);if(!event.shiftKey)setDropper(null);return;}
    }
    const ids=event.shiftKey?(selected.includes(item.id)?selected.filter(id=>id!==item.id):[...selected,item.id]):selected.includes(item.id)?selected:[item.id];
    setSelected(ids);setEditing(null);setMenu(null);
    if(!event.shiftKey){const p=world(event);captureRects();checkpoint();setDrag({kind:"move",ids,start:p,last:p,moved:false,...(ids.length>1?{pick:item.id}:{})});}
  }
  function pressBackground(event:ReactPointerEvent<HTMLDivElement>){
    if(event.button!==0)return;
    setMenu(null);setEditing(null);
    captureRects();
    const p=local(event);setDrag({kind:"marquee",start:p,end:p,add:event.shiftKey});
    if(!event.shiftKey)setSelected([]);
  }
  function pressPlus(event:ReactPointerEvent<HTMLButtonElement>,item:Item){
    if(!canEdit)return;
    captureRects();
    setSelected(s=>s.includes(item.id)?s:[item.id]);setDrag({kind:"wire",from:item.id,to:world(event)});
  }
  const applyDragMoveRef=useRef<(event:{clientX:number;clientY:number})=>void>(()=>{});
  const applyDragUpRef=useRef<(event:PointerEvent)=>void>(()=>{});
  applyDragMoveRef.current=(event:{clientX:number;clientY:number})=>{
    const cur=dragRef.current;if(!cur)return;
    const sr=dragRects.current.stage??stage.current?.getBoundingClientRect();
    const pt=sr?toWorld(view,{x:event.clientX-sr.left,y:event.clientY-sr.top}):world(event);
    const loc=sr?{x:event.clientX-sr.left,y:event.clientY-sr.top}:local(event);
    if(cur.kind==="resize"){
      /* Corners resize; pictures, clips and 3D cards keep their shape; several picked scale together (resize.ts). */
      const dx=pt.x-cur.start.x,dy=pt.y-cur.start.y;
      if(cur.group){const boxes=new Map(scaleGroup(cur.group,cur.corner,dx,dy).map(part=>[part.id,part]));
        change(b=>({...b,items:b.items.map(item=>{const box=boxes.get(item.id);return box?{...item,x:box.x,y:box.y,...(box.fixed?{}:{w:box.w,h:box.h})}:item;})}),false);}
      else change(b=>updateItem(b,cur.id,resizeBox(cur.box,cur.corner,dx,dy,cur.keep)),false);
    }else if(cur.kind==="spotsize"){
      /* A placeholder scaled by a corner: its result lands at that size. */
      const next=resizeBox(cur.box,cur.corner,pt.x-cur.start.x,pt.y-cur.start.y,true);
      change(b=>moveSpot(b,cur.runId,next.x,next.y,next.w),false);
    }else if(cur.kind==="move"){
      const dx=pt.x-cur.last.x,dy=pt.y-cur.last.y;
      const nextDrag:Drag={...cur,last:pt,moved:true};
      dragRef.current=nextDrag;
      change(b=>moveItems(b,cur.ids,dx,dy),false);setDrag(nextDrag);
      const hitItem=board?topItemAt(board,pt,cur.ids.length===1?cur.ids[0]:undefined,hidden):undefined;
      setHover(cur.ids.length===1?hitItem?.id??null:null);
      const carried=cur.ids.length===1&&board?itemById(board,cur.ids[0]):undefined;
      const canDropTarget=!!carried&&((isMedia(carried)&&carried.kind==="image")||(carried.kind==="swatch"&&drop.canColor));
      if(canDropTarget)drop.warm();
      const near=isMedia(carried)?trayAt(dragRects.current.trays,event.clientX,event.clientY,carried.kind,undefined,sr):null;
      setTrayNear(old=>old===near?old:near);
      const wasHovering=drop.isHovering();
      drop.over(canDropTarget&&isMedia(hitItem)?hitItem:undefined,pt);
      if(canDropTarget&&!wasHovering&&isMedia(hitItem)&&hitItem.kind==="image")drop.prefetch(picturesInView(carried,carried.id).filter(p=>p.id!==hitItem.id));
    }else if(cur.kind==="marquee"){const nextDrag:Drag={...cur,end:loc};dragRef.current=nextDrag;setDrag(nextDrag);}
    else if(cur.kind==="spot"){change(b=>moveSpot(b,cur.runId,pt.x-cur.grab.x,pt.y-cur.grab.y),false);}
    else {const nextDrag:Drag={...cur,to:pt};dragRef.current=nextDrag;setDrag(nextDrag);setHover(board?topItemAt(board,pt,cur.from,hidden)?.id??null:null);}
  };
  applyDragUpRef.current=(event:PointerEvent)=>{
    const cur=dragRef.current;
    setDrag(null);setHover(null);
    if(!board||!cur)return;
    /* A picture let go on a part of another picture is a material drop; it goes back where it was. */
    const carried=cur.kind==="move"&&cur.ids.length===1?itemById(board,cur.ids[0]):undefined;
    const onTray=isMedia(carried)?trayAt(dragRects.current.trays,event.clientX,event.clientY,carried.kind,0):null;setTrayNear(null);
    if(cur.kind==="move"&&cur.moved&&drop.isHovering()&&carried&&!onTray){
      change(b=>moveItems(b,cur.ids,cur.start.x-cur.last.x,cur.start.y-cur.last.y),false);
      if(carried.kind==="swatch")void drop.releaseColor(carried.color);
      else if(isMedia(carried))void drop.release(carried.assetId);
      return;
    }
    /* A click (no real move) on one thing of a larger selection picks just that thing. */
    if(cur.kind==="move"&&cur.pick&&Math.hypot(cur.last.x-cur.start.x,cur.last.y-cur.start.y)*view.zoom<4){setSelected([cur.pick]);return;}
    if(cur.kind==="move"&&cur.moved&&cur.ids.length===1){
      /* A picture let go on the material tray is saved as a material (named first) and goes back where it was. */
      const picture=itemById(board,cur.ids[0]);
      if(isMedia(picture)&&onTray){drop.cancel();
        change(b=>moveItems(b,cur.ids,cur.start.x-cur.last.x,cur.start.y-cur.last.y),false);
        /* A picture or clip let go on one of the person's boxes is kept there (user 2026-12-09). */
        if(onTray===MATERIAL_TRAY)setMaterialDialog({assetId:picture.assetId,name:picture.name??""});else void boxes.add(onTray,picture.assetId);return;
      }
      /* A picture dropped on a block is wired into it and goes back where it was. */
      const sr=dragRects.current.stage??stage.current?.getBoundingClientRect();
      const pt=sr?toWorld(view,{x:event.clientX-sr.left,y:event.clientY-sr.top}):world(event);
      const target=topItemAt(board,pt,cur.ids[0],hidden)?.id;
      if(target&&!connectProblem(board,cur.ids[0],target)){change(b=>connect(moveItems(b,cur.ids,cur.start.x-cur.last.x,cur.start.y-cur.last.y),cur.ids[0],target),false);}
    }
    if(cur.kind==="marquee"){
      const a=toWorld(view,cur.start),b=toWorld(view,cur.end),hit=within(board,{x:a.x,y:a.y,w:b.x-a.x,h:b.y-a.y});
      const shown=hit.filter(id=>!hidden.has(id));
      if(Math.abs(cur.end.x-cur.start.x)+Math.abs(cur.end.y-cur.start.y)>4)setSelected(s=>cur.add?[...new Set([...s,...shown])]:shown);
    }
    if(cur.kind==="wire"){
      const sr=dragRects.current.stage??stage.current?.getBoundingClientRect();
      const pt=sr?toWorld(view,{x:event.clientX-sr.left,y:event.clientY-sr.top}):world(event);
      const target=topItemAt(board,pt,cur.from,hidden)?.id;
      if(target&&isBlock(itemById(board,target))){change(b=>connect(b,cur.from,target));return;}
      const inputs=[...new Set([cur.from,...selected])].filter(id=>isMedia(itemById(board,id)));
      setMenu({at:local(event),world:cur.to,inputs,kind:"handle",from:cur.from});
    }
  };
  const isDragging=!!drag;
  useEffect(()=>{
    if(!isDragging)return;
    let raf:number|null=null,latestMove:{clientX:number;clientY:number}|null=null;
    const flushMove=()=>{raf=null;if(latestMove){const e=latestMove;latestMove=null;applyDragMoveRef.current(e);}};
    const move=(event:PointerEvent)=>{
      latestMove={clientX:event.clientX,clientY:event.clientY};
      if(raf===null)raf=requestAnimationFrame(flushMove);
    };
    const up=(event:PointerEvent)=>{
      if(raf!==null){cancelAnimationFrame(raf);raf=null;}
      if(latestMove){const e=latestMove;latestMove=null;applyDragMoveRef.current(e);}
      applyDragUpRef.current(event);
    };
    window.addEventListener("pointermove",move);window.addEventListener("pointerup",up,{once:true});window.addEventListener("pointercancel",up,{once:true});
    return()=>{if(raf!==null)cancelAnimationFrame(raf);window.removeEventListener("pointermove",move);window.removeEventListener("pointerup",up);window.removeEventListener("pointercancel",up);};
  },[isDragging]);

  /* ── keys ── */
  const keyRef=useRef<(event:KeyboardEvent)=>void>(()=>{});
  keyRef.current=(event:KeyboardEvent)=>{
    if(isTyping(event.target)||inHiddenScreen(stage.current)||!board||viewer||model3d||details||help)return;
    const mod=event.ctrlKey||event.metaKey,k=event.key.toLowerCase();
    const media=selected.filter(id=>isMedia(itemById(board,id)));
    const run=(fn:()=>void)=>{event.preventDefault();fn();};
    /* While sketching: Ctrl+Z takes back the last stroke; P, Enter or Escape places the sketch. */
    if(sketch){if(mod&&k==="z")return run(()=>setSketch(x=>x&&x.slice(0,-1)));if(!mod&&(k==="p"||k==="enter"||k==="escape"))return run(()=>void finishSketch());return;}
    if(mod&&k==="z")return run(event.shiftKey?redo:undo);
    if(mod&&k==="y")return run(redo);
    if(mod&&k==="d"&&selected.length)return run(()=>{let ids:string[]=[];change(b=>{const r=duplicate(b,selected);ids=r.ids;return r.board;});setTimeout(()=>setSelected(ids));});
    if(mod&&k==="a")return run(()=>setSelected(board.items.map(i=>i.id)));
    if(mod&&k==="g"&&canEdit)return run(()=>{const groups=selected.filter(id=>{const it=itemById(board,id);return it?.kind==="section"&&(it as SectionItem).group;});
      if(event.shiftKey){if(groups.length){change(b=>removeItems(b,groups));setSelected(s=>s.filter(id=>!groups.includes(id)));}}else if(selected.length>1)groupSelection(selected);});
    if(mod)return;
    if(event.shiftKey&&event.code==="Digit1")return run(()=>setView(fitView(bounds(board.items),size())));
    if((event.shiftKey&&event.code==="Digit2"||!mod&&!event.shiftKey&&!event.altKey&&k==="f")&&selected.length)return run(()=>setView(fitView(bounds(board.items.filter(i=>selected.includes(i.id))),size())));
    if(event.shiftKey&&event.code==="Digit0")return run(()=>setView(v=>zoomAt(v,{x:size().w/2,y:size().h/2},1/v.zoom)));
    if(event.shiftKey&&k==="s"&&selected.length&&canEdit)return run(()=>change(b=>wrapSection(b,selected).board));
    if(k==="+"||k==="=")return run(()=>setView(v=>zoomAt(v,{x:size().w/2,y:size().h/2},1.2)));
    if(k==="-")return run(()=>setView(v=>zoomAt(v,{x:size().w/2,y:size().h/2},1/1.2)));
    if(k.startsWith("arrow"))return run(()=>setView(v=>({...v,x:v.x+(k==="arrowleft"?60:k==="arrowright"?-60:0),y:v.y+(k==="arrowup"?60:k==="arrowdown"?-60:0)})));
    if(!canEdit)return;
    if(event.key==="]"&&selected.length)return run(()=>change(b=>reorder(b,selected,"front")));
    if(event.key==="["&&selected.length)return run(()=>change(b=>reorder(b,selected,"back")));
    if((k==="delete"||k==="backspace")&&selected.length)return run(()=>removeSelection(selected));
    if(k==="escape")return run(()=>{setSelected([]);setMenu(null);setDropper(null);});
    if(k==="y")return run(()=>setDropper(d=>d?null:{aspect:"style"}));
    if(k==="q")return run(()=>newBlock("modify",media.slice(0,MAX_PICTURES),media.length?undefined:centre()));
    if(k==="n")return run(addNote);
    if(k==="t")return run(addText);
    if(k==="p")return run(toggleSketch);
    if(k==="i")return run(()=>chooseFiles());
  };
  useEffect(()=>{
    const key=(event:KeyboardEvent)=>keyRef.current(event);
    window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);
  },[]);

  const selectedSet=useMemo(()=>new Set(selected),[selected]);
  const itemsById=useMemo(()=>new Map((board?.items??[]).map(item=>[item.id,item])),[board]);
  const runsById=useMemo(()=>new Map(runs.map(r=>[r.id,r])),[runs]);
  const hidden=useMemo(()=>board?hiddenInFolders(board):new Set<string>(),[board]);
  const dragMoveIds=drag?.kind==="move"?drag.ids:null;
  const visibleKeep=useMemo(()=>{
    if(!dragMoveIds)return selectedSet;
    const next=new Set(selectedSet);
    for(const id of dragMoveIds)next.add(id);
    return next;
  },[selectedSet,dragMoveIds]);
  const visible=useMemo(()=>board?visibleItems(drawOrder(board.items),viewRect(effectiveView,stageSize,0.35),visibleKeep).filter(item=>!hidden.has(item.id)):[],[board,effectiveView,stageSize,visibleKeep,hidden]);
  const [hydratedCount,setHydratedCount]=useState(12);
  useEffect(()=>{setHydratedCount(12);},[boardId]);
  const renderedVisible=useMemo(()=>progressiveItems(visible,toWorld(effectiveView,{x:stageSize.w/2,y:stageSize.h/2}),hydratedCount,visibleKeep),[visible,effectiveView,stageSize,hydratedCount,visibleKeep]);
  useEffect(()=>{
    if(hydratedCount>=visible.length)return;
    let alive=true,timer:ReturnType<typeof setTimeout>|undefined,raf:number|null=null,cancelIdle:(()=>void)|undefined;
    const schedule=()=>{
      if(!alive)return;
      cancelIdle=whenCanvasIdle(()=>{
        if(!alive)return;
        timer=setTimeout(()=>{
          timer=undefined;
          if(!alive)return;
          if(isCanvasMoving()){schedule();return;}
          raf=requestAnimationFrame(()=>{
            raf=null;
            if(!alive)return;
            if(isCanvasMoving()){schedule();return;}
            startTransition(()=>setHydratedCount(c=>c+8));
          });
        },16);
      });
    };
    schedule();
    return()=>{alive=false;cancelIdle?.();if(timer!==undefined)clearTimeout(timer);if(raf!==null)cancelAnimationFrame(raf);};
  },[visible.length,hydratedCount]);
  const renderedIds=useMemo(()=>new Set(renderedVisible.map(item=>item.id)),[renderedVisible]);
  const wires=useMemo<WorkbenchWire[]>(()=>{
    if(!board)return [];
    const mediaRow=new Map<string,number>(),counts=new Map<string,number>();
    for(const edge of board.edges){
      const target=itemsById.get(edge.to),source=itemsById.get(edge.from);
      if(!isBlock(target)||!isMedia(source))continue;
      const row=counts.get(target.id)??0;
      counts.set(target.id,row+1);
      mediaRow.set(edge.id,row);
    }
    return board.edges.flatMap(edge=>{
      const a=itemsById.get(edge.from),b=itemsById.get(edge.to);if(!a||!b||hidden.has(a.id)||hidden.has(b.id))return [];
      /* Only wires into a block are drawn; results sit beside what made them without a line. */
      if(!isBlock(b))return [];
      /* Skip edges whose endpoints are both outside the currently rendered/hydrated set. */
      if(!renderedIds.has(a.id)&&!renderedIds.has(b.id))return [];
      const active=isBlock(a)?false:b.runs.some(id=>runWorking(runsById.get(id)));
      /* Into its own input row (design B); before the block has measured itself, its middle. */
      const row=mediaRow.get(edge.id)??-1,port=row>=0?ports[b.id]?.inputs[row]:undefined;
      const awake=selectedSet.has(a.id)||selectedSet.has(b.id)||a.id===pointerOn||b.id===pointerOn;
      return [{id:edge.id,from:{x:a.x+a.w,y:a.y+a.h/2},to:{x:b.x,y:b.y+(port??b.h/2)},active,awake}];
    });
  },[board,itemsById,runsById,ports,selectedSet,pointerOn,hidden,renderedIds]);
  const lone=board&&selected.length===1?itemById(board,selected[0]):undefined,lonePixels=usePixelSize(call,workspace.id,lone&&isMedia(lone)&&lone.kind==="image"?lone.assetId:undefined);
  /* The model that made the one picked picture, said beside its size under the frame. */
  const loneModel=useRunModel(call,workspace.id,lone&&isMedia(lone)?lone.runId:undefined,runsById,titles);
  const wireSource=drag?.kind==="wire"?drag.from:menu?.from;
  const wireFrom=wireSource&&board?itemById(board,wireSource):undefined,wireTo=drag?.kind==="wire"?drag.to:menu?.from?menu.world:undefined;

  const blockItems=useMemo(()=>BLOCKS.map(def=>({id:def.type,label:def.label,line:def.line,icon:blockIcons[def.type]})),[]);
  /* Runs whose placeholder was on the board: their results keep it over them until the picture has loaded. */
  const seenGhostRuns=useRef(new Set<string>());
  const {ghosts,dropGhosts}=useMemo(()=>{
    const dg=new Map<string,{owner:MediaItem;mask?:string;id:string;stage:DropStage}>();
    if(!board)return {ghosts:[] as MediaItem[],dropGhosts:dg};
    const activeDropRuns=new Set(drop.waiting.map(w=>w.runId).filter((id):id is string=>!!id));
    const placedRuns=new Set(board.items.filter((i):i is MediaItem=>isMedia(i)&&!!i.runId).map(i=>i.runId!));
    const pending:RunOutput[]=board.items.flatMap(i=>isBlock(i)||isMedia(i)?(i.runs??[]).filter(id=>{if(activeDropRuns.has(id)||placedRuns.has(id))return false;const r=runsById.get(id);return !r||runWorking(r);}).map(id=>({runId:id,blockId:i.id,assetId:`pending-${id}`,
      kind:isBlock(i)?resultKind(i):"image" as const,
      aspect:pendingAspect(board,i,runsById.get(id)),
      ...(isMedia(i)&&i.drops?.[id]?{size:{w:i.w,h:i.h}}:{})})):[]);
    pending.push(...startingOutputs(starting));
    for(const w of keyframeNode.waiting)pending.push({runId:storyboardRunId(w.renderId),blockId:w.blockId,assetId:`pending-${w.renderId}`,kind:"video",aspect:16/9});
    const fixedGhosts:MediaItem[]=[];
    for(const w of drop.waiting){
      const owner=itemById(board,w.target);
      if(!isMedia(owner))continue;
      const ghostRunId=`drop:${w.id}`;
      dg.set(ghostRunId,{owner,mask:w.mask,id:w.id,stage:w.stage});
      if(w.spot)fixedGhosts.push({id:`drop-ghost-${w.id}`,kind:"image",assetId:`pending-drop-${w.id}`,runId:ghostRunId,...w.spot});
      else pending.push({runId:ghostRunId,blockId:w.target,assetId:`pending-drop-${w.id}`,kind:"image",aspect:owner.w/owner.h,size:{w:owner.w,h:owner.h}});
    }
    const g=[...(pending.length?placeResults(board,pending).items.slice(board.items.length).filter(isMedia):[]),...fixedGhosts];
    for(const ghost of g)if(ghost.runId)seenGhostRuns.current.add(ghost.runId);
    return {ghosts:g,dropGhosts:dg};
  },[board,runsById,keyframeNode.waiting,drop.waiting,starting]);
  const edge=useEdgeHints(board?.items,ghosts,effectiveView,stageSize,setView);
  /* Zoom straight into both the source picture and its side-by-side placeholder while a drop runs. */
  const zoomedDrops=useRef(new Set<string>());
  useEffect(()=>{
    if(!board||!drop.waiting.length)return;
    for(const w of drop.waiting){
      if(zoomedDrops.current.has(w.id))continue;
      const owner=itemById(board,w.target);
      const ghostBox=ghosts.find(g=>g.runId===`drop:${w.id}`)??w.spot;
      if(!isMedia(owner)||!ghostBox)continue;
      zoomedDrops.current.add(w.id);
      setView(fitView(bounds([owner,ghostBox]),size(),72,2.5));
      break;
    }
  },[board,drop.waiting,ghosts]); // eslint-disable-line react-hooks/exhaustive-deps

  if(state.status==="loading")return <div className="cf-canvas__stage"><EmptyState stage plain title="Opening the board" text="Laying out its pictures and blocks."/></div>;
  if(state.status==="failed")return <EmptyState stage title="This board did not open" text={state.error} action={<Button variant="primary" onClick={onBack}>Back to boards</Button>}/>;
  const b=state.board,single=selected.length===1?itemById(b,selected[0]):undefined;
  const chosen=b.items.filter(i=>selectedSet.has(i.id)),pic=single&&isMedia(single)?single:undefined,note=single?.kind==="note"&&canEdit?single:undefined;
  /* A single block or section gets a floating …. */
  const solo=single&&(isBlock(single)||single.kind==="section")&&canEdit?single:undefined;
  const dock=dockTarget(board,drag,hover);
  const box=chosen.length>1||pic||note||solo?bounds(chosen):undefined,top=box?toScreen(view,{x:box.x+box.w/2,y:box.y}):undefined,bottom=box?toScreen(view,{x:0,y:box.y+box.h}).y:0;
  const stylePictures=chosen.filter((item):item is MediaItem=>isMedia(item)&&item.kind==="image");
  const multi=top&&(chosen.length>1&&canEdit||pic||note||solo)?(top.y-30>=110?{x:top.x,y:top.y-30,below:false}:{x:top.x,y:bottom+32,below:true}):undefined;
  const moreButton=(ids:string[])=><IconButton label="More" onClick={event=>{const r=event.currentTarget.getBoundingClientRect();setMore({x:r.left,y:r.bottom+6,ids});}}><MoreHorizontal size={16}/></IconButton>;
  const group=(ids1:string[])=>{const only=ids1.length===1?itemById(b,ids1[0]):undefined;return only?.kind==="section"&&only.group?only:undefined;};
  const moreItems=(ids:string[])=>[
    ...(()=>{const one=ids.length===1?itemById(b,ids[0]):undefined;if(!isMedia(one))return [];
      /* A card's own first action, as on its toolbar: Details (a 3D card also opens its viewer). */
      const detailsItem={id:"details",label:"Details",onSelect:()=>one.kind==="model"?setDetails(one):setViewer(one)};
      const copyImage=one.kind==="image"?[{id:"copy-image",label:"Copy image",onSelect:()=>void copyPictureToClipboard(one)}]:[];
      return one.kind==="model"?[{id:"view",label:"Open 3D view",onSelect:()=>setModel3d(one)},detailsItem]:[detailsItem,...copyImage];})(),
    ...(ids.length>1?[{id:"group",label:"Group",shortcut:"Ctrl+G",onSelect:()=>groupSelection(ids)},{id:"arrange",label:"Arrange in a grid",onSelect:()=>change(x=>arrange(x,ids))}]:[]),
    ...(group(ids)?[{id:"fold",label:group(ids)!.folded?"Open folder":"Fold into a folder",onSelect:()=>change(x=>foldGroup(x,ids[0],!group(ids)!.folded))},
      {id:"ungroup",label:"Ungroup",shortcut:"Ctrl+Shift+G",onSelect:()=>{change(x=>removeItems(x,ids));setSelected([]);}}]:[]),
    {id:"section",label:"Wrap in section",shortcut:"Shift+S",onSelect:()=>change(x=>wrapSection(x,ids).board)},
    {id:"front",label:"Bring to front",shortcut:"]",onSelect:()=>change(x=>reorder(x,ids,"front"))},
    {id:"back",label:"Send to back",shortcut:"[",onSelect:()=>change(x=>reorder(x,ids,"back"))},
    {id:"copy",label:"Copy",shortcut:"Ctrl+C",onSelect:()=>copySelection(ids)},
    {id:"duplicate",label:"Duplicate",shortcut:"Ctrl+D",onSelect:()=>{let made:string[]=[];change(x=>{const r=duplicate(x,ids);made=r.ids;return r.board;});setTimeout(()=>setSelected(made));}},
    {id:"delete",label:"Delete",shortcut:"Del",danger:true,onSelect:()=>removeSelection(ids)},
  ];
  const boardItems=(at:{x:number;y:number},client:{x:number;y:number})=>boardMenuItems({canEdit,canPaste:!!canvasClip(project.id),hasItems:b.items.length>0,
    insert:()=>setMenu({kind:"insert",at:local({clientX:client.x,clientY:client.y}),world:at,inputs:[]}),paste:()=>pasteAt(at),text:()=>addText(at),note:()=>addNote(at),
    upload:()=>chooseFiles(at),selectAll:()=>setSelected(b.items.filter(i=>!hidden.has(i.id)).map(i=>i.id)),fit:()=>setView(fitView(bounds(b.items),size()))});
  const queryRun=()=>{if(!menu)return;const words=query.trim();newBlock(menu.inputs.length?"modify":"create",menu.inputs,menu.world,words,true);};

  const wakeMaterials=()=>{
    if(!drop.canParts||!board)return;
    const picked=selected.map(id=>itemById(board,id)).filter((i):i is MediaItem=>isMedia(i)&&i.kind==="image");
    drop.prime(picked.length?picked.slice(0,1):picturesInView(centre()).slice(0,1));
  };
  /* The larger prompt editor's Help me write: the app's one prompt writer (prompt-expand); a failure goes to the ProblemBar. */
  const helpWrite=async(text:string)=>{try{return (await expandPromptText(call,workspace.id,text)).text;}catch(e){setError((e as Error).message);return null;}};
  /* A picked template on a block with pictures wired in is written from them (template-from-pictures.ts). */
  const helpFill=(imageIds:string[])=>imageIds.length&&canEdit?async(template:string,direction:string)=>{try{return (await templateFromPictures(call,workspace.id,project.id,imageIds,template,direction)).prompt;}catch(e){setError((e as Error).message);return null;}}:null;
  return <PromptHelp write={canEdit?helpWrite:null}><div className="cf-canvas__stage" ref={stage} onPointerMove={event=>{pointerAt.current=world(event);}}>
    <WorkbenchStage label={`Board ${title}`} view={effectiveView} onView={handleStageView} onBackgroundPointerDown={pressBackground}
      onContextMenuAt={event=>{const id=itemAt(event);setMenu(null);
        /* On empty ground: the board's own menu at the pointer (context-menu.ts); on a card: the selection's. */
        if(!id){setSelected([]);setMore({x:event.clientX,y:event.clientY,ids:[],at:world(event)});return;}
        if(!canEdit)return;const ids=selected.includes(id)?selected:[id];setSelected(ids);setMore({x:event.clientX,y:event.clientY,ids});}}
      onDropFiles={(files,at)=>{if(drop.isHovering()&&files.length===1&&files[0].type.startsWith("image/")){void drop.release(files[0]);return;}void addFiles(files,at);}}
      onDragAt={at=>{const wasHovering=drop.isHovering(),target=at?pictureAt(at):undefined;drop.over(target,at??{x:0,y:0});if(at&&!wasHovering&&target)drop.prefetch(picturesInView(at,target.id));}}
      onDropAsset={async(assetId,at,from)=>{
        /* A Library picture or a saved material let go on a part is a material drop; a material is used where it is
           (a library picture: server/library-assets.ts), never copied. A tray tile let go on no part places nothing. */
        if(drop.isHovering()){void drop.release(assetId);return;}if(from.material)return;const kind=from.media==="video"?"video":"image",aspect=await measure(assetUrl(workspace.id,assetId),kind).catch(()=>1),id=newItemId("m");change(x=>addItems(x,[{id,kind,assetId,x:at.x,y:at.y,...mediaSize(aspect)}]));setSelected([id]);}}
      overlay={<>
        {!drag&&<WorkbenchEdgeHints targets={edge.targets} size={stageSize} onGo={edge.go}/>}
        {sketch&&<WorkbenchSketchPad label="Sketch: draw on the board; P or Enter places it as a picture" onStart={startStroke} onMove={extendStroke} onEnd={()=>undefined}/>}
        {!dropTipShows(tipOpen,drop.can,b.items)&&<WorkbenchCorner place="bottom-left"><div onPointerEnter={wakeMaterials} onDragStart={wakeMaterials}><CanvasShelf materials={library} boxes={boxes} canEdit={canEdit}
          receiving={canEdit&&drag?.kind==="move"&&drag.moved&&drag.ids.length===1?trayNear:null}
          onSaveMaterial={assetId=>setMaterialDialog({assetId,name:""})} onMaterialFiles={files=>void materialFiles(files)} onBoxFiles={(id,files)=>void boxFiles(id,files)}/></div></WorkbenchCorner>}
        <WorkbenchCorner place="top-left">
          <IconButton label="Back to boards" onClick={onBack}><ArrowLeft size={16}/></IconButton>
          <Meta>{onRename?<RenameText value={title} label="Rename board" onRename={onRename}/>:title}</Meta>
          {state.saving&&<Meta><ShimmerText>Saving</ShimmerText></Meta>}
          {sketch&&<>
            <Meta>Sketch · Enter places</Meta>
            <PillMenu name="Ink" label={SKETCH_INKS.find(i=>i.id===sketchInk)?.label??"Black"} align="left" value={sketchInk}
              items={SKETCH_INKS.map(i=>({id:i.id,label:i.label}))} onPick={id=>setSketchInk(id as SketchInk)}/>
            <Button variant={perspectiveSnap?"primary":"secondary"} onClick={()=>setPerspectiveSnap(v=>!v)}>2-pt snap</Button>
          </>}
          {sketch?.length?(()=>{const motion=strokesToMotionPrompt(sketch,b.items.filter(isMedia));return motion&&canEdit?<Button variant="secondary" onClick={()=>{setSketch(null);newBlock("animate",[motion.picture.id],undefined,motion.prompt);}}>Animate motion</Button>:null;})():null}
        </WorkbenchCorner>
        {canEdit&&<WorkbenchCorner place="top"><WorkbenchBar label="Tools">
          <WorkbenchTool label="Insert" shortcut="I" active={menu?.kind==="insert"} onClick={()=>setMenu(m=>m?.kind==="insert"?null:{kind:"insert",at:underInsert(),world:centre(),inputs:selected.filter(id=>isMedia(itemById(b,id)))})}><Plus size={16}/></WorkbenchTool>
          <WorkbenchDivider/>
          <WorkbenchTool label="Select" shortcut="Esc" active={!menu&&!sketch} onClick={()=>{setMenu(null);if(sketch)void finishSketch();}}><MousePointer2 size={16}/></WorkbenchTool>
          <WorkbenchTool label="Text" shortcut="T" onClick={()=>addText()}><Type size={16}/></WorkbenchTool>
          <WorkbenchTool label="Sketch" shortcut="P" active={!!sketch} onClick={toggleSketch}><PencilLine size={16}/></WorkbenchTool>
          <WorkbenchTool label="Note" shortcut="N" onClick={()=>addNote()}><StickyNote size={16}/></WorkbenchTool>
          <WorkbenchTool label="Section" shortcut="Shift + S" onClick={()=>{if(selected.length)change(x=>wrapSection(x,selected).board);}}><SquareDashed size={16}/></WorkbenchTool>
          <WorkbenchTool label="Smart Dropper" shortcut="Y" active={!!dropper} onClick={()=>setDropper(d=>d?null:{aspect:"style"})}><Pipette size={16}/></WorkbenchTool>
          {dropper&&<PillMenu label={DROPPER_LABELS[dropper.aspect]} name="Copy" align="left" value={dropper.aspect} onPick={id=>setDropper(d=>d&&{...d,aspect:id as DropperAspect})}
            items={(Object.keys(DROPPER_LABELS) as DropperAspect[]).map(id=>({id,label:DROPPER_LABELS[id]}))}/>}
          <WorkbenchDivider/>
          <WorkbenchTool label="Undo" shortcut="Ctrl + Z" onClick={undo}><Undo2 size={16}/></WorkbenchTool>
          <WorkbenchTool label="Redo" shortcut="Ctrl + Shift + Z" onClick={redo}><Redo2 size={16}/></WorkbenchTool>
        </WorkbenchBar></WorkbenchCorner>}
        <WorkbenchCorner place="top-right">
          {uploading>0&&<Meta><ShimmerText>Uploading</ShimmerText></Meta>}
          <PillMenu label={`${Math.round(view.zoom*100)}%`} name="Zoom" onPick={id=>{const c={x:size().w/2,y:size().h/2};
            if(id==="in")setView(v=>zoomAt(v,c,1.2));if(id==="out")setView(v=>zoomAt(v,c,1/1.2));if(id==="fit")setView(fitView(bounds(b.items),size()));if(id==="selection")setView(fitView(bounds(b.items.filter(i=>selected.includes(i.id))),size()));if(id==="100")setView(v=>zoomAt(v,c,1/v.zoom));}}
            items={[{id:"in",label:"Zoom in"},{id:"out",label:"Zoom out"},...(selected.length?[{id:"selection",label:"Zoom to selection (F)"}]:[]),{id:"fit",label:"Zoom to fit"},{id:"100",label:"Zoom to 100%"}]}/>
        </WorkbenchCorner>
        {/* The material drop has no button: a new board with two pictures says once how it works. */}
        {dropTipShows(tipOpen,drop.can,b.items)&&<WorkbenchCorner place="bottom-left">
          <WorkbenchTip title="Material drop" text="Drag a material picture onto a part of another picture. The part lights up (Tab or the wheel for a larger part); let go and only that part takes the material." onClose={()=>{setTipOpen(false);try{localStorage.setItem(TIP_KEY,"1");}catch{/* private mode */}}}/>
        </WorkbenchCorner>}
        <WorkbenchCorner place="bottom-right"><PerformanceSlot/><IconButton label="Keyboard shortcuts" onClick={()=>setHelp(true)}><CircleHelp size={16}/></IconButton></WorkbenchCorner>
        {multi&&!drag&&pic&&(()=>{
          const menu=pictureMenu({call,workspace:workspace.id,pic,src:url(pic),pixels:lonePixels,ready,workers,actions,canEdit,onError:setError});
          return <WorkbenchFloat x={multi.x} y={multi.y} below={multi.below}><WorkbenchToolbar label="Picture tools">
            {/* Details first, Edit last (user 2026-12-14): Details opens the full view with how it was made beside it;
                a 3D card's details stay in the small dialog (its full view is the 3D viewer). */}
            <Button variant="ghost" onClick={()=>pic.kind==="model"?setDetails(pic):setViewer(pic)}>Details</Button>
            {pic.kind==="model"?<>
              <PillMenu label="Download" name="Download as" align="left" items={MESH_FORMATS.map(f=>({id:f.id,label:f.label}))}
                onPick={id=>void import("../../image/mesh-export").then(m=>m.downloadMesh(url(pic),id as MeshFormat,pic.name??"model")).catch(e=>setError((e as Error).message))}/>
              {canEdit&&<PillMenu label="Render pass" name="Render pass" align="left" items={[
                {id:"depth",label:"Z-Depth"},{id:"normal",label:"World normals"},{id:"edges",label:"Crease edges"},
                {id:"all",label:"All 3 passes"},{id:"ortho-sheet",label:"Ortho sheet (4 views)"},
              ]} onPick={id=>void actions.export3dPasses(pic,id as "depth"|"normal"|"edges"|"all"|"ortho-sheet")}/>}
              {canEdit&&<PillMenu label="Clean 3D" name="Clean 3D" align="left" items={[
                {id:"low-15k",label:"Clean 15K + Clean UVs"},{id:"clean-40k",label:"Clean 40K + Clean UVs"},{id:"uv-only",label:"Clean UVs only"},
              ]} onPick={id=>void actions.clean3dCard(pic,id as "low-15k"|"clean-40k"|"uv-only")}/>}
            </>
            :<MenuButton label="Download" icon={<Download size={16}/>} align="left" items={menu.downloads}/>}
            {menu.upscales.length>1?<MenuButton label="Upscale" icon={<Maximize2 size={16}/>} align="left" items={menu.upscales}/>
              :menu.upscales[0]&&<IconButton label={menu.singleLabel} onClick={menu.upscales[0].onSelect}><Maximize2 size={16}/></IconButton>}
            {canEdit&&pic.kind==="image"&&actions.pictureModel("cutout",[pic])&&<IconButton label="Remove background" onClick={()=>void actions.runPicture("cutout",pic,[pic],"Cut out")}><Scissors size={16}/></IconButton>}
            {canEdit&&pic.kind==="image"&&actions.canDecompose&&<IconButton label="Decompose into layers" onClick={()=>void actions.decomposePicture(pic)}><Layers size={16}/></IconButton>}
            {canEdit&&pic.kind==="image"&&actions.pictureModel("sheet",[pic])&&<IconButton label="Character sheet (mid-grey)" onClick={()=>void sheetSource.decide([pic.assetId],pic.runId?[pic.assetId]:[]).then(source=>{if(source==="redraw")void actions.runPicture("sheet",pic,[pic],"Character sheet");else if(source==="keep")void actions.photoSheet(pic,[pic]);})}><LayoutPanelLeft size={16}/></IconButton>}
            {canEdit&&pic.kind==="video"&&<ClipFrameButtons clip={pic} onSave={actions.saveFrame} onRender={actions.renderFrame}/>}
            {canEdit&&pic.kind==="image"&&<IconButton label="Make seamless tile" onClick={()=>void actions.makeTileable(pic)}><Grid2x2 size={16}/></IconButton>}
            {canEdit&&pic.kind==="image"&&<IconButton label="Save as material" onClick={()=>setMaterialDialog({assetId:pic.assetId,name:pic.name??""})}><Gem size={16}/></IconButton>}
            {canEdit&&(pic.runId&&!pic.runId.startsWith("frame-")&&!pic.runId.startsWith("render-")||pic.kind==="image")&&<IconButton label="Rebuild block" onClick={()=>void rebuildFromPicture(pic)}><Repeat size={16}/></IconButton>}
            {canEdit&&<IconButton label="Delete" onClick={()=>removeSelection([pic.id])}><Trash2 size={16}/></IconButton>}
            {canEdit&&moreButton([pic.id])}
            {canEdit&&pic.kind==="image"&&<Button variant="ghost" onClick={()=>openInEditor(pic)}>Edit</Button>}
          </WorkbenchToolbar></WorkbenchFloat>;
        })()}
        {multi&&!drag&&note&&<WorkbenchFloat x={multi.x} y={multi.y} below={multi.below}><WorkbenchToolbar label="Note tools">
          <WorkbenchNoteColors value={note.color} onChange={color=>change(x=>updateItem<NoteItem>(x,note.id,{color}))}/>
          {(()=>{const target=noteTargetPicture(b,note);return canEdit&&target&&note.text.trim()?<Button variant="ghost" onClick={()=>newBlock("modify",[target.picture.id],undefined,noteModifyPrompt(note.text,target.region))}>Apply as Modify</Button>:null;})()}
        </WorkbenchToolbar></WorkbenchFloat>}
        {multi&&!drag&&!pic&&!note&&!solo&&<WorkbenchFloat x={multi.x} y={multi.y} below={multi.below}><WorkbenchToolbar label="Selection tools">
          {/* Styles: 2 to 30 selected pictures become a named style any Style block can learn from. */}
          {stylePictures.length>=2&&stylePictures.length===chosen.length&&stylePictures.length<=MAX_STYLE_PICTURES&&<IconButton label="Save as style" onClick={()=>setStyleDialog({blockId:"",assetIds:stylePictures.map(item=>item.assetId),name:""})}><BookmarkPlus size={16}/></IconButton>}
          <IconButton label="Arrange" onClick={()=>change(x=>arrange(x,selected))}><LayoutGrid size={16}/></IconButton>
          <IconButton label="Section" onClick={()=>change(x=>wrapSection(x,selected).board)}><SquareDashed size={16}/></IconButton>
          <IconButton label="Duplicate" onClick={()=>{let ids:string[]=[];change(x=>{const r=duplicate(x,selected);ids=r.ids;return r.board;});setTimeout(()=>setSelected(ids));}}><Copy size={16}/></IconButton>
          <IconButton label="Delete" onClick={()=>removeSelection(selected)}><Trash2 size={16}/></IconButton>
          {moreButton(selected)}
        </WorkbenchToolbar></WorkbenchFloat>}
        {multi&&!drag&&solo&&<WorkbenchFloat x={multi.x} y={multi.y} below={multi.below}><WorkbenchToolbar label={isBlock(solo)?"Block tools":"Section tools"}>{moreButton([solo.id])}</WorkbenchToolbar></WorkbenchFloat>}
        {more&&(()=>{const items=more.at?boardItems(more.at,{x:more.x,y:more.y}):moreItems(more.ids);return items.length?<ContextMenu x={more.x} y={more.y} onClose={()=>setMore(null)} items={items}/>:null;})()}
        {drag?.kind==="marquee"&&<WorkbenchMarquee x={drag.start.x} y={drag.start.y} w={drag.end.x-drag.start.x} h={drag.end.y-drag.start.y}/>}
        {menu&&<WorkbenchMenu at={menu.at} label={menu.kind==="insert"?"Insert":"Add a block"} tiles={menu.kind==="insert"}
          query={menu.kind==="handle"?{value:query,onChange:setQuery,placeholder:"What are you creating?",onSubmit:queryRun}:undefined}
          rows={menu.kind==="insert"?[{id:"upload",label:"Upload a file",shortcut:"I",icon:extraIcons.upload},{id:"phone",label:"Upload from phone",icon:extraIcons.phone}]:undefined}
          items={blockItems.filter(item=>{const def=BLOCKS.find(d=>d.type===item.id)!,kinds=menu.inputs.map(id=>itemById(b,id)?.kind);
            return !kinds.length?menu.kind==="insert"||def.max===0||item.id==="animate":def.max>0&&kinds.every(k=>(k==="image"||k==="video"||k==="model")&&canFeed(def.type,k))&&(item.id!=="iterate"||kinds.includes("video"));})}
          onClose={()=>{setMenu(null);setQuery("");}}
          onPick={id=>{if(id==="upload"){setMenu(null);chooseFiles(menu.world);return;}if(id==="phone"){setMenu(null);phonePlaced.current=0;phoneAt.current=menu.world;phoneLink.start();return;}newBlock(id as BlockType,menu.inputs,menu.kind==="handle"?menu.world:menu.inputs.length?undefined:{x:menu.world.x-160,y:menu.world.y-150},query.trim());}}/>}
        {!b.items.length&&!uploading&&!sketch&&<div className="cf-canvas__empty"><EmptyState title="Start your board" text="Drop or paste pictures, videos or 3D files anywhere, or start from words."
          action={canEdit?<Button variant="primary" onClick={()=>newBlock("create",[],{x:centre().x-160,y:centre().y-150})}>Create a picture</Button>:undefined}/></div>}
      </>}>
      <WorkbenchWires wires={wires} onRemove={canEdit?id=>change(x=>disconnect(x,id)):undefined}
        draft={wireFrom&&wireTo?{from:{x:wireFrom.x+wireFrom.w,y:wireFrom.y+wireFrom.h/2},to:wireTo}:undefined}/>
      {ghosts.map(ghost=><WorkbenchFrame key={ghost.id} x={ghost.x} y={ghost.y} w={ghost.w} h={ghost.h} kind="media" label="Generating" selected={!!ghost.runId&&selectedSet.has(ghostId(ghost.runId))}
        onResizeStart={canEdit&&ghost.runId&&!ghost.runId.startsWith("drop:")&&!isStarting(ghost.runId)?(corner,event)=>{captureRects();checkpoint();
          setDrag({kind:"spotsize",runId:ghost.runId!,corner,start:world(event),box:{x:ghost.x,y:ghost.y,w:ghost.w,h:ghost.h}});}:undefined}
        onPointerDown={canEdit&&ghost.runId&&!ghost.runId.startsWith("drop:")&&!isStarting(ghost.runId)?event=>{if(event.button!==0||(event.target as HTMLElement).closest("button,a"))return;event.stopPropagation();const id=ghostId(ghost.runId!);setSelected(old=>event.shiftKey?old.includes(id)?old.filter(x=>x!==id):[...old,id]:[id]);setMenu(null);
          /* A placeholder moves like a picture; the result lands where it was put. */
          if(!event.shiftKey){captureRects();const p=world(event);checkpoint();setDrag({kind:"spot",runId:ghost.runId!,grab:{x:p.x-ghost.x,y:p.y-ghost.y}});}}:undefined}>{(()=>{const made=ghost.runId?dropGhosts.get(ghost.runId):undefined,liveRun=ghost.runId&&!made?runsById.get(ghost.runId):undefined;
            return made?<><WorkbenchMedia kind="image" src={pictureSrc(url(made.owner),ghost.w*view.zoom,window.devicePixelRatio||1)} label="Generating"/><WorkbenchMaskOverlay mask={made.mask} photo={url(made.owner)} pending dim stage={{text:dropStageText(made.stage),onCancel:()=>drop.stop(made.id)}}/></>
              :liveRun?<RunDevelop workspaceId={workspace.id} run={liveRun} onCancel={canEdit?()=>removeSelection([ghostId(liveRun.id)]):undefined}/>
              :<ResultSlot status={<SparkleLoader size="sm" label="Generating"/>}><ShimmerText>Generating</ShimmerText></ResultSlot>;})()}</WorkbenchFrame>)}
      {renderedVisible.map(item=>{
        const resize=canEdit&&!isBlock(item)?(corner:Corner,event:ReactPointerEvent<HTMLElement>)=>{captureRects();checkpoint();
          const picked=selected.length>1&&selectedSet.has(item.id)?(board?.items??[]).filter(other=>selectedSet.has(other.id)&&!hidden.has(other.id)):[];
          const group=picked.length>1?picked.map(other=>({id:other.id,x:other.x,y:other.y,w:other.w,h:other.h,...(isBlock(other)?{fixed:true}:{})})):undefined;
          setDrag({kind:"resize",id:item.id,corner,start:world(event),box:{x:item.x,y:item.y,w:item.w,h:item.h},keep:isMedia(item),...(group?{group}:{})});}:undefined;
        const isSel=selectedSet.has(item.id);
        /* Seen from far: a block or 3D card under ~128 px on screen is its icon and title only; picked or edited items stay whole. */
        const far=seenFar(item,effectiveView.zoom)&&!isSel&&editing!==item.id&&renaming!==item.id;
        const common={key:item.id,arriving:arriving.has(item.id),onResizeStart:resize,x:item.x,y:item.y,w:item.w,h:item.h,selected:isSel,hovered:hover===item.id&&isBlock(item),accepting:dock===item.id,onPointerDown:(e:ReactPointerEvent<HTMLDivElement>)=>pressItem(e,item),
          onPointerEnter:()=>{if(!isCanvasMoving())setPointerOn(item.id);},onPointerLeave:()=>{if(!isCanvasMoving())setPointerOn(on=>on===item.id?null:on);}};
        if(isBlock(item)&&far)return <div key={item.id} data-item={item.id}><WorkbenchFrame {...common} far kind="block" label={BLOCKS.find(d=>d.type===item.block)?.label??item.block}>
          <WorkbenchFar icon={blockIcons[item.block]} title={BLOCKS.find(d=>d.type===item.block)?.label??item.block}/></WorkbenchFrame></div>;
        if(isBlock(item)){
          const wired=inputsOf(b,item.id),inputs=styleInputs(item,pictureInputs(item,wired),styles),task=blockTask(item,inputs),models=task&&task!=="palette"?blockModels(task,ready,inputs,item.block):[],model=modelFor(item,inputs);
          /* Only the request locks the arrow: pressing again while takes render adds another take; the takes hold their places. */
          const busy=sending.includes(item.id);
          const problem=canEdit?blockProblemDetail(item,inputs,model,catalogue,tool=>toolGap(tool,workers)):{text:"Viewers cannot run blocks",tone:"error" as const};
          const lastRunId=item.runs.at(-1);
          const blockFailed=lastRunId?(() => {const r=runsById.get(lastRunId);return r?.state==="failed"?r:undefined;})():undefined;
          const blockErrText=blockErrors[item.id]||(blockFailed?(blockFailed.error??"The run stopped without a result."):undefined);
          const blockMessage=blockErrText?{tone:"error" as const,text:blockErrText,action:problem?undefined:{label:"Try again",onClick:()=>void send(item)}}:install.message(problem);
          return <div key={item.id} data-item={item.id}><WorkbenchFrame {...common} kind="block" label={BLOCKS.find(d=>d.type===item.block)?.label??item.block}
            onHeight={height=>{if(Math.abs(height-item.h)>8)change(x=>growBlock(x,item.id,Math.round(height)),false);}}>
            <PromptHelp fill={helpFill(wired.filter(w=>w.kind==="image"&&!w.at&&w.assetId).map(w=>w.assetId))}><CanvasBlockCard block={item} inputs={wired} thumb={input=>pictureSrc(input.kind==="video"&&input.at?`${url(input)}?t=${input.at.toFixed(1)}`:url(input),96)} models={models}
              onPorts={next=>reportPorts(item.id,next)} model={model} busy={busy} restorers={restorers} fourK={offersFourK(model,restorers.find(r=>r.id===item.params.restoreWith)??upscaler)}
              missing={problem?.text??null} missingTone={problem?.tone} message={blockMessage}
              onChange={patch=>{setBlockError(item.id,null);change(x=>updateItem<BlockItem>(x,item.id,patch));}} onSend={()=>void send(item)} onFocusInput={input=>setSelected([input.id])}
              onRemoveInput={canEdit?(input=>change(x=>{const edge=x.edges.find(e=>e.from===input.id&&e.to===item.id);return edge?disconnect(x,edge.id):x;})):undefined}
              onSwap={canEdit?()=>change(x=>reorderInput(x,item.id,0,1)):undefined}
              onReorderInputs={canEdit?(from,to)=>change(x=>reorderInput(x,item.id,from,to)):undefined}
              styles={styles} onSaveStyle={canEdit?()=>setStyleDialog({blockId:item.id,assetIds:wired.filter(w=>w.kind==="image").map(w=>w.assetId),name:""}):undefined}/></PromptHelp>
          </WorkbenchFrame></div>;
        }
        if(item.kind==="note")return <div key={item.id} data-item={item.id}><WorkbenchFrame {...common} kind="note" label="Note" onDoubleClick={()=>canEdit&&setEditing(item.id)}>
          <WorkbenchNote value={item.text} color={item.color} editing={editing===item.id} onChange={text=>change(x=>updateItem(x,item.id,{text}))}/></WorkbenchFrame></div>;
        if(item.kind==="text")return <div key={item.id} data-item={item.id}><WorkbenchFrame {...common} kind="text" label="Text" onDoubleClick={()=>canEdit&&setEditing(item.id)}>
          <WorkbenchText value={item.text} editing={editing===item.id} onChange={text=>change(x=>updateItem(x,item.id,{text}))}/></WorkbenchFrame></div>;
        const rename=canEdit?{renaming:renaming===item.id,onRenameStart:()=>setRenaming(item.id),onRename:(name:string|null)=>{setRenaming(null);if(name&&name!==item.name)change(x=>updateItem(x,item.id,{name}));}}:{};
        if(item.kind==="section"){
          /* A folded group is a small folder at its corner; double-click opens it. */
          const folded=!!item.group&&!!item.folded;
          return <div key={item.id} data-item={item.id}><WorkbenchFrame {...common} {...rename} {...(folded?{...FOLDER_SIZE,onResizeStart:undefined}:{})} kind="section" group={item.group?folded?"folded":"open":undefined}
            label={item.name} name={item.name} onDoubleClick={canEdit?()=>folded?change(x=>foldGroup(x,item.id,false)):setRenaming(item.id):undefined}>
            {folded?<WorkbenchFolder count={inside(b,item).length}/>:<span/>}</WorkbenchFrame></div>;
        }
        if(item.kind==="swatch")return <div key={item.id} data-item={item.id}><WorkbenchFrame {...common} kind="swatch" label={item.color}><WorkbenchSwatch color={item.color}/></WorkbenchFrame></div>;
        if(item.kind==="model"&&far)return <div key={item.id} data-item={item.id}><WorkbenchFrame {...common} far kind="media" label={item.name??"3D model"}
          onDoubleClick={()=>setModel3d(item)}><WorkbenchFar icon={<Box3D size={16}/>} title={item.name??"3D model"}/></WorkbenchFrame></div>;
        return <div key={item.id} data-item={item.id}><WorkbenchFrame {...common} {...rename} far={far} kind="media" label={item.name??item.kind} name={item.name??(item.kind==="model"?"3D model":item.kind==="video"?"Video":"Picture")}
          /* The size under a frame is for one picked item: with several picked, close frames' sizes ran into the next name. */
          meta={selected.length>1?undefined:[item.kind==="model"?"3D model":lone?.id===item.id&&lonePixels?`${lonePixels.width} × ${lonePixels.height}`:pixels[item.assetId],lone?.id===item.id?loneModel:undefined].filter(Boolean).join(" · ")||undefined}
          plus={canEdit?{label:"Connect to a block",onPointerDown:e=>pressPlus(e,item)}:undefined}
          onDoubleClick={()=>item.kind==="model"?setModel3d(item):item.kind==="image"&&canEdit?openInEditor(item):setViewer(item)}
          carrying={drop.hovering&&drag?.kind==="move"&&drag.ids[0]===item.id}
          docking={dock&&drag?.kind==="move"&&drag.ids[0]===item.id?dockAt(item,drag.last,effectiveView.zoom):undefined}
>
          <WorkbenchMedia kind={item.kind} at={item.at} onStop={canEdit&&item.kind==="video"?seconds=>change(x=>updateItem<MediaItem>(x,item.id,{at:Math.round(seconds*10)/10}),false):undefined} src={item.kind==="image"?pictureSrc(url(item),item.w*effectiveView.zoom,window.devicePixelRatio||1):url(item)}
            poster={item.kind==="video"?pictureSrc(url(item),item.w*effectiveView.zoom,window.devicePixelRatio||1):undefined} label={item.name??item.kind}
            onSize={(w,h,src)=>isOriginal(src)&&setPixels(p=>p[item.assetId]?p:{...p,[item.assetId]:`${w} × ${h}`})}
            holding={item.runId&&seenGhostRuns.current.has(item.runId)?<ResultSlot status={<SparkleLoader size="sm" label="Generating"/>}><ShimmerText>Generating</ShimmerText></ResultSlot>:undefined}>
            {item.kind==="model"&&<Suspense fallback={<OrbitLoader/>}><OrbitPreview url={url(item)} compact active={isSel} camera={item.camera} onCamera={camera=>change(x=>updateItem<MediaItem>(x,item.id,{camera}))}/></Suspense>}
          </WorkbenchMedia>
          {drop.overlayFor(item)}
        </WorkbenchFrame></div>;
      })}
      {sketch?.length?<WorkbenchSketch paths={sketch.map(stroke=>({d:strokePath(stroke.points),width:stroke.width,ink:stroke.ink}))}/>:null}
    </WorkbenchStage>
    {phoneLink.dialog}
    {sheetSource.dialog}
    {materialDialog&&<Dialog open title="Save as material" onClose={()=>setMaterialDialog(null)} footer={<><Button variant="secondary" onClick={()=>setMaterialDialog(null)}>Cancel</Button>
      <Button variant="primary" disabled={!materialDialog.name.trim()} onClick={()=>{const draft=materialDialog;setMaterialDialog(null);saveAsMaterial(draft.assetId,draft.name.trim());}}>Save</Button></>}>
      <TextField label="Name" value={materialDialog.name} onChange={name=>setMaterialDialog(d=>d&&{...d,name})} placeholder="Cognac leather" autoFocus/>
    </Dialog>}
    {styleDialog&&<Dialog open title="Save style" onClose={()=>setStyleDialog(null)} footer={<><Button variant="secondary" onClick={()=>setStyleDialog(null)}>Cancel</Button>
      <Button variant="primary" disabled={!styleDialog.name.trim()} onClick={()=>{const draft=styleDialog;setStyleDialog(null);void saveStyle(call,workspace.id,project.id,draft.name.trim(),draft.assetIds)
        .then(saved=>{setStyles(list=>[saved,...list]);change(x=>{const current=itemById(x,draft.blockId);return isBlock(current)?updateItem<BlockItem>(x,draft.blockId,{params:{...current.params,style:saved.id}}):x;});})
        .catch(e=>setError((e as Error).message));}}>Save</Button></>}>
      <TextField label="Name" value={styleDialog.name} onChange={name=>setStyleDialog(d=>d&&{...d,name})} placeholder="Golden hour film" autoFocus/>
    </Dialog>}
    {(error||state.error||runsError)&&<Notice priority={40} title="The canvas could not do that" actions={<Button variant="secondary" onClick={()=>setError("")}>Dismiss</Button>}>{error||state.error||runsError}</Notice>}
    <MediaViewer open={!!viewer} src={viewer?url(viewer):""} name={viewer?.name??"Picture"} mediaType={viewer?.kind==="video"?"video":"image"} onClose={()=>setViewer(null)} onCrop={canEdit&&viewer?.kind==="image"?cropOnBoard:undefined}
      info={viewer?<PictureDetails call={call} workspaceId={workspace.id} item={viewer} titles={titles} drop={drop.dropOf(viewer)?.record}/>:undefined}/>
    <Dialog open={!!model3d} wide title={model3d?.name??"3D model"} onClose={()=>setModel3d(null)} footer={<Button onClick={()=>setModel3d(null)}>Close</Button>}>
      {model3d&&<Suspense fallback={<OrbitLoader/>}><Studio3DViewer url={url(model3d)} size="dialog" camera={model3d.camera} onCamera={canEdit?(camera=>change(x=>updateItem<MediaItem>(x,model3d.id,{camera}))):undefined}/></Suspense>}</Dialog>
    <Dialog open={!!details} className="ds-dialog--compact" title={details?.name||"Details"} onClose={()=>setDetails(null)}>
      {details&&<PictureDetails call={call} workspaceId={workspace.id} item={details} titles={titles} drop={drop.dropOf(details)?.record}/>}</Dialog>
    {install.dialog}
    <Dialog open={help} wide title="Keyboard shortcuts" onClose={()=>setHelp(false)} footer={<Button onClick={()=>setHelp(false)}>Close</Button>}>
      <ShortcutSheet groups={SHORTCUTS}/>
    </Dialog>
  </div></PromptHelp>;
}

const isTyping=(target:EventTarget|null)=>target instanceof HTMLElement&&(target.isContentEditable||["INPUT","TEXTAREA","SELECT"].includes(target.tagName));
/** Width / height of a picture or clip, for its box on the board. */
function measure(src:string,kind:"image"|"video"|"model"):Promise<number>{
  return new Promise(resolve=>{
    if(kind==="video"){const v=document.createElement("video");v.preload="metadata";v.onloadedmetadata=()=>resolve(v.videoWidth/v.videoHeight||16/9);v.onerror=()=>resolve(16/9);v.src=src;return;}
    const i=new Image();i.onload=()=>resolve(i.naturalWidth/i.naturalHeight||1);i.onerror=()=>resolve(1);i.src=src;
  });
}

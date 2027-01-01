/* The Workbench: an infinite canvas of pictures and blocks (rule 81, Canvas mode,). Laid out as a
   workbench: a floating tool bar at the top centre, the file at the top left, zoom at the top right; pictures carry
   their name above, their size below, a toolbar over them and a + handle on the right edge; blocks are cards wired to
   their pictures; results land to the right. These parts draw it; the screen keeps the board and the runs. */
import "./workbench.css";
import {Children,memo,startTransition,useEffect,useLayoutEffect,useRef,useState,type DragEvent,type PointerEvent as ReactPointerEvent,type ReactNode} from "react";
import {AlertCircle,Folder,Info,Minus,Pause,Play,Plus,Send,X} from "lucide-react";
import {Badge,Button,IconButton,Meta,ShimmerText,SparkleLoader,Tooltip,emitGlitter} from "./components";
import {toWorld,wheelIntent,wheelOwner,zoomAt,type WheelOwner,type WorkbenchView} from "./workbench-view";
import {handleStageDrop} from "./workbench-drop";
import {liftAbove,placePanel,trayBoxes} from "./stay-clear";
import {WrapDots} from "./WrapDots";
import {copyWidth,firstCopy,hasShownCopy,noteShownCopy} from "./picture-copies";
import {beginCanvasMotion,endCanvasMotion,enqueueImageDecode,isCanvasMoving,touchCanvasMotion,whenCanvasIdle} from "./canvas-motion";

const cx=(...names:(string|false|null|undefined)[])=>names.filter(Boolean).join(" ");
/** How long a pan or zoom rests before the board is told its new view (one re-render per gesture, not per frame). */
const COMMIT_MS=260;
/** The board shows a sparse, faint dot grid: the dots stay 35-80 screen pixels apart at every zoom. */
const gridStep=(zoom:number)=>{let grid=48*zoom;while(grid<35)grid*=2;while(grid>80)grid/=2;return grid;};
const typing=(target:EventTarget|null)=>target instanceof HTMLElement&&(target.isContentEditable||["INPUT","TEXTAREA","SELECT"].includes(target.tagName));

/** The infinite stage: dot grid, pan (Space + drag, middle or right drag, two-finger scroll, arrows), zoom (wheel,
 *  pinch, + and −) around the pointer, files dropped at a world point. Children are placed in world coordinates. */
type Styled={style:Pick<CSSStyleDeclaration,"transform"|"backgroundSize"|"backgroundPosition"|"setProperty">};
/** Puts a view on screen: the world's transform and the grid always, --wb-zoom only when `settled` (see paint). */
export function paintStage(stage:Styled,world:Styled,v:WorkbenchView,settled:boolean){
  world.style.transform=`translate(${v.x}px,${v.y}px) scale(${v.zoom})`;if(settled)world.style.setProperty("--wb-zoom",String(v.zoom));
  const grid=gridStep(v.zoom);stage.style.backgroundSize=`${grid}px ${grid}px`;stage.style.backgroundPosition=`${v.x}px ${v.y}px`;
}
export function WorkbenchStage({view,onView,children,overlay,label,onBackgroundPointerDown,onDropFiles,onDropAsset,onDragAt,onContextMenuAt}:{
  /** A right-click that did not pan the board (the selection's menu at the pointer). */onContextMenuAt?:(event:{clientX:number;clientY:number})=>void;
  view:WorkbenchView;onView:(view:WorkbenchView)=>void;children:ReactNode;/** Screen-space layers: bars, menus, the marquee. */overlay?:ReactNode;label:string;
  onBackgroundPointerDown?:(event:ReactPointerEvent<HTMLDivElement>,world:{x:number;y:number})=>void;
  onDropFiles?:(files:File[],world:{x:number;y:number})=>void;
  /** A Library asset dragged in (its id); `from.material` when it is a tile of the material tray. */onDropAsset?:(assetId:string,world:{x:number;y:number},from:{material?:string;media?:string})=>void;
  /** Where a dragged file is over the board (world), and null when it leaves: a picture can show where it would land. */onDragAt?:(world:{x:number;y:number}|null)=>void;
}){
  const ref=useRef<HTMLDivElement>(null),worldRef=useRef<HTMLDivElement>(null);
  /* The view on screen. During a pan or zoom it runs ahead of the committed `view`: the world, the grid and the zoom
     variable are moved directly every frame and the board is told once the gesture rests (COMMIT_MS), so a board with
     thousands of items pans and zooms without re-rendering them each frame. */
  const latest=useRef(view),committedZoom=useRef(view.zoom),paintedZoom=useRef<number|null>(null),pending=useRef<number|undefined>(undefined),rafPaint=useRef<number|null>(null),dragging=useRef(false),panMoved=useRef(false),stageRect=useRef<DOMRect|null>(null);
  const [over,setOver]=useState(false);
  const readRect=()=>{const el=ref.current;if(!el)return null;const r=el.getBoundingClientRect();stageRect.current=r;return r;};
  const local=(event:{clientX:number;clientY:number})=>{const r=stageRect.current??readRect();return r?{x:event.clientX-r.left,y:event.clientY-r.top}:{x:event.clientX,y:event.clientY};};
  /* `settled` false (a gesture's frames) moves only the world and the grid: --wb-zoom feeds outlines, wires and labels on
     every item, and setting it restyled the whole board each frame (469 ms per wheel step on 1,600 items against 0.1 ms
     for the transform alone,). Pure pan commits also skip rewriting --wb-zoom when the zoom did not change. */
  const paint=(v:WorkbenchView,settled=true)=>{
    if(!ref.current||!worldRef.current)return;
    const writeZoom=settled&&paintedZoom.current!==v.zoom;
    paintStage(ref.current,worldRef.current,v,writeZoom);
    if(settled)paintedZoom.current=v.zoom;
  };
  const tell=useRef(onView);tell.current=onView;
  const commit=()=>{
    if(pending.current!==undefined){clearTimeout(pending.current);pending.current=undefined;}
    if(rafPaint.current!==null){cancelAnimationFrame(rafPaint.current);rafPaint.current=null;}
    delete ref.current?.dataset.moving;
    committedZoom.current=latest.current.zoom;
    paint(latest.current,true);
    const next=latest.current;
    startTransition(()=>tell.current(next));
  };
  const preview=(v:WorkbenchView,scheduleCommit=true)=>{
    latest.current=v;
    if(ref.current)ref.current.dataset.moving="";
    if(rafPaint.current===null){
      rafPaint.current=requestAnimationFrame(()=>{
        rafPaint.current=null;
        paint(latest.current,false);
      });
    }
    if(scheduleCommit&&!dragging.current){
      touchCanvasMotion(COMMIT_MS+80);
      if(pending.current!==undefined)clearTimeout(pending.current);
      pending.current=window.setTimeout(commit,COMMIT_MS);
    }
  };
  /* A view set from outside (fit, keys, a loaded board) wins over idle state, never clobbering an active gesture. */
  useLayoutEffect(()=>{
    if(!dragging.current&&pending.current===undefined){
      latest.current=view;
      committedZoom.current=view.zoom;
      paint(view,true);
    }
  },[view]);
  useEffect(()=>{
    const el=ref.current;if(!el)return;
    const syncRect=()=>{stageRect.current=el.getBoundingClientRect();};
    syncRect();
    const ro=typeof ResizeObserver!=="undefined"?new ResizeObserver(syncRect):null;
    ro?.observe(el);
    window.addEventListener("resize",syncRect);
    window.addEventListener("scroll",syncRect,true);
    return()=>{ro?.disconnect();window.removeEventListener("resize",syncRect);window.removeEventListener("scroll",syncRect,true);};
  },[]);
  useEffect(()=>()=>{
    if(pending.current!==undefined){clearTimeout(pending.current);pending.current=undefined;}
    if(rafPaint.current!==null){cancelAnimationFrame(rafPaint.current);rafPaint.current=null;}
    if(dragging.current){dragging.current=false;endCanvasMotion();}
  },[]);
  useEffect(()=>{
    const stage=ref.current;if(!stage)return;
    let owner:WheelOwner|undefined;
    const wheel=(event:WheelEvent)=>{
      /* A scrolling panel or the board owns the wheel from a gesture's first tick until it rests; pinch and Ctrl
         always zoom the board. */
      if(!event.ctrlKey&&!event.metaKey){
        const over=!!(event.target as Element).closest?.("[data-scrolls]");
        owner=wheelOwner(owner,over,event.timeStamp,COMMIT_MS);
        if(owner.panel){if(!over)event.preventDefault();return;}
      }
      event.preventDefault();const v=latest.current;
      /* About ×1.4 per wheel notch. */
      if(wheelIntent(event)==="zoom")preview(zoomAt(v,local(event),Math.exp(-event.deltaY*(event.ctrlKey||event.metaKey?.0034:.0034))),true);
      else preview({...v,x:v.x-event.deltaX,y:v.y-event.deltaY},true);
    };
    stage.addEventListener("wheel",wheel,{passive:false});
    return()=>stage.removeEventListener("wheel",wheel);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- preview reads refs only
  },[]);
  useEffect(()=>{
    const setHand=(on:boolean)=>{ref.current?.classList.toggle("ds-wb--hand",on);};
    const down=(event:KeyboardEvent)=>{if(event.code==="Space"&&!typing(event.target)&&!ref.current?.closest("[hidden]")){event.preventDefault();setHand(true);}};
    const up=(event:KeyboardEvent)=>{if(event.code==="Space")setHand(false);};
    const blur=()=>setHand(false);
    window.addEventListener("keydown",down);window.addEventListener("keyup",up);window.addEventListener("blur",blur);
    return()=>{window.removeEventListener("keydown",down);window.removeEventListener("keyup",up);window.removeEventListener("blur",blur);};
  },[]);
  const pan=(event:ReactPointerEvent<HTMLDivElement>)=>{
    const start={x:event.clientX,y:event.clientY},from=latest.current,target=event.currentTarget;let moved=false;panMoved.current=false;
    if(pending.current!==undefined){clearTimeout(pending.current);pending.current=undefined;}
    readRect();
    dragging.current=true;beginCanvasMotion();
    target.setPointerCapture(event.pointerId);target.classList.add("ds-wb--panning");
    const move=(e:PointerEvent)=>{if(Math.abs(e.clientX-start.x)+Math.abs(e.clientY-start.y)>3){moved=true;panMoved.current=true;}preview({...from,x:from.x+e.clientX-start.x,y:from.y+e.clientY-start.y},false);};
    const end=()=>{
      target.classList.remove("ds-wb--panning");
      target.removeEventListener("pointermove",move);target.removeEventListener("pointerup",end);target.removeEventListener("pointercancel",end);
      if(dragging.current){dragging.current=false;commit();endCanvasMotion();}
      if(moved)target.addEventListener("contextmenu",e=>e.preventDefault(),{once:true});
    };
    target.addEventListener("pointermove",move);target.addEventListener("pointerup",end);target.addEventListener("pointercancel",end);
  };
  const dropPoint=(event:DragEvent)=>toWorld(latest.current,local(event));
  return <div ref={ref} className={cx("ds-wb",over&&"ds-wb--drop")} role="application" aria-label={label} tabIndex={0}
    onPointerDownCapture={event=>{if(ref.current?.classList.contains("ds-wb--hand")||event.button===1||event.button===2){event.preventDefault();event.stopPropagation();pan(event);}}}
    onPointerDown={event=>{if(event.target===event.currentTarget||(event.target as HTMLElement).dataset.wbBackground!==undefined)onBackgroundPointerDown?.(event,toWorld(latest.current,local(event)));}}
    onContextMenu={event=>{event.preventDefault();if(!panMoved.current)onContextMenuAt?.(event);}}
    onDragOver={event=>{if(onDropFiles||onDropAsset){event.preventDefault();setOver(true);onDragAt?.(dropPoint(event));}}} onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null)){setOver(false);onDragAt?.(null);}}}
    onDrop={event=>{event.preventDefault();setOver(false);handleStageDrop(event.dataTransfer,dropPoint(event),{onDropFiles,onDropAsset,onDragAt});}}>
    <div ref={worldRef} className="ds-wb__world" data-wb-background="">{children}</div>
    {overlay}
  </div>;
}

/** A floating group of controls at an edge of the stage (file top left, tools top centre, zoom top right). */
export function WorkbenchCorner({place,children}:{place:"top-left"|"top"|"top-right"|"bottom-right"|"bottom-left";children:ReactNode}){
  return <div className={`ds-wb-corner ds-wb-corner--${place}`}>{children}</div>;
}
/** The tool bar: one glass row of tools; the active tool is the accent. */
export function WorkbenchBar({label,children}:{label:string;children:ReactNode}){
  return <div className="ds-wb-bar" role="toolbar" aria-label={label}>{children}</div>;
}
export function WorkbenchTool({label,shortcut,active,onClick,children}:{label:string;shortcut?:string;active?:boolean;onClick:()=>void;children:ReactNode}){
  return <Tooltip content={shortcut?`${label} (${shortcut})`:label}><button type="button" className="ds-wb-tool" aria-label={label} aria-pressed={active} onClick={onClick}>{children}</button></Tooltip>;
}
export const WorkbenchDivider=()=><span className="ds-wb-bar__divider" aria-hidden/>;

/** One thing on the board at its world box. Selected: the accent outline, its name above, its size below, its
 *  toolbar over it; the + handle on the right edge starts a wire. Labels keep their size at every zoom. */
export function WorkbenchFrame({far,x,y,w,h,name,meta,selected,hovered,toolbar,plus,kind="media",onPointerDown,onDoubleClick,onPointerEnter,onPointerLeave,carrying,accepting,docking,onHeight,onResizeStart,renaming,onRename,onRenameStart,arriving,group,children,label}:{
  /** A section that is a group (Ctrl+G): a grey outline and a folder in its name chip; folded, a small folder (WorkbenchFolder). */group?:"open"|"folded";
  /** Just landed on the board: it pops in once. */arriving?:boolean;
  /** Renaming: double-click the name (or a section) to edit it in place; Enter or a click away keeps it, Escape keeps the old name. */
  renaming?:boolean;onRenameStart?:()=>void;onRename?:(name:string|null)=>void;
  /** Drag from a corner to resize; without it no corners are drawn (viewers, blocks). */onResizeStart?:(corner:"nw"|"ne"|"sw"|"se",event:ReactPointerEvent<HTMLElement>)=>void;
  /** A block grows with its fields: told its rendered height (world units) so the board can place around it. */onHeight?:(height:number)=>void;
  /** Seen from far (rule 81): no + handle and no measuring; a block keeps its last height and shows WorkbenchFar. */far?:boolean;
  x:number;y:number;w:number;h:number;name?:string;meta?:ReactNode;selected?:boolean;/** A wire is being dragged over it and may land here. */hovered?:boolean;
  /** Carried onto another picture as a material (rule 81): it fades so the part it will land on shows. */carrying?:boolean;
  /** A block that would take what is carried over it (rule 81): its input box lights up as the place to drop. */accepting?:boolean;
  /** Carried over a block that takes it: shrinks around the pointer (x, y inside the frame) to a reference-sized thumbnail. */
  docking?:{x:number;y:number;scale:number};
  toolbar?:ReactNode;plus?:{label:string;onPointerDown:(event:ReactPointerEvent<HTMLButtonElement>)=>void};
  kind?:"media"|"block"|"note"|"text"|"section"|"swatch";label:string;
  onPointerDown?:(event:ReactPointerEvent<HTMLDivElement>)=>void;onDoubleClick?:()=>void;onPointerEnter?:()=>void;onPointerLeave?:()=>void;children:ReactNode;
}){
  const own=useRef<HTMLDivElement>(null),tellHeight=useRef(onHeight);tellHeight.current=onHeight;
  const measuring=!!onHeight;
  useEffect(()=>{
    const el=own.current;if(!el||!measuring||far||typeof ResizeObserver==="undefined")return;
    /* A hidden or detached frame measures 0: never tell that (the board then refused to save, items.N.h must be > 0). */
    const watch=new ResizeObserver(()=>{if(el.offsetHeight>0)tellHeight.current?.(el.offsetHeight);});watch.observe(el);return()=>watch.disconnect();
  },[measuring,far]);
  return <div ref={own} className={cx("ds-wb-frame",`ds-wb-frame--${kind}`)} data-far={far||undefined} data-selected={selected||undefined} data-hovered={hovered||undefined} data-carrying={carrying||undefined} data-accepting={accepting||undefined} data-docking={docking?true:undefined} data-arriving={arriving||undefined} data-group={group} aria-label={label} role="group"
    style={{...(kind==="block"&&!far?{left:x,top:y,width:w}:{left:x,top:y,width:w,height:h}),...(docking?{transform:`scale(${docking.scale})`,transformOrigin:`${docking.x}px ${docking.y}px`}:{})}} onPointerDown={onPointerDown} onDoubleClick={onDoubleClick} onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
    {name!==undefined&&(selected||kind==="section"||renaming)&&(renaming&&onRename
      ?<input className="ds-wb-frame__name ds-wb-frame__name--edit ds-wb-fixed" aria-label="Name" autoFocus defaultValue={name} maxLength={120}
        onPointerDown={event=>event.stopPropagation()} onFocus={event=>event.currentTarget.select()}
        onKeyDown={event=>{event.stopPropagation();if(event.key==="Enter")onRename(event.currentTarget.value.trim()||null);if(event.key==="Escape")onRename(null);}}
        onBlur={event=>onRename(event.currentTarget.value.trim()||null)}/>
      :<div className="ds-wb-frame__name ds-wb-fixed" title={onRenameStart?"Double-click to rename":undefined}
        onDoubleClick={onRenameStart?event=>{event.stopPropagation();onRenameStart();}:undefined}>{group&&<Folder size={12} aria-hidden/>}{name}</div>)}
    {children}
    {selected&&onResizeStart&&(["nw","ne","sw","se"] as const).map(corner=><i key={corner} className="ds-wb-frame__corner ds-wb-fixed" data-c={corner}
      onPointerDown={event=>{event.stopPropagation();onResizeStart(corner,event);}}/>)}
    {selected&&meta&&<div className="ds-wb-frame__meta ds-wb-fixed">{meta}</div>}
    {selected&&toolbar&&<div className="ds-wb-frame__toolbar ds-wb-fixed" onPointerDown={event=>event.stopPropagation()}>{toolbar}</div>}
    {plus&&!far&&<button type="button" className="ds-wb-frame__plus ds-wb-fixed" aria-label={plus.label} title={plus.label}
      onPointerDown={event=>{event.stopPropagation();plus.onPointerDown(event);}}><Plus size={16}/></button>}
  </div>;
}
/** A block or 3D card seen from far (rule 81): only its icon and title, in board units, on the card's surface. The board
 *  draws it when the card is under about 128 px on screen, where its fields could not be read, so a zoomed-out board lays
 *  out a few elements per card instead of the whole block. */
export function WorkbenchFar({icon,title,state}:{icon?:ReactNode;title:string;/** Something failed or is missing here: its mark takes the icon's place. */state?:"failed"|"needs"}){
  return <div className="ds-wb-far" data-state={state} title={state==="failed"?`${title}: failed`:state?`${title}: needs something`:undefined}>{state==="failed"?<AlertCircle size={16} aria-label="Failed"/>:state?<Info size={16} aria-label="Needs something"/>:icon}<span>{title}</span></div>;
}
/** A board seen small (the Canvas home, rule 81): up to four of its pictures on the board's dotted ground. */
export function WorkbenchPreview({srcs,label}:{srcs:readonly string[];label:string}){
  return <div className="ds-wb-preview" data-count={Math.min(srcs.length,4)} role="img" aria-label={label}>
    {srcs.slice(0,4).map((src,index)=><img key={index} src={src} alt="" loading="lazy" decoding="async" draggable={false}/>)}
  </div>;
}
/** A folded group's face (rule 81): a folder and how many things it holds. Double-click opens it on the board. */
export function WorkbenchFolder({count}:{count:number}){
  return <div className="ds-wb-folder"><Folder size={28} aria-hidden/><Meta>{count===1?"1 item":`${count} items`}</Meta></div>;
}
/** What a media item shows: the picture, the clip (muted, looping) or a 3D view. */
export function WorkbenchMedia({kind,src,poster,label,children,onSize,at,onStop,holding}:{kind:"image"|"video"|"model";src:string;/** Cached poster image for clips at rest. */poster?:string;label:string;
  /** A picture that just landed from a run: what its placeholder showed, kept over it until the picture has loaded. */holding?:ReactNode;
  /** A clip: where it was last stopped (seconds), and the call told where it stops now. */at?:number;onStop?:(seconds:number)=>void;/** The 3D view, for a model. */children?:ReactNode;/** The loaded file's pixel size and src (a smaller copy has its own size). */onSize?:(width:number,height:number,src:string)=>void}){
  /* Decoded off the main thread; the board asks for the copy that fits the size it is shown at. */
  if(kind==="image")return <WorkbenchPicture src={src} label={label} onSize={onSize} holding={holding}/>;
  /* A clip rests on its cached poster image so opening a board needs zero video decoders or MP4 fetches until Play. */
  if(kind==="video")return <WorkbenchClip src={src} poster={poster} label={label} at={at} onStop={onStop}/>;
  return <div className="ds-wb-media ds-wb-media--model">{children}</div>;
}
/** A picture that changes copy (zooming in asks for a larger one) keeps showing the copy it has until the new one is
 *  decoded, never downgrades back to a smaller cached copy, and fades in only when not already decoded.
 *  Mounted again (back in view), it starts from the largest copy it showed before (picture-copies.ts). */
const WorkbenchPicture=memo(function WorkbenchPicture({src,label,onSize,holding}:{src:string;label:string;onSize?:(width:number,height:number,src:string)=>void;holding?:ReactNode}){
  const initial=firstCopy(src);
  const [shown,setShown]=useState<string|undefined>(()=>typeof Image==="undefined"||hasShownCopy(initial)?initial:undefined);
  const onSizeRef=useRef(onSize);onSizeRef.current=onSize;
  const reportedRef=useRef<string|null>(null);
  useEffect(()=>{
    const target=shown===undefined?firstCopy(src):src;
    if(shown!==undefined&&(target===shown||copyWidth(target)<copyWidth(shown)))return;
    let alive=true,cancelIdle:(()=>void)|undefined;
    const cancel=enqueueImageDecode(()=>new Promise<void>(resolve=>{
      if(!alive){resolve();return;}
      const next=new Image();next.decoding="async";
      let done=false;
      const finish=()=>{if(done)return;done=true;resolve();};
      const commit=()=>{
        if(alive&&next.naturalWidth>0){
          noteShownCopy(target);
          reportedRef.current=target;
          onSizeRef.current?.(next.naturalWidth,next.naturalHeight,target);
          cancelIdle=whenCanvasIdle(()=>{if(alive)startTransition(()=>setShown(target));});
        }
        finish();
      };
      if(typeof next.decode==="function"){
        next.src=target;
        void next.decode().then(commit,()=>{if(next.complete&&next.naturalWidth>0)commit();else finish();});
      }else{next.onload=commit;next.onerror=finish;next.src=target;}
    }));
    return()=>{alive=false;cancelIdle?.();cancel();};
  },[src,shown]);
  if(shown===undefined){
    return <><div className="ds-wb-media" role="img" aria-label={label}/>{holding&&<div className="ds-wb-media__hold">{holding}</div>}</>;
  }
  return <img className="ds-wb-media" data-loaded="" src={shown} alt={label} draggable={false} decoding="async"
    onLoad={event=>{
      const w=event.currentTarget.naturalWidth,h=event.currentTarget.naturalHeight;
      noteShownCopy(shown);
      if(shown===initial&&reportedRef.current!==shown){reportedRef.current=shown;onSizeRef.current?.(w,h,shown);}
    }}/>;
},(a,b)=>a.src===b.src&&a.label===b.label&&a.holding===b.holding);
/** A clip on the board: rests on a lightweight poster image; only mounts and streams `<video>` once Play is pressed (or if poster fails).
 *  A small play button sits in its bottom-left corner while the pointer is on it (user 2026-12-07: "a little play button in the
 *  bottom left corner on hover"), so one press plays it; a click on a selected clip plays or pauses it too. Once it has played,
 *  a thin timeline beside the button stops it on any frame. Where it stops is reported (onStop) and given back (at): the board
 *  keeps it, a picture block wired to the clip takes that frame, and the clip opens on that frame again. */
function WorkbenchClip({src,poster,label,at,onStop}:{src:string;poster?:string;label:string;at?:number;onStop?:(seconds:number)=>void}){
  const [start]=useState(at&&at>0.05?at:0);
  const clip=useRef<HTMLVideoElement>(null),[playing,setPlaying]=useState(false),[live,setLive]=useState(start>0),[posterFailed,setPosterFailed]=useState(false);
  const [time,setTime]=useState(start),[duration,setDuration]=useState(0);
  const usePoster=!!poster&&!posterFailed&&!live;
  const toggle=()=>{
    if(usePoster){setLive(true);setPlaying(true);return;}
    const el=clip.current;if(!el)return;
    if(el.paused){el.currentTime=el.ended?0:el.currentTime;void el.play().then(()=>{setPlaying(true);setLive(true);}).catch(()=>undefined);}
    else{el.pause();setPlaying(false);}
  };
  const seek=(seconds:number)=>{const el=clip.current;if(!el)return;el.pause();setPlaying(false);el.currentTime=seconds;setTime(seconds);};
  const stop=(event:{stopPropagation:()=>void})=>event.stopPropagation();
  /* A click on a selected clip plays or pauses it; the first click only selects it, and a drag that moves the clip is not
     a click. The click still reaches the board as before. */
  const press=useRef<{x:number;y:number}|null>(null);
  const clickToggle=(event:{detail:number;clientX:number;clientY:number})=>{const at=press.current;press.current=null;if(event.detail>1||!at||Math.hypot(event.clientX-at.x,event.clientY-at.y)>4)return;toggle();};
  /* A clip that was stopped part-way opens on that frame (a media fragment), not on its poster. */
  const videoSrc=start>0?`${src}#t=${start}`:poster&&!posterFailed?src:`${src}#t=0.1`;
  return <div className="ds-wb-media ds-wb-media--video" data-playing={playing||undefined} data-live={live||undefined}
    onPointerDown={event=>{press.current=event.currentTarget.closest("[data-selected]")?{x:event.clientX,y:event.clientY}:null;}} onClick={clickToggle}>
    {usePoster
      ?<img src={poster} alt={label} draggable={false} decoding="async" loading="lazy" onError={()=>setPosterFailed(true)}/>
      :<video ref={clip} src={videoSrc} poster={start===0&&poster&&!posterFailed?poster:undefined} autoPlay={playing} aria-label={label} muted playsInline preload={playing?"auto":"metadata"}
        /* The app's hover preview would play it under the pointer and stop it elsewhere; the board's clip has its own button. */
        data-no-hover-preview onEnded={()=>setPlaying(false)} onPause={event=>onStop?.(event.currentTarget.currentTime)} onTimeUpdate={event=>setTime(event.currentTarget.currentTime)} onLoadedMetadata={event=>setDuration(event.currentTarget.duration||0)}/>}
    <span className="ds-wb-media__kind ds-wb-fixed" aria-hidden>Video</span>
    <button type="button" className="ds-wb-media__play ds-wb-fixed" aria-label={playing?`Pause ${label}`:`Play ${label}`} onPointerDown={stop} onClick={event=>{event.stopPropagation();toggle();}}>{playing?<Pause/>:<Play/>}</button>
    {live&&duration>0&&<input type="range" className="ds-wb-media__scrub ds-wb-fixed" aria-label={`Position in ${label}`} min={0} max={duration} step={1/24} value={time}
      onPointerDown={stop} onClick={stop} onKeyDown={stop} onChange={event=>seek(Number(event.currentTarget.value))}
      onPointerUp={event=>onStop?.(Number(event.currentTarget.value))} onKeyUp={event=>onStop?.(Number(event.currentTarget.value))}/>}
  </div>;
}
/** The quiet row of actions over a selected picture (Edit, Download, Quick actions, Details…). */
export function WorkbenchToolbar({label,children}:{label:string;children:ReactNode}){
  return <div className="ds-wb-toolbar" role="toolbar" aria-label={label}>{children}</div>;
}

/** One wired input of a block: its picture (numbered @1…@4 inside the prompt box) and its name. */
export type WorkbenchInput={key:string;/** What the input is and where its picture is: a picture, a clip (its first frame) or a 3D card (a tile). */kind:"image"|"video"|"model";src?:string;name:string;onActivate?:()=>void;
  /** Removes/disconnects this input (shown as the classic top-right corner X on hover, rule 65). */onRemove?:()=>void;
  /** Its name in the words (@1…), shown as a badge; a click puts it at the caret (as FotoField's and Create image's
   *  references do) and a double-click selects the input on the board (onActivate). */mention?:{label:string;onInsert:()=>void}};
/** Where a block's ports sit, from its top edge (world units): where each input's wire lands, and the out port. */
export type WorkbenchPorts={inputs:number[];out:number};
/** Visual state of a block's corner (i) indicator. */
export type WorkbenchBlockTone="idle"|"ready"|"info"|"error";
/** A status, hint or error message shown behind the block's corner (i) popover. */
export type WorkbenchBlockMessage={tone:WorkbenchBlockTone;text:string;action?:{label:string;onClick:()=>void}};

/** The space a floating part keeps to what it must not cover (screen px). */
const PANEL_GAP=8;
/** A block (the user's pick, 2026-12-01: design A with design C's settings line). Header: icon, title, state-coloured
 *  corner (i) button (its upward popover holds the description, missing-step hint and errors) and the out port.
 *  One inset prompt box holds the wired pictures as numbered thumbnails, the words (they grow, then offer the larger
 *  editor), with generous breathing room between pictures and text. Under it, one quiet line of facts (model · size ▾)
 *  opens the settings rows; while it runs only the action turns into the loader (rule 57). */
export function WorkbenchBlock({icon,title,meta,metaTitle,about,facts,inputs,prompt,body,children,send,message,problem,onPorts}:{
  icon:ReactNode;title:string;/** Beside the title (design A): the model's short name. */meta?:string;/** Its full name, shown on hover. */metaTitle?:string;
  /** What the block does, one line: shown inside the (i) popover. */about?:ReactNode;/** The settings line (design C): model · size · format. */facts?:string;
  inputs?:WorkbenchInput[];
  /** The words: a PromptField (the block's action sits in its last row). */prompt?:ReactNode;
  /** Content that belongs in the card itself, under the box (the Keyframes node's timeline, transitions and options);
   *  pointer presses in it stay in it, so dragging there does not move the block. */body?:ReactNode;
  /** The settings rows, shown when the facts line is opened. */children?:ReactNode;
  send?:{label:string;/** The button's word for a block without words ("Make 3D"…). */text?:string;onSend:()=>void;busy?:boolean;/** The one missing step (rule 26), shown in the (i) popover. */missing?:string|null;missingTone?:"info"|"error";
    /** The block cannot run: its button is the way out ("Install", "Start ComfyUI") instead of a grey Generate. */fix?:{label:string;onClick:()=>unknown;busy?:boolean}};
  /** What failed or is missing, on the card where the result would be asked for (a ProblemCard). It is then not said again in the (i) popover. */problem?:ReactNode;
  /** Explicit status or error message shown behind the corner (i) popover. */message?:WorkbenchBlockMessage|null;
  /** Told where the ports are whenever the block's layout changes, so wires land on the input port. */onPorts?:(ports:WorkbenchPorts)=>void;
}){
  const root=useRef<HTMLDivElement>(null),settings=useRef<HTMLDivElement>(null),infoRef=useRef<HTMLDivElement>(null),reported=useRef(""),[open,setOpen]=useState(false),[infoOpen,setInfoOpen]=useState(false);
  /* The settings float over the canvas under the facts line (design C) and close on Escape or a click outside. */
  useEffect(()=>{
    if(!open)return;
    /* A choice's own menu opens on the page body (Dropdown portal): a click in it is still inside the settings. */
    const away=(event:PointerEvent)=>{const target=event.target as Element|null;if(!settings.current?.contains(target)&&!target?.closest?.(".ds-menu"))setOpen(false);};
    const key=(event:KeyboardEvent)=>{if(event.key==="Escape")setOpen(false);};
    const timer=setTimeout(()=>window.addEventListener("pointerdown",away,true),0);window.addEventListener("keydown",key);
    return()=>{clearTimeout(timer);window.removeEventListener("pointerdown",away,true);window.removeEventListener("keydown",key);};
  },[open]);
  /* The corner (i) popover opens upward above the block and closes on Escape or an outside pointer press. */
  useEffect(()=>{
    if(!infoOpen)return;
    const away=(event:PointerEvent)=>{if(!infoRef.current?.contains(event.target as Node))setInfoOpen(false);};
    const key=(event:KeyboardEvent)=>{if(event.key==="Escape")setInfoOpen(false);};
    const timer=setTimeout(()=>window.addEventListener("pointerdown",away,true),0);window.addEventListener("keydown",key);
    return()=>{clearTimeout(timer);window.removeEventListener("pointerdown",away,true);window.removeEventListener("keydown",key);};
  },[infoOpen]);
  /* The settings stay inside the window (stay-clear.ts). Placed when they open or change; a pan or zoom carries the
     panel with its card, and it is placed again once the view rests, so no frame of a gesture reads the layout. */
  const pop=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(!open)return;
    const card=root.current,panel=pop.current,stage=card?.closest(".ds-wb");if(!card||!panel||!stage)return;
    let frame=0,waiting=()=>{};
    const place=()=>{frame=0;placePanel(card,panel,stage,PANEL_GAP);};
    const next=()=>{frame||=requestAnimationFrame(place);};
    const changed=()=>{waiting();waiting=whenCanvasIdle(next);};
    if(isCanvasMoving())changed();else place();
    window.addEventListener("resize",changed);
    const world=stage.querySelector(".ds-wb__world"),watch=typeof MutationObserver==="undefined"?null:new MutationObserver(changed);
    if(world)watch?.observe(world,{attributes:true,attributeFilter:["style"]});
    return()=>{window.removeEventListener("resize",changed);watch?.disconnect();waiting();cancelAnimationFrame(frame);};
  });
  const panelOpen=open||infoOpen;
  useEffect(()=>{
    if(!panelOpen)return;
    const frame=root.current?.closest<HTMLElement>(".ds-wb-frame");
    const stage=root.current?.closest<HTMLElement>(".ds-wb");
    if(frame)frame.dataset.panelOpen="";
    if(stage)stage.dataset.panelOpen="";
    return()=>{
      if(frame)delete frame.dataset.panelOpen;
      if(stage)delete stage.dataset.panelOpen;
    };
  },[panelOpen]);
  const count=inputs?.length??0;
  /* No Settings button over an empty panel (rows a block leaves out are false or null). */
  const hasSettings=Children.toArray(children).length>0;
  /* Ports are read when the block's box settles (ResizeObserver runs after the browser's own layout), never during a
     render: a layout effect on every render read offsetTop right after React's writes and forced a layout of the whole
     board for each block (2.1 s of an 8.1 s open on 1,600 items,). */
  const tellPorts=useRef(onPorts);tellPorts.current=onPorts;
  const measuring=!!onPorts;
  useEffect(()=>{
    const el=root.current;if(!el||!measuring)return;
    const measure=()=>{
      const onPorts=tellPorts.current;if(!onPorts)return;
      const top=(node:HTMLElement)=>{let y=node.offsetHeight/2,n:HTMLElement|null=node;while(n&&n!==el){y+=n.offsetTop;n=n.offsetParent as HTMLElement|null;}return y;};
      const inPort=el.querySelector<HTMLElement>(".ds-wb-port--in"),out=el.querySelector<HTMLElement>(".ds-wb-port--out"),y=inPort?top(inPort):out?top(out):24;
      const ports={inputs:Array.from({length:Math.max(count,1)},()=>y),out:out?top(out):24},key=JSON.stringify(ports);
      if(key!==reported.current){reported.current=key;onPorts(ports);}
    };
    if(typeof ResizeObserver==="undefined"){measure();return;}
    const watch=new ResizeObserver(()=>measure());watch.observe(el);return()=>watch.disconnect();
  },[measuring,count,hasSettings]);
  const primaryMessage:WorkbenchBlockMessage|null=problem?null:message??(send?.missing?{tone:send.missingTone??"info",text:send.missing}:null);
  const tone:WorkbenchBlockTone=primaryMessage?.tone??(problem||!send||send.busy?"idle":"ready");
  const hintId=`${title}-missing`;
  const go=(target?:HTMLElement|null)=>{if(!send||send.busy)return;if(send.missing){setInfoOpen(true);return;}emitGlitter(target??root.current?.querySelector<HTMLElement>(".ds-wb-block__go")??null,"burst");send.onSend();};
  const aria={"aria-disabled":!!send?.missing||undefined,"aria-describedby":infoOpen&&primaryMessage?hintId:undefined};
  const pictures=count>0&&<div className="ds-wb-block__inputs">
    {inputs!.map(input=><span key={input.key} className="ds-wb-block__ref-wrap">
      <button type="button" className="ds-wb-block__ref" title={input.mention?`${input.name} · insert ${input.mention.label}`:input.name}
        aria-label={input.mention?`Insert ${input.mention.label} (${input.name})`:`Select ${input.name}`}
        onClick={input.mention?input.mention.onInsert:input.onActivate} onDoubleClick={input.mention?input.onActivate:undefined}>
        {input.kind==="model"||!input.src?<span className="ds-wb-block__ref-tile">3D</span>:input.kind==="video"&&!/[?&]w=/.test(input.src)?<video src={`${input.src}#t=0.1`} muted playsInline preload="metadata"/>:<img src={input.src} alt="" draggable={false} decoding="async"/>}
      </button>
      {input.mention&&<span className="ds-wb-block__ref-badge" aria-hidden><Badge>{input.mention.label.replace(/^@/,"")}</Badge></span>}
      {input.onRemove&&<IconButton className="ds-corner-x" label={`Disconnect ${input.name}`} onPointerDown={event=>event.stopPropagation()} onClick={input.onRemove}><X size={12}/></IconButton>}
    </span>)}
  </div>;
  return <div ref={root} className="ds-wb-block" onKeyDown={event=>{if(event.key==="Enter"&&(event.ctrlKey||event.metaKey)&&send&&!send.missing&&!send.busy){event.preventDefault();go();}}}>
    <div className="ds-wb-block__head">
      <span className="ds-wb-block__icon" aria-hidden>{icon}</span><span className="ds-wb-block__title">{title}</span>{meta&&(hasSettings?<button type="button" className="ds-wb-block__meta" title={metaTitle??meta} aria-label={`${metaTitle??meta}: settings`} onPointerDown={event=>event.stopPropagation()} onClick={()=>setOpen(true)}>{meta}</button>:<span className="ds-wb-block__meta" title={metaTitle??meta}>{meta}</span>)}
      {(about||primaryMessage)&&<div ref={infoRef} className="ds-wb-block__info" onPointerDown={event=>event.stopPropagation()}>
        <button type="button" className="ds-wb-block__about-btn" data-tone={tone}
          aria-label={primaryMessage?`${title}: ${primaryMessage.text}`:`About ${title}`}
          aria-haspopup="dialog" aria-expanded={infoOpen} onClick={()=>setInfoOpen(v=>!v)}><Info size={14}/></button>
        {infoOpen&&<div className="ds-wb-block__info-pop" data-tone={tone} role="dialog" aria-label={`${title} info`}>
          {primaryMessage&&<p className="ds-wb-block__info-msg" data-tone={primaryMessage.tone} id={hintId}>{primaryMessage.text}</p>}
          {primaryMessage?.action&&<div className="ds-wb-block__info-actions">
            <Button variant="secondary" onClick={()=>{setInfoOpen(false);primaryMessage.action!.onClick();}}>{primaryMessage.action.label}</Button>
          </div>}
          {about&&<p className={cx("ds-wb-block__about",primaryMessage&&"ds-wb-block__about--sub")}>{about}</p>}
        </div>}
      </div>}
      <span className="ds-wb-port ds-wb-port--out" aria-hidden/>
    </div>
    <div className="ds-wb-block__box">
      <span className="ds-wb-port ds-wb-port--in" aria-hidden/>
      {pictures}
      {prompt}
    </div>
    {body&&<div className="ds-wb-block__body" onPointerDown={event=>event.stopPropagation()}>{body}</div>}
    {problem&&<div className="ds-wb-block__problem" onPointerDown={event=>event.stopPropagation()}>{problem}</div>}
    {/* One last row: the settings on the left, the block's one action on the right (solid, grey until it can run). */}
    {(hasSettings||send)&&<div className="ds-wb-block__foot">
      {hasSettings&&<div ref={settings} className="ds-wb-block__settings">
        <button type="button" className="ds-picker ds-wb-block__facts" aria-haspopup="dialog" aria-expanded={open} onClick={()=>setOpen(!open)}>
          <span className="ds-picker__value">{facts||"Settings"}</span><span className="ds-picker__caret" aria-hidden>▾</span>
        </button>
        {open&&<div ref={pop} className="ds-wb-block__pop" role="dialog" aria-label={`${title} settings`} onPointerDown={event=>event.stopPropagation()}>{children}</div>}
      </div>}
      {send?.fix&&!send.busy?<button type="button" data-once className="ds-wb-block__go ds-wb-block__go--fix" disabled={send.fix.busy} onPointerDown={event=>event.stopPropagation()} onClick={()=>void send.fix!.onClick()}>
        {send.fix.busy&&<SparkleLoader size="sm" color="currentColor"/>}{send.fix.label}</button>
      :send&&<button type="button" data-once className="ds-wb-block__go" aria-label={send.label} {...aria} disabled={send.busy} onClick={event=>go(event.currentTarget)}>
        {/* The loader takes the button's own ink: in the accent it vanished on the accent fill (user 2026-12-07). */}
        {send.busy?<SparkleLoader size="sm" color="currentColor" label="Generating"/>:send.text??send.label}</button>}
    </div>}
  </div>;
}

/** One setting of a block: its name on the left, the choice on the right (Aspect ratio · Original). */
export function WorkbenchRow({label,children}:{label:string;children:ReactNode}){
  return <div className="ds-wb-row" role="group" aria-label={label}><span className="ds-wb-row__label">{label}</span><span className="ds-wb-row__value">{children}</span></div>;
}

export type WorkbenchWire={id:string;from:{x:number;y:number};to:{x:number;y:number};/** Its block is running. */active?:boolean;
  /** A thing it joins is selected or under the pointer: the wire comes to full strength (the ComfyUI rework's quiet wires). */awake?:boolean};
/** A smooth connector that leaves and enters horizontally (the node-graph curve). */
export const wirePath=(a:{x:number;y:number},b:{x:number;y:number})=>{
  const dx=Math.max(40,Math.abs(b.x-a.x)*0.5);
  return `M ${a.x} ${a.y} C ${a.x+dx} ${a.y}, ${b.x-dx} ${b.y}, ${b.x} ${b.y}`;
};
const path=wirePath;
/** Wires from pictures into blocks. They rest quiet and wake when a thing they join is selected or hovered; hover a
 *  wire and press − to disconnect. */
export const WorkbenchWires=memo(function WorkbenchWires({wires,draft,onRemove}:{wires:WorkbenchWire[];/** The wire being dragged from a + handle. */draft?:{from:{x:number;y:number};to:{x:number;y:number}};onRemove?:(id:string)=>void}){
  /* The − sits where the pointer meets the wire (a long wire's middle may be off screen), snapped onto the curve. */
  const [hover,setHover]=useState<{id:string;at:{x:number;y:number}}|null>(null);
  const shown=hover?wires.find(wire=>wire.id===hover.id):undefined;
  const meet=(id:string,event:ReactPointerEvent<SVGPathElement>)=>{
    const line=event.currentTarget,m=line.getScreenCTM();if(!m)return;
    const inv=m.inverse(),px=inv.a*event.clientX+inv.c*event.clientY+inv.e,py=inv.b*event.clientX+inv.d*event.clientY+inv.f;
    /* The nearest of 48 points along the curve: close enough at any zoom, cheap on every move. */
    const length=line.getTotalLength();let best={x:px,y:py},d=Infinity;
    for(let i=0;i<=48;i++){const p=line.getPointAtLength(length*i/48),e=(p.x-px)**2+(p.y-py)**2;if(e<d){d=e;best={x:p.x,y:p.y};}}
    setHover({id,at:best});
  };
  return <>
    <svg className="ds-wb-wires" aria-hidden>
      {wires.map(wire=><g key={wire.id}>
        <path className={cx("ds-wb-wire",wire.awake&&"ds-wb-wire--awake",wire.active&&"ds-wb-wire--active",hover?.id===wire.id&&"ds-wb-wire--hover")} d={path(wire.from,wire.to)}/>
        {onRemove&&<path className="ds-wb-wire__hit" d={path(wire.from,wire.to)} onPointerEnter={event=>meet(wire.id,event)} onPointerMove={event=>meet(wire.id,event)}
          onPointerLeave={event=>{const to=event.relatedTarget as Element|null;if(!to?.closest?.(".ds-wb-wire__remove"))setHover(h=>h?.id===wire.id?null:h);}}/>}
      </g>)}
      {draft&&<path className="ds-wb-wire ds-wb-wire--draft" d={path(draft.from,draft.to)}/>}
    </svg>
    {shown&&hover&&onRemove&&<button type="button" className="ds-wb-wire__remove ds-wb-fixed" aria-label="Disconnect" title="Disconnect"
      style={{left:hover.at.x,top:hover.at.y}}
      onPointerLeave={()=>setHover(null)} onPointerDown={event=>event.stopPropagation()}
      onClick={()=>{onRemove(shown.id);setHover(null);}}><Minus size={12}/></button>}
  </>;
});

export type WorkbenchMenuItem={id:string;label:string;line?:string;icon?:ReactNode;shortcut?:string};
/** Where a menu stands next to the button at `x`: right of it, or left when the stage ends there. */
export function besideButton(x:number,width:number,stage:number,pad=12,gap=24){
  return x+gap+width<=stage-pad?x+gap:Math.max(pad,x-gap-width);
}
/** A menu's `left` kept inside the stage. A centred menu (the tiles) is drawn half its width to the left of it. */
export function menuLeft(x:number,width:number,stage:number,centred?:boolean,pad=12){
  const half=centred?width/2:0;
  return Math.max(pad+half,Math.min(x,stage-width+half-pad));
}
/** The menu a + handle or Insert (+) opens: an optional "What are you creating?" field, upload rows, then the blocks
 *  as a list or as tiles. Escape or a click outside closes it. */
export function WorkbenchMenu({at,beside,label,query,rows,items,tiles,onPick,onClose}:{
  at:{x:number;y:number};/** Opened from a button at `at`: the menu stands next to it, never on it. */beside?:boolean;label:string;query?:{value:string;onChange:(v:string)=>void;placeholder:string;onSubmit:()=>void};
  rows?:WorkbenchMenuItem[];items:WorkbenchMenuItem[];tiles?:boolean;onPick:(id:string)=>void;onClose:()=>void;
}){
  const ref=useRef<HTMLDivElement>(null),field=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    (field.current??ref.current?.querySelector<HTMLButtonElement>("button"))?.focus({preventScroll:true});
    const away=(event:PointerEvent)=>{if(!ref.current?.contains(event.target as Node))onClose();};
    const key=(event:KeyboardEvent)=>{if(event.key==="Escape")onClose();};
    const timer=setTimeout(()=>window.addEventListener("pointerdown",away),0);window.addEventListener("keydown",key);
    return()=>{clearTimeout(timer);window.removeEventListener("pointerdown",away);window.removeEventListener("keydown",key);};
  },[onClose]);
  const [place,setPlace]=useState(at);
  useLayoutEffect(()=>{
    const menu=ref.current,stage=menu?.parentElement;if(!menu||!stage)return;
    const pad=12,y=Math.max(pad,Math.min(at.y,stage.clientHeight-menu.offsetHeight-pad));
    const x=beside?besideButton(at.x,menu.offsetWidth,stage.clientWidth,pad):menuLeft(at.x,menu.offsetWidth,stage.clientWidth,tiles,pad);
    setPlace(old=>old.x===x&&old.y===y?old:{x,y});
  },[at.x,at.y,beside,tiles]);
  return <div ref={ref} className={cx("ds-wb-menu",tiles&&"ds-wb-menu--tiles")} role="menu" aria-label={label} style={{left:place.x,top:place.y}} onPointerDown={event=>event.stopPropagation()}>
    {query&&<form className="ds-wb-menu__query" onSubmit={event=>{event.preventDefault();if(query.value.trim())query.onSubmit();}}>
      <input ref={field} data-once className="ds-wb-menu__field" aria-label={query.placeholder} placeholder={query.placeholder} value={query.value} onChange={event=>query.onChange(event.target.value)}/>
      <button type="submit" data-once className="ds-wb-block__send" aria-label="Create" aria-disabled={!query.value.trim()||undefined}><Send size={14}/></button>
    </form>}
    {rows?.length?<div className="ds-wb-menu__rows">{rows.map(row=><button key={row.id} type="button" role="menuitem" className="ds-wb-menu__row" onClick={()=>onPick(row.id)}>
      {row.icon}<span>{row.label}</span>{row.shortcut&&<kbd>{row.shortcut}</kbd>}</button>)}</div>:null}
    {query&&<div className="ds-wb-menu__heading">Blocks</div>}
    <div className="ds-wb-menu__items">{items.map(item=><button key={item.id} type="button" role="menuitem" className="ds-wb-menu__item" title={item.line} onClick={()=>onPick(item.id)}>
      <span className="ds-wb-menu__icon">{item.icon}</span><span className="ds-wb-menu__label">{item.label}</span>{item.shortcut&&<kbd>{item.shortcut}</kbd>}</button>)}</div>
  </div>;
}

/** Something held over the stage at a screen point, centred above it (the multi-select toolbar). */
export function WorkbenchFloat({x,y,below,children}:{x:number;y:number;/** Hang under the point instead (no room above). */below?:boolean;children:ReactNode}){
  const ref=useRef<HTMLDivElement>(null),lift=useRef(0);
  /* Never over the Materials trays: it moves up above the one it would cover, also when a tray opens or grows. */
  useLayoutEffect(()=>{
    const float=ref.current,stage=float?.closest(".ds-wb");if(!float||!stage)return;
    const place=()=>{
      const r=float.getBoundingClientRect(),at={left:r.left,right:r.right,top:r.top-lift.current,bottom:r.bottom-lift.current};
      lift.current=liftAbove(at,trayBoxes(stage),PANEL_GAP,stage.getBoundingClientRect().top);
      float.style.marginTop=lift.current?`${lift.current}px`:"";
    };
    place();
    if(typeof ResizeObserver==="undefined")return;
    const watch=new ResizeObserver(place);stage.querySelectorAll(".ds-mtray").forEach(tray=>watch.observe(tray));
    return()=>watch.disconnect();
  });
  return <div ref={ref} className={cx("ds-wb-float",below&&"ds-wb-float--below")} style={{left:x,top:y}}>{children}</div>;
}
/** A sticky note (N): plain words on the board. */
/** The five post-it papers a note can be (tokens --note-*). */
export const NOTE_COLORS=["yellow","peach","mint","sky","paper"] as const;
export type NoteColor=typeof NOTE_COLORS[number];
const NOTE_NAMES:Record<NoteColor,string>={yellow:"Yellow",peach:"Peach",mint:"Mint",sky:"Sky",paper:"Paper"};
/** A note: a post-it in one of five paper colours. */
export function WorkbenchNote({value,onChange,editing,color="yellow"}:{value:string;onChange:(value:string)=>void;editing?:boolean;color?:NoteColor}){
  return editing?<textarea className="ds-wb-note" data-color={color} aria-label="Note" autoFocus value={value} onChange={event=>onChange(event.target.value)} onPointerDown={event=>event.stopPropagation()}/>
    :<div className={value?"ds-wb-note":"ds-wb-note ds-wb-note--empty"} data-color={color}>{value||"Note"}</div>;
}
/** The paper colours of a selected note, as round dots (in the note's floating toolbar). */
export function WorkbenchNoteColors({value="yellow",onChange}:{value?:NoteColor;onChange:(color:NoteColor)=>void}){
  return <div className="ds-wb-notecolors" role="group" aria-label="Note colour">
    {NOTE_COLORS.map(color=><button key={color} type="button" className="ds-wb-notecolors__dot" data-color={color} aria-label={NOTE_NAMES[color]} aria-pressed={color===value} onClick={()=>onChange(color)}/>)}
  </div>;
}
/** A colour swatch: the colour and its hex code (Extract › Color). */
export function WorkbenchSwatch({color}:{color:string}){
  return <div className="ds-wb-swatch"><span className="ds-wb-swatch__chip" style={{background:color}}/><span className="ds-wb-swatch__hex">{color}</span></div>;
}
/** The rectangle being dragged on empty canvas to select (screen coordinates). */
export function WorkbenchMarquee({x,y,w,h}:{x:number;y:number;w:number;h:number}){
  return <div className="ds-wb-marquee" style={{left:Math.min(x,x+w),top:Math.min(y,y+h),width:Math.abs(w),height:Math.abs(h)}}/>;
}
/** Material drop (rule 81): one part of a picture lit in the accent, from its mask picture (white on black), with its
 *  name in a chip at the pointer. `pending` pulses a part waiting for its drop; without a mask the whole picture
 *  pulses (it is being read). Sits inside a picture's frame and never takes the pointer. */
type MaskPainter=(canvas:HTMLCanvasElement)=>void;
function PaintedMask({paint,preview}:{paint:MaskPainter;preview?:import("../image/drop-preview").DropPreview}){
  const ref=useRef<HTMLCanvasElement>(null);
  const color=preview?.color,texture=preview?.texture;
  useLayoutEffect(()=>{
    const canvas=ref.current!;
    paint(canvas);
    const ctx=canvas.getContext("2d")!;
    const {width:w,height:h}=canvas;
    ctx.globalCompositeOperation="source-in";
    ctx.fillStyle=color||getComputedStyle(canvas).getPropertyValue("--accent").trim();
    ctx.fillRect(0,0,w,h);
    if(!texture)return;
    const image=new Image();
    image.onload=()=>{
      const scale=Math.max(w/image.naturalWidth,h/image.naturalHeight);
      const tw=image.naturalWidth*scale,th=image.naturalHeight*scale;
      ctx.drawImage(image,(w-tw)/2,(h-th)/2,tw,th);
    };
    image.src=texture;
    return ()=>{image.onload=null;};
  },[paint,color,texture]);
  return <canvas ref={ref} aria-hidden className={cx("ds-wb-maskhi__fill","ds-wb-maskhi__paint",!!preview&&"ds-wb-maskhi__sample",!!texture&&"ds-wb-maskhi__sample--texture")}/>;
}
export function WorkbenchMaskOverlay({mask,preview,label,at,pending,fill=true,actions,dim,photo,stage,viewport}:{preview?:import("../image/drop-preview").DropPreview;mask?:string|MaskPainter;label?:string;/** Where the chip sits, 0..1 of the frame. */at?:{x:number;y:number};
  /** Working on the part: a dot glitter wrapped around the part (WrapDots) and a light rise over it, bottom to top. */pending?:boolean;
  /** The picture under the part: its shading bends the wrapped glitter over rims and creases. */photo?:string;/** False: only the chip (nothing to light here). */fill?:boolean;
  /** The rest of the picture darkens (a part waiting for Apply; a drop's placeholder, so it never reads as a copy of the picture). */dim?:boolean;
  /** Buttons clear of the drop point (a dropped material's Apply and Cancel); they take clicks, the rest does not. */actions?:ReactNode;
  /** While it works: what it is doing now, in words, at the bottom of the picture; Cancel shows on hover. */stage?:{text:string;onCancel?:()=>void};
  /** Optional viewport rect (in stage CSS pixels) when sitting inside an editor stage rather than filling a frame. */viewport?:{x:number;y:number;w:number;h:number}}){
  const proxy=mask&&!pending?preview:undefined;
  const className=`ds-wb-maskhi${mask?"":" ds-wb-maskhi--whole"}${pending?" ds-wb-maskhi--pending":""}${proxy?" ds-wb-maskhi--preview":""}`;
  const overlayStyle={
    ...(typeof mask==="string"?{["--ds-mask" as string]:`url("${mask}")`}:{}),
    ...(viewport?{left:viewport.x,top:viewport.y,width:viewport.w,height:viewport.h,right:"auto",bottom:"auto",zIndex:4}:{}),
  };
  /* With actions the label names the button group instead of a second chip beside it (they overlapped). */
  return <div className={className} aria-hidden={actions||stage?undefined:true} style={Object.keys(overlayStyle).length?overlayStyle:undefined}>
    {dim&&mask&&!proxy&&<div className="ds-wb-maskhi__dim" aria-hidden/>}
    {typeof mask==="function"&&fill&&<PaintedMask paint={mask} preview={proxy}/>}
    {typeof mask!=="function"&&proxy&&<div aria-hidden className={cx("ds-wb-maskhi__fill","ds-wb-maskhi__sample",proxy.texture&&"ds-wb-maskhi__sample--texture")} style={proxy.texture?
      {backgroundImage:`url("${proxy.texture}")`}:{backgroundColor:proxy.color}}/>}
    {typeof mask!=="function"&&fill&&!proxy&&<div className="ds-wb-maskhi__fill" aria-hidden>{pending&&<>{mask?<WrapDots mask={mask} photo={photo}/>:<span className="ds-wb-maskhi__glitter"/>}<span className="ds-wb-maskhi__rise"/></>}</div>}
    {label&&!actions&&<span className="ds-wb-maskhi__label" style={{left:`${(at?.x??0.5)*100}%`,top:`${(at?.y??0.5)*100}%`}}>{label}</span>}
    {actions&&<div className="ds-wb-maskhi__actions" data-placement={at?(at.y>.45?"top":"bottom"):undefined} role="group" aria-label={label} onPointerDown={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()}>{actions}</div>}
    {stage&&<div className="ds-wb-maskhi__stage" role="status" title={stage.text} onPointerDown={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()}>
      <ShimmerText>{stage.text}</ShimmerText>{stage.onCancel&&<IconButton label="Cancel" className="ds-wb-maskhi__stop" onClick={stage.onCancel}><X size={12}/></IconButton>}</div>}
  </div>;
}
/** A new feature, said once: a short title and line, Got it closes it for good (the caller keeps
 *  that). Accent card, one per screen, placed by the caller (a WorkbenchCorner). */
export function WorkbenchTip({title,text,onClose}:{title:string;text:string;onClose:()=>void}){
  return <div className="ds-wb-tip" role="note">
    <div className="ds-wb-tip__head"><span className="ds-wb-tip__badge">New</span><span className="ds-wb-tip__title">{title}</span>
      <button type="button" className="ds-wb-tip__close" aria-label="Close" onClick={onClose}><X size={14}/></button></div>
    <p className="ds-wb-tip__text">{text}</p>
    <button type="button" className="ds-wb-tip__ok" onClick={onClose}>Got it</button>
  </div>;
}
/** A short word choice shown as a tag in WorkbenchAspectGrid ("2K"); its hint ("fastest") is the tooltip. */
export type WorkbenchTag={value:string;label:string;hint?:string};
/** Aspect ratio as tiles of their shape: options are the model's own ("16:9 (Widescreen)"); one
 *  that is no ratio ("Same as Picture 1") is the Original tile. In a block's settings panel.
 *  Options given as tags ({value,label,hint}) are text tiles with the same selected look: a block's
 *  size in K (1K, 1.4K, 2K, 4K), one click, no menu. */
export function WorkbenchAspectGrid({label,value,options,onChange}:{label:string;value:string;options:ReadonlyArray<string|WorkbenchTag>;onChange:(value:string)=>void}){
  return <div className={options.some(option=>typeof option!=="string")?"ds-wb-aspect ds-wb-aspect--text":"ds-wb-aspect"} role="radiogroup" aria-label={label}>
    {options.map(option=>{
      if(typeof option!=="string"){const name=option.hint?`${option.label} · ${option.hint}`:option.label;
        return <button key={option.value} type="button" role="radio" aria-checked={option.value===value} aria-label={name} title={name}
          className="ds-wb-aspect__tile ds-wb-aspect__tile--text" onClick={()=>onChange(option.value)}>
          <span className="ds-wb-aspect__value">{option.label}</span>
        </button>;}
      const ratio=/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)/.exec(option),w=ratio?Number(ratio[1]):1,h=ratio?Number(ratio[2]):1,scale=16/Math.max(w,h);
      return <button key={option} type="button" role="radio" aria-checked={option===value} className="ds-wb-aspect__tile" title={option} onClick={()=>onChange(option)}>
        <span className={ratio?"ds-wb-aspect__shape":"ds-wb-aspect__shape ds-wb-aspect__shape--free"} style={{width:`calc(${Math.max(5,w*scale)}px * var(--ui-scale))`,height:`calc(${Math.max(5,h*scale)}px * var(--ui-scale))`}}/>
        <span className="ds-wb-aspect__label">{ratio?`${ratio[1]}:${ratio[2]}`:"Original"}</span>
      </button>;
    })}
  </div>;
}
/** Free text on the board (key T): large quiet type with no paper behind it; empty, it says Text. */
export function WorkbenchText({value,onChange,editing}:{value:string;onChange:(value:string)=>void;editing?:boolean}){
  return editing?<textarea className="ds-wb-text" aria-label="Text" autoFocus value={value} placeholder="Text" onChange={event=>onChange(event.target.value)} onPointerDown={event=>event.stopPropagation()}/>
    :<div className={value?"ds-wb-text":"ds-wb-text ds-wb-text--empty"}>{value||"Text"}</div>;
}
/** Strokes drawn on the board (Sketch, P): world-space paths in the ink of the board's text or chosen pencil tint; they pan and zoom with it. */
export function WorkbenchSketch({paths}:{paths:ReadonlyArray<{d:string;width:number;ink?:string}>}){
  return <svg className="ds-wb-sketch" aria-hidden="true" width={1} height={1}>{paths.map((p,i)=><path key={i} d={p.d} strokeWidth={p.width} data-ink={p.ink}/>)}</svg>;
}
/** While the Sketch tool is on: a surface over the board that draws instead of selecting. A left press starts a
 *  stroke, moves extend it, letting go ends it (screen events; the caller turns them into world points). Wheel,
 *  pinch and middle or right drag still reach the stage, so the board pans and zooms while sketching. */
export function WorkbenchSketchPad({label,onStart,onMove,onEnd}:{label:string;onStart:(event:ReactPointerEvent<HTMLDivElement>)=>void;onMove:(event:ReactPointerEvent<HTMLDivElement>)=>void;onEnd:()=>void}){
  return <div className="ds-wb-sketchpad" aria-label={label}
    onPointerDown={event=>{if(event.button!==0)return;event.stopPropagation();event.currentTarget.setPointerCapture(event.pointerId);onStart(event);}}
    onPointerMove={event=>{if(event.buttons&1)onMove(event);}} onPointerUp={onEnd} onPointerCancel={onEnd}/>;
}

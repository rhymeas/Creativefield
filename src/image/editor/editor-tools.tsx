import type {ReactNode} from "react";
import {Brush,Crop,Eraser,Hand,Lasso,Move,PaintBucket,Paintbrush,Pipette,Scaling,ScanSearch,SquareDashed,WandSparkles,ZoomIn} from "lucide-react";

/* FotoField's tools: the left rail in order, and the single-key shortcuts that pick them. Split out of ImageEditor.tsx
   (line limit, 2026-12-07); `segment` is whether Quick select has its model. */
export type Tool = "hand" | "move" | "brush" | "maskBrush" | "eraser" | "magicEraser" | "rect" | "lasso" | "wand" | "subject" | "crop" | "eyedropper" | "bucket" | "zoom" | "transform";
export const SELECT_TOOLS: Tool[] = ["rect", "lasso", "wand", "subject"];

export function railTools(segment:boolean):Array<{id:Tool;label:string;icon:ReactNode}|"separator">{
  return [
    { id: "crop", label: "Crop (C)", icon: <Crop size={18} /> },
    { id: "move", label: "Move (V)", icon: <Move size={18} /> },{id:"transform",label:"Transform (Ctrl+T)",icon:<Scaling size={18}/>},
    { id: "rect", label: "Rectangle select (M)", icon: <SquareDashed size={18} /> },
    { id: "lasso", label: "Lasso select (L)", icon: <Lasso size={18} /> },
    { id: "wand", label: "Magic wand (W)", icon: <WandSparkles size={18} /> },
    ...(segment ? [{ id: "subject" as Tool, label: "Quick select (S)", icon: <ScanSearch size={18} /> }] : []),
    "separator",
    { id: "brush", label: "Brush (B)", icon: <Brush size={18} /> },
    {id:"maskBrush",label:"Paint mask",icon:<Paintbrush size={18}/>},
    { id: "eraser", label: "Eraser (E)", icon: <Eraser size={18} /> },
    {id:"magicEraser",label:"Magic eraser",icon:<WandSparkles size={18}/>},
    { id: "bucket", label: "Fill bucket (G)", icon: <PaintBucket size={18} /> },
    { id: "eyedropper", label: "Eyedropper (I)", icon: <Pipette size={18} /> },
    "separator",
    { id: "hand", label: "Pan (H, or hold Space)", icon: <Hand size={18} /> },
    { id: "zoom", label: "Zoom (Z, Alt zooms out)", icon: <ZoomIn size={18} /> },
  ];
}

export const toolKeys=(segment:boolean):Record<string,Tool>=>({ ...(segment ? { s: "subject" as Tool } : {}), v: "move", h: "hand", b: "brush", e: "eraser", m: "rect", l: "lasso", w: "wand", c: "crop", i: "eyedropper", g: "bucket", z: "zoom" });

/** Native controls and overlays own their keyboard input, including range arrows and Space. */
/** Who gets this key: text fields, sliders and open dialogs or menus keep every key; a focused button, link,
 * radio or row keeps only the keys that operate it (Space, Enter, arrows, Tab), so tool letters and Ctrl shortcuts
 * still reach the editor after a click on a layer, a button or a menu (Photoshop). Without a key: everything. */
export function ownsKeyboard(target: EventTarget | null, key?: string): boolean {
  const element = target instanceof HTMLElement ? target : null;
  if (element?.isContentEditable || element?.closest('input,textarea,select,[role="slider"],[role="dialog"],[role="menu"],[data-comfy-menu]') || document.querySelector('[role="dialog"][aria-modal="true"],[data-comfy-menu]')) return true;
  if (!element?.closest('button,a[href],[role="radio"],[role="tab"],[role="option"],[tabindex]:not(canvas)')) return false;
  return key === undefined || key === " " || key === "Enter" || key === "Tab" || key.startsWith("Arrow");
}

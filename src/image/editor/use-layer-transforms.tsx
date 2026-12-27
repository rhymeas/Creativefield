/* Layer transform in FotoField: one session, three modes.
   Scale   – box with corner, side and rotate handles (Shift on a corner frees the shape, Alt works from the centre).
   Perspective – four corner pins.   Warp – a 4 x 4 grid that bends the picture.
   States: idle -> scale | perspective | warp -> idle. Apply commits the whole session as one undo step, Cancel or
   Escape restores the history from before it; switching mode keeps what was done so far. Perspective and Warp
   bake into the layer's pixels on Apply (warp-mesh.ts); a stretch is resampled once (bakeLayerSize). */
import {useRef,useState} from "react";
import {Button,Meta,MeshHandles,QuadHandles,SegmentedTabs,TransformHandles,type QuadCornerIndex} from "../../ds";
import {isConvexQuad,type MockupQuad} from "../mockup-warp";
import {commit,replace,selectedLayer,updateLayer,type Doc,type History,type Layer} from "./doc";
import {blankCanvas,getBitmap,setBitmap,sizeOf,type Bitmap} from "./bitmaps";
import {effectiveLayerMask} from "./layer-mask";
import {applyLayerTransform,bakeLayerSize,dragLayerTransform,transformCorner,trimLayerToContent,type TransformHandle,type TransformPoint} from "./free-transform";
import {layerMesh,layerQuad,meshLines,meshPoint,quadMapper,renderMapped,type Pt,type Quad} from "./warp-mesh";

export type TransformMode = "scale" | "perspective" | "warp";
const MODES: Array<{id: TransformMode; label: string}> = [{id: "scale", label: "Scale"}, {id: "perspective", label: "Perspective"}, {id: "warp", label: "Warp"}];
type Session<Tool> = {history: History; tool: Tool; mode: TransformMode; bend?: {layerId: string; source: Bitmap; mask?: HTMLCanvasElement; base: Doc; points: Pt[]; initial: Pt[]; live: number}};
let sessions = 0;

export function useLayerTransforms<Tool>(options: {
  hist: History | null;
  setHist: (update: (current: History | null) => History | null) => void;
  liveDoc: {current: Doc | null};
  point: (event: React.PointerEvent<HTMLElement>) => TransformPoint;
  tool: Tool; setTool: (tool: Tool) => void; moveTool: Tool;
  /** Reasons outside the transform that forbid starting one now (busy, mask editing, other sessions). */
  blocked: () => boolean;
  /** Layer pixels changed: thumbnails must be redrawn. */
  onPixels: () => void;
  /** A transform started: mask editing ends, the transform works on the layer (its mask follows). */
  onStart?: () => void;
  /** A transform that cannot start says why. */
  need: (title: string, text: string) => void;
}) {
  const {hist, setHist, liveDoc, point, setTool, onPixels, need} = options;
  /* Menus keep the handler from the render that opened them; begin reads the newest history and tool. */
  const latest = useRef(options);
  latest.current = options;
  const session = useRef<Session<Tool> | null>(null);
  const drag = useRef<{doc: Doc; layer: Layer; handle: TransformHandle; point: TransformPoint} | null>(null);
  const pinDrag = useRef<{index: number; start: TransformPoint; points: Pt[]} | null>(null);
  const frame = useRef(0);
  const [mode, setMode] = useState<TransformMode | null>(null);
  const [points, setPointsState] = useState<Pt[]>([]);

  /** The bent layer for `points`, or null when the shape cannot be drawn. */
  function bent(open: Session<Tool>, pts: Pt[], cells: number, live: boolean): Doc | null {
    const bend = open.bend;
    if (!bend) return null;
    const map = open.mode === "warp" ? (u: number, v: number) => meshPoint(pts, u, v) : quadMapper(pts as Quad);
    const out = map && renderMapped(bend.source, map, cells);
    if (!out) return null;
    /* Live frames alternate two keys, so a drag does not fill memory with one picture per frame. */
    const slot = live ? (bend.live = 1 - bend.live) : -1;
    const key = (part: string) => slot >= 0 ? `bmp:bend${sessions}${part}-${slot}` : `bmp:bend${part}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const src = key(""), patch: Partial<Layer> = {src, x: out.x + out.w / 2, y: out.y + out.h / 2, w: out.w, h: out.h, scale: 1, rotation: 0, flipX: false};
    setBitmap(src, out.canvas);
    /* The mask bends with the pixels: same map, same grid, so it lands on exactly the same spot. */
    const maskOut = bend.mask && renderMapped(bend.mask, map, cells);
    if (maskOut) {
      const full = blankCanvas(bend.base.width, bend.base.height);
      full.getContext("2d")!.drawImage(maskOut.canvas, maskOut.x, maskOut.y);
      patch.mask = key("mask");
      setBitmap(patch.mask, full);
    }
    return updateLayer(bend.base, bend.layerId, patch);
  }

  /** The document the session would commit now. */
  function accepted(open: Session<Tool>, present: Doc): Doc {
    const bend = open.bend;
    if (bend) return bend.points === bend.initial ? bend.base : bent(open, bend.points, 32, false) ?? bend.base;
    const target = selectedLayer(present);
    return (target && !target.smartObject && bakeLayerSize(present, target.id)) || present;
  }

  function beginFrom(history: History, want: TransformMode, tool: Tool): boolean {
    const layer = selectedLayer(history.present);
    if (!layer || layer.kind === "adjust" || layer.locks?.position || session.current) return false;
    if (want !== "scale" && (layer.smartObject || layer.mockup)) {
      need("The layer was not bent", layer.smartObject ? "Rasterize the smart object first, then bend its pixels." : "Clear the mockup warp first, then bend the layer.");
      return false;
    }
    /* The box and the grid sit on the visible pixels, not the layer's whole canvas. */
    const trimmed = trimLayerToContent(history.present, layer.id), base = trimmed ?? history.present, target = selectedLayer(base)!;
    const open: Session<Tool> = {history, tool, mode: want};
    if (want !== "scale") {
      const source = getBitmap(target.src);
      if (!source) return false;
      const initial = want === "warp" ? layerMesh(target) : layerQuad(target);
      const mask = target.mask ? maskInLayer(base, target, source) : undefined;
      if (mask === null) { need("The layer was not bent", "The layer mask is still loading. Try again in a moment."); return false; }
      open.bend = {layerId: target.id, source, mask, base, points: initial, initial, live: 0};
      setPointsState(initial);
      sessions++;
    }
    session.current = open;
    setHist(current => current ? (trimmed ? {...current, present: trimmed} : current) : current);
    if (trimmed) onPixels();
    setMode(want);
    latest.current.onStart?.();
    setTool(options.moveTool);
    return true;
  }

  function begin(want: TransformMode = "scale"): boolean {
    const {hist: now, blocked, tool} = latest.current;
    if (!now || blocked() || session.current) return false;
    return beginFrom(now, want, tool);
  }

  function close() { cancelAnimationFrame(frame.current); frame.current = 0; drag.current = null; pinDrag.current = null; session.current = null; setMode(null); }

  function finish(accept: boolean) {
    const open = session.current, present = liveDoc.current;
    if (!open) return;
    close();
    const done = accept && present ? accepted(open, present) : null;
    setHist(() => done ? commit(open.history, done) : open.history);
    setTool(open.tool);
    onPixels();
  }

  /** Switching keeps what this mode did and continues in the next one; Cancel later restores the start. */
  function switchMode(want: TransformMode) {
    const open = session.current, present = liveDoc.current;
    if (!open || open.mode === want || !present) return;
    close();
    const done = accepted(open, present), middle: History = {...open.history, present: done};
    setHist(() => middle);
    if (beginFrom(middle, want, open.tool)) session.current!.history = open.history;
    else { setHist(() => commit(open.history, done)); setTool(open.tool); }
    onPixels();
  }

  /* --- Scale: the box handles --- */
  function startDrag(handle: TransformHandle, event: React.PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || session.current?.mode !== "scale") return;
    const current = liveDoc.current, target = current && selectedLayer(current);
    if (!current || !target) return;
    drag.current = {doc: current, layer: target, handle, point: point(event)};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function moveDrag(event: React.PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || !session.current) return;
    const next = applyLayerTransform(d.doc, d.layer.id, dragLayerTransform(d.layer, d.handle, d.point, point(event), {center: event.altKey, snap: event.shiftKey, free: event.shiftKey}));
    setHist(current => current ? replace(current, next) : current);
  }
  function cancelDrag() { const d = drag.current; drag.current = null; if (d && session.current) setHist(current => current ? replace(current, d.doc) : current); }
  function nudge(handle: TransformHandle, dx: number, dy: number) {
    const current = liveDoc.current, target = current && selectedLayer(current);
    if (!current || !target || !session.current) return;
    const p = handle === "move" ? {x: target.x, y: target.y} : transformCorner(target, handle);
    const next = handle === "rotate" ? {...target, rotation: target.rotation + dx + dy} : dragLayerTransform(target, handle, p, {x: p.x + dx, y: p.y + dy});
    setHist(h => h ? replace(h, applyLayerTransform(current, target.id, next)) : h);
  }

  /* --- Perspective and Warp: the pins --- */
  function setPoints(want: Pt[]) {
    const bend = session.current?.bend;
    if (!bend) return;
    if (session.current!.mode === "perspective" && !isConvexQuad(want as MockupQuad)) return;
    bend.points = want;
    setPointsState(want);
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const open = session.current, doc = open?.bend && bent(open, open.bend.points, 16, true);
      if (doc) setHist(current => current ? replace(current, doc) : current);
    });
  }
  const moved = (pts: Pt[], index: number | null, dx: number, dy: number) => pts.map((p, k) => index === null || k === index ? {x: p.x + dx, y: p.y + dy} : p);
  function startPin(index: number, event: React.PointerEvent<HTMLButtonElement>) {
    const bend = session.current?.bend;
    if (event.button !== 0 || !bend) return;
    pinDrag.current = {index, start: point(event), points: bend.points};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function movePin(event: React.PointerEvent<HTMLButtonElement>) {
    const d = pinDrag.current;
    if (!d) return;
    const p = point(event);
    setPoints(moved(d.points, d.index, p.x - d.start.x, p.y - d.start.y));
  }
  const nudgePin = (index: number | null, dx: number, dy: number) => { const bend = session.current?.bend; if (bend) setPoints(moved(bend.points, index, dx, dy)); };

  /** The rail's Transform tool is a toggle: on starts Scale on the selected layer, a second click applies it.
   *  Picking any other tool applies an open transform first. True when the pick was the Transform tool. */
  function pickTool(transform: boolean): boolean {
    if (!transform) { if (session.current) finish(true); return false; }
    if (session.current) finish(true);
    else if (!begin("scale")) need("The layer was not transformed", latest.current.hist && selectedLayer(latest.current.hist.present) ? "This layer cannot be transformed right now." : "Select a layer first.");
    return true;
  }

  /** Keys while a transform is open: Escape or Ctrl+Z cancels, Enter applies, arrows move the layer. */
  function key(event: KeyboardEvent) {
    const k = event.key.toLowerCase();
    if (k === "escape" || ((event.ctrlKey || event.metaKey) && k === "z")) finish(false);
    else if (k === "enter") finish(true);
    else if (event.key.startsWith("Arrow")) {
      const d = event.shiftKey ? 10 : 1, dx = event.key === "ArrowLeft" ? -d : event.key === "ArrowRight" ? d : 0, dy = event.key === "ArrowUp" ? -d : event.key === "ArrowDown" ? d : 0;
      if (session.current?.bend) nudgePin(null, dx, dy); else nudge("move", dx, dy);
    }
  }

  const layer = hist && selectedLayer(hist.present);
  const hint = mode === "scale" && layer
    ? `${Math.round(layer.w * layer.scale)} × ${Math.round(layer.h * layer.scale)} px · ${Math.round(layer.rotation)}° · Shift frees the shape · Alt from the centre`
    : mode === "perspective" ? "Drag a corner to set the perspective" : "Drag any point to bend the layer";
  const bar = mode && <>
    <SegmentedTabs quiet label="Transform mode" items={MODES} value={mode} onChange={switchMode} />
    <Meta>{hint}</Meta>
    {mode !== "scale" && <Button variant="secondary" onClick={() => { const bend = session.current?.bend; if (bend) setPoints(bend.initial); }}>Reset</Button>}
    <Button variant="secondary" onClick={() => finish(false)}>Cancel</Button>
    <Button variant="primary" onClick={() => finish(true)}>Apply</Button>
  </>;

  function handles(viewport: {x: number; y: number; w: number; h: number}, width: number, height: number) {
    if (!mode || !layer || viewport.w <= 0) return null;
    const common = {viewport, width, height, onApply: () => finish(true), onDiscard: () => finish(false)};
    if (mode === "scale") return <TransformHandles {...common} box={{x: layer.x, y: layer.y, w: layer.w * layer.scale, h: layer.h * layer.scale, rotation: layer.rotation}}
      onStart={startDrag} onMove={moveDrag} onEnd={() => { drag.current = null; }} onCancel={cancelDrag} onNudge={nudge} />;
    const pins = {onMove: movePin, onEnd: () => { pinDrag.current = null; }, onCancel: () => { pinDrag.current = null; }};
    if (mode === "perspective") return <QuadHandles {...common} {...pins} quad={points as MockupQuad} onStart={(index: QuadCornerIndex, event) => startPin(index, event)} onNudge={(index: QuadCornerIndex, dx, dy) => nudgePin(index, dx, dy)} />;
    return <MeshHandles {...common} {...pins} points={points} lines={meshLines(points)} onStart={startPin} onNudge={nudgePin} />;
  }

  return {session, mode, active: mode !== null, begin, finish, pickTool, key, bar, handles};
}

/** The layer's mask (document pixels) cut out under the layer and turned into the layer's own picture space,
 *  so the bend can carry it along with the pixels. Null when the mask is not loaded. */
function maskInLayer(doc: Doc, layer: Layer, source: Bitmap): HTMLCanvasElement | null {
  const mask = effectiveLayerMask(doc, layer);
  if (!mask) return null;
  const {w, h} = sizeOf(source), s = layer.scale || 1;
  const toDoc = new DOMMatrix().translate(layer.x, layer.y).rotate(layer.rotation).scale(layer.flipX ? -1 : 1, 1).scale(layer.w * s / w, layer.h * s / h).translate(-w / 2, -h / 2);
  const out = blankCanvas(w, h), ctx = out.getContext("2d")!;
  ctx.setTransform(toDoc.inverse());
  ctx.drawImage(mask, 0, 0);
  return out;
}

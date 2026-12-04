/* Mockup warp in FotoField (QuadHandles): four corner pins lay a layer onto a surface in perspective, with
   displacement and surface light. One transaction: Apply commits it as one undo step, Cancel or Escape restores the
   history from before. States: idle -> editing (pins and sliders) -> idle. The caller checks whether editing may
   start and switches tools; this hook owns the session, the corner drag and the bounds of each value. */
import {useRef,useState} from "react";
import type {QuadCornerIndex} from "../../ds";
import {defaultMockupQuad,isConvexQuad,type MockupQuad} from "../mockup-warp";
import {commit,replace,selectedLayer,updateLayer,type Doc,type History,type Layer} from "./doc";

type Point = {x: number; y: number};
export type MockupPatch = {quad?: MockupQuad; displacement?: number; shade?: number};

export function useMockupSession<Tool>(options: {
  setHist: (update: (current: History | null) => History | null) => void;
  liveDoc: {current: Doc | null};
  /** Document coordinates of a pointer event. */
  toDoc: (event: React.PointerEvent<HTMLElement>) => Point;
}) {
  const {setHist, liveDoc, toDoc} = options;
  const session = useRef<{history: History; tool: Tool} | null>(null);
  const drag = useRef<{layerId: string; index: QuadCornerIndex; quad: MockupQuad; start: Point} | null>(null);
  const [editing, setEditing] = useState(false);

  /** Starts editing `layer`; a layer without a mockup gets default corners. False when a session is already open. */
  function begin(history: History, layer: Layer, tool: Tool): boolean {
    if (session.current) return false;
    session.current = {history, tool};
    if (!layer.mockup) {
      const start = updateLayer(history.present, layer.id, {mockup: {quad: defaultMockupQuad(layer), displacement: 10, shade: 0.65}});
      setHist(current => current ? replace(current, start) : current);
    }
    setEditing(true);
    return true;
  }

  /** Ends the session and returns the tool that was active before it, or null when none was open. */
  function finish(accept: boolean): Tool | null {
    const open = session.current;
    if (!open) return null;
    drag.current = null;
    session.current = null;
    setEditing(false);
    setHist(current => accept && current ? commit(open.history, current.present) : open.history);
    return open.tool;
  }

  function patch(layerId: string, change: MockupPatch) {
    setHist(current => {
      if (!current) return current;
      const target = current.present.layers.find(l => l.id === layerId);
      if (!target?.mockup) return current;
      const quad = change.quad ?? target.mockup.quad;
      if (change.quad && !isConvexQuad(quad)) return current;
      const mockup = {
        quad,
        displacement: change.displacement !== undefined ? Math.max(0, Math.min(40, change.displacement)) : target.mockup.displacement,
        shade: change.shade !== undefined ? Math.max(0, Math.min(1, change.shade)) : target.mockup.shade,
      };
      return replace(current, updateLayer(current.present, layerId, {mockup}));
    });
  }

  function moveCorner(layerId: string, quad: MockupQuad, index: QuadCornerIndex, dx: number, dy: number) {
    const next = [...quad] as MockupQuad;
    next[index] = {x: quad[index].x + dx, y: quad[index].y + dy};
    patch(layerId, {quad: next});
  }

  function startDrag(index: QuadCornerIndex, event: React.PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !session.current) return;
    const current = liveDoc.current, target = current && selectedLayer(current);
    if (!current || !target?.mockup) return;
    drag.current = {layerId: target.id, index, quad: target.mockup.quad, start: toDoc(event)};
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: React.PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || !session.current) return;
    const p = toDoc(event);
    moveCorner(d.layerId, d.quad, d.index, p.x - d.start.x, p.y - d.start.y);
  }

  function nudge(index: QuadCornerIndex, dx: number, dy: number) {
    const current = liveDoc.current, target = current && selectedLayer(current);
    if (!target?.mockup || !session.current) return;
    moveCorner(target.id, target.mockup.quad, index, dx, dy);
  }

  return {editing, active: () => !!session.current, begin, finish, patch, startDrag, moveDrag, endDrag: () => { drag.current = null; }, nudge};
}

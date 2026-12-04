/* FotoField's side dock (AI, Layers, Properties): its order and which panels are folded, kept per browser. */
import {useState} from "react";

export type DockId = "ai" | "layers" | "properties";
const DOCK_IDS: DockId[] = ["ai", "layers", "properties"];
export type DockState = { order: DockId[]; collapsed: Partial<Record<DockId, boolean>> };
const DOCK_KEY = "cf-editor-dock-v2";

function readDock(): DockState {
  try {
    const v = JSON.parse(localStorage.getItem(DOCK_KEY) ?? "null");
    if (v && Array.isArray(v.order) && v.order.length === DOCK_IDS.length && DOCK_IDS.every((id) => v.order.includes(id))) return { order: v.order, collapsed: v.collapsed ?? {} };
  } catch { /* storage unavailable: defaults */ }
  return { order: [...DOCK_IDS], collapsed: {} };
}

/** The dock layout and a setter that also saves it (a browser without storage keeps it for the session). */
export function useEditorDock(): [DockState, (change: (dock: DockState) => DockState) => void] {
  const [dock, setDockState] = useState<DockState>(readDock);
  const setDock = (change: (dock: DockState) => DockState) => setDockState((current) => {
    const next = change(current);
    try { localStorage.setItem(DOCK_KEY, JSON.stringify(next)); } catch { /* not saved */ }
    return next;
  });
  return [dock, setDock];
}

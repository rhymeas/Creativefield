/* FotoField's fixed choices: brush presets, quick colours, the Shortcuts dialog and the blank canvas sizes. Data
   only; ImageEditor reads them. */
import type {ShortcutGroup} from "../../ds";

export type BrushStyle = "round-hard" | "round-soft" | "round-super-soft" | "square-hard" | "square-soft" | "grain";
/* Stamp approach inspired by common open-source raster brush engines (Easy-Brush, MIT; libmypaint, ISC).
   The compact presets below are implemented locally, so no extra runtime dependency or preset asset ships here. */
export const BRUSH_STYLES: Array<{ value: BrushStyle; label: string }> = [
  { value: "round-hard", label: "Hard round" },
  { value: "round-soft", label: "Soft round" },
  { value: "round-super-soft", label: "Super soft round" },
  { value: "square-hard", label: "Hard square" },
  { value: "square-soft", label: "Soft square" },
  { value: "grain", label: "Grain" },
];
export const COLORS = ["#ffffff", "#202020", "#2fa8ff", "#f5c451", "#7ddc9b", "#f08a5d"];
/* Shortcut reference for the Shortcuts dialog, grouped by what they do. */
export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  { title: "Tools", items: [
    { keys: ["V"], label: "Move" }, { keys: ["H"], label: "Pan (or hold Space)" }, { keys: ["B"], label: "Brush" }, { keys: ["E"], label: "Eraser" },
    { keys: ["M"], label: "Rectangle" }, { keys: ["L"], label: "Lasso" }, { keys: ["W"], label: "Wand" }, { keys: ["C"], label: "Crop" },
    { keys: ["Q"], label: "Quick mask" }, { keys: ["S"], label: "Select subject (when available)" }, { keys: ["I"], label: "Eyedropper" }, { keys: ["Z"], label: "Zoom" },
  ] },
  { title: "Brush & color", items: [
    { keys: ["[", "]"], label: "Brush size" }, { keys: ["1–9", "0"], label: "Layer opacity" }, { keys: ["X"], label: "Swap colors" }, { keys: ["D"], label: "Default colors" },
    { keys: ["Ctrl+T"], label: "Free transform" }, { keys: ["R"], label: "Rotate 90°" }, { keys: ["Shift+R"], label: "Rotate −90°" }, { keys: ["Alt+click"], label: "Pick color" }, { keys: ["Shift+click"], label: "Straight line" },
  ] },
  { title: "Selection", items: [
    { keys: ["Shift"], label: "Add" }, { keys: ["Alt"], label: "Subtract" }, { keys: ["Shift+Alt"], label: "Intersect" },
    { keys: ["Shift"], label: "Square" }, { keys: ["Alt"], label: "From center" }, { keys: ["Ctrl+A"], label: "All" },
    { keys: ["Ctrl+D"], label: "Deselect" }, { keys: ["Ctrl+Shift+D"], label: "Reselect" }, { keys: ["Ctrl+Shift+I"], label: "Invert" },
  ] },
  { title: "Layers", items: [
    { keys: ["Ctrl+J"], label: "Layer via copy" }, { keys: ["Ctrl+Shift+J"], label: "Layer via cut" }, { keys: ["Ctrl+G"], label: "Group layers" }, { keys: ["Ctrl+Shift+G"], label: "Ungroup" }, { keys: ["Ctrl+E"], label: "Merge down" },
    { keys: ["Ctrl+Shift+E"], label: "Merge visible" }, { keys: ["Ctrl+["], label: "Move down" }, { keys: ["Ctrl+]"], label: "Move up" }, { keys: ["Alt+[ / ]"], label: "Select layer below / above" },
    { keys: ["Ctrl+click"], label: "Pick layer" },
  ] },
  { title: "Edit", items: [
    { keys: ["Delete"], label: "Erase selection" }, { keys: ["Alt+Backspace"], label: "Fill" }, { keys: ["Ctrl+Backspace"], label: "Fill background" },
    { keys: ["Arrows"], label: "Nudge (Shift ×10)" }, { keys: ["Ctrl+C"], label: "Copy layer" }, { keys: ["Ctrl+Shift+C"], label: "Copy merged" }, { keys: ["Ctrl+V"], label: "Paste in place" },
    { keys: ["Ctrl+Z"], label: "Undo" }, { keys: ["Ctrl+Shift+Z"], label: "Redo" },
  ] },
  { title: "View & file", items: [
    { keys: ["Ctrl+0"], label: "Fit" }, { keys: ["Ctrl+1"], label: "100%" }, { keys: ["Ctrl++", "Ctrl+−"], label: "Zoom" }, { keys: ["Wheel"], label: "Zoom with wheel" },
    { keys: ["Ctrl+S"], label: "Save" }, { keys: ["Ctrl+Shift+S"], label: "Download PNG" },
  ] },
  { title: "Mouse & gestures", items: [
    { keys: ["Shift+drag"], label: "Move on one axis" }, { keys: ["Esc"], label: "Cancel the current gesture" },
    { keys: ["Alt+↑", "Alt+↓"], label: "Reorder panels" }, { keys: ["Drag"], label: "Panel grip" },
  ] },
];

export const BLANKS: Array<{ id: string; label: string; w: number; h: number }> = [
  { id: "square", label: "Square 1:1", w: 1024, h: 1024 },
  { id: "wide", label: "Wide 16:9", w: 1280, h: 720 },
  { id: "tall", label: "Tall 9:16", w: 720, h: 1280 },
];

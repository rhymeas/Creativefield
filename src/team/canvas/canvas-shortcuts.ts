import type {ShortcutGroup} from "../../ds";

/* The "?" dialog: the board's keys in three groups, each key a chip (DS ShortcutSheet). */
export const CANVAS_SHORTCUTS:ShortcutGroup[]=[
  {title:"Move around",items:[{label:"Pan, or drag with the middle or right button",keys:["Space+Drag","Arrows"]},{label:"Zoom, or pinch",keys:["Wheel","+","−"]},
    {label:"Fit all",keys:["Shift+1"]},{label:"Zoom to the selection",keys:["F","Shift+2"]},{label:"Actual size (100 %)",keys:["Shift+0"]}]},
  {title:"Make",items:[{label:"Modify the selected pictures",keys:["Q"]},{label:"Smart Dropper: sample, then click a picture",keys:["Y"]},{label:"Upload",keys:["I"]},
    {label:"Note",keys:["N"]},{label:"Section around the selection",keys:["Shift+S"]},{label:"Generate in a block",keys:["Ctrl+Enter"]}]},
  {title:"Edit",items:[{label:"Copy, paste at the pointer",keys:["Ctrl+C","Ctrl+V"]},{label:"Duplicate",keys:["Ctrl+D"]},{label:"Delete",keys:["Delete"]},
    {label:"Undo",keys:["Ctrl+Z"]},{label:"Redo, or Ctrl + Shift + Z",keys:["Ctrl+Y"]}]},
];

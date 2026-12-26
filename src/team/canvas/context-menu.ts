/* The board's right-click menu on empty ground: the board's own tools and shortcuts at the pointer, nothing new
   (Insert, Paste, Text, Note, Upload, Select all, Zoom to fit). A right-click on a card opens the selection's
   … menu instead (CanvasBoard moreItems). Items a person cannot use here are left out (rule 26). */

export type BoardMenuItem={id:string;label:string;shortcut?:string;onSelect:()=>void};

export type BoardMenuActions={
  /** The person may change this board (viewers only get the view items). */canEdit:boolean;
  /** Something copied on a board of this project waits to be pasted. */canPaste:boolean;
  /** The board holds anything to select or fit. */hasItems:boolean;
  insert:()=>void;paste:()=>void;text:()=>void;note:()=>void;upload:()=>void;selectAll:()=>void;fit:()=>void;
};

export function boardMenuItems(a:BoardMenuActions):BoardMenuItem[]{
  const edit:BoardMenuItem[]=a.canEdit?[
    {id:"insert",label:"Add a block",onSelect:a.insert},
    ...(a.canPaste?[{id:"paste",label:"Paste",shortcut:"Ctrl+V",onSelect:a.paste}]:[]),
    {id:"text",label:"Text",shortcut:"T",onSelect:a.text},
    {id:"note",label:"Note",shortcut:"N",onSelect:a.note},
    {id:"upload",label:"Upload pictures or clips",shortcut:"I",onSelect:a.upload},
  ]:[];
  const view:BoardMenuItem[]=a.hasItems?[
    {id:"all",label:"Select all",shortcut:"Ctrl+A",onSelect:a.selectAll},
    {id:"fit",label:"Zoom to fit",shortcut:"Shift+1",onSelect:a.fit},
  ]:[];
  return [...edit,...view];
}

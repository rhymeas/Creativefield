/** What a drop on the Workbench stage does, in order (Workbench.tsx `onDrop`).
 *  The drop handlers run first and the "drag left" signal (`onDragAt(null)`) last: the Canvas material drop reads the
 *  part lit under the pointer when the material is let go, and `onDragAt(null)` clears that hover. Run the other way
 *  round, a tray tile or Library picture let go on a lit part did nothing (2026-12-07). */
export type StageDropHandlers={
  onDropFiles?:(files:File[],world:{x:number;y:number})=>void;
  onDropAsset?:(assetId:string,world:{x:number;y:number},from:{material?:string;/** "video" for a clip (a quick-access box tile). */media?:string})=>void;
  onDragAt?:(world:{x:number;y:number}|null)=>void;
};
export function handleStageDrop(data:Pick<DataTransfer,"files"|"getData">,at:{x:number;y:number},handlers:StageDropHandlers){
  try{
    const files=[...data.files];
    if(files.length){handlers.onDropFiles?.(files,at);return;}
    let parsed:unknown=null;
    try{parsed=JSON.parse(data.getData("application/json")||"null");}catch{/* not ours */}
    const asset=parsed as {type?:unknown;value?:unknown;material?:unknown;media?:unknown}|null;
    if(asset?.type==="asset"&&typeof asset.value==="string")handlers.onDropAsset?.(asset.value,at,{material:typeof asset.material==="string"?asset.material:undefined,media:typeof asset.media==="string"?asset.media:undefined});
  }finally{handlers.onDragAt?.(null);}
}

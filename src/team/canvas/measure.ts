export const isTyping=(target:EventTarget|null)=>target instanceof HTMLElement&&(target.isContentEditable||["INPUT","TEXTAREA","SELECT"].includes(target.tagName));
/** Width / height of a picture or clip, for its box on the board. */
export function measure(src:string,kind:"image"|"video"|"model"):Promise<number>{
  return new Promise(resolve=>{
    if(kind==="video"){const v=document.createElement("video");v.preload="metadata";v.onloadedmetadata=()=>resolve(v.videoWidth/v.videoHeight||16/9);v.onerror=()=>resolve(16/9);v.src=src;return;}
    const i=new Image();i.onload=()=>resolve(i.naturalWidth/i.naturalHeight||1);i.onerror=()=>resolve(1);i.src=src;
  });
}

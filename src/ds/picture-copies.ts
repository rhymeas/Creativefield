/** Which copy of a board picture to show first. The board drops pictures outside the view and mounts them again when
 *  they come back (panning, zooming); a picture mounted again started from its smallest copy, invisible until that
 *  arrived, behind a queue of every other picture's copy. A fresh result then sat under "Generating" until the next
 *  render was done (user 2026-12-14). Each picture now remembers the largest copy it has shown, and starts from it. */
export function copyWidth(url:string){const m=/[?&]w=(\d+)/.exec(url);return m?Number(m[1]):Infinity;}
const copyBase=(url:string)=>url.replace(/([?&])w=\d+&?/,"$1").replace(/[?&]$/,"");
const largestShown=new Map<string,string>();

/** Remember a copy that has loaded, when it is larger than the one remembered for the same picture. */
export function noteShownCopy(url:string){
  const base=copyBase(url),known=largestShown.get(base);
  if(!known||copyWidth(url)>copyWidth(known))largestShown.set(base,url);
}
/** The copy to start from: the largest one already shown for this picture, otherwise the one asked for. */
export function firstCopy(url:string){return largestShown.get(copyBase(url))??url;}
/** Whether any copy of this picture has already finished decoding and been shown. */
export function hasShownCopy(url:string):boolean{return largestShown.has(copyBase(url));}

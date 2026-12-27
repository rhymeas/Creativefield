/* Where a floating part over a stage goes so it stays in view (rule 81): a block's settings panel stays inside the
   window, the picture toolbar stays above the Materials trays. Screen pixels, no React. */

export type ClearBox={left:number;top:number;right:number;bottom:number};

/** How far to move a floating box up (0 or less, px) so it sits `gap` above every obstacle it would cover, never
 *  higher than `ceiling`. */
export function liftAbove(float:ClearBox,obstacles:readonly ClearBox[],gap:number,ceiling:number):number{
  let lift=0;
  for(const o of [...obstacles].sort((a,b)=>b.top-a.top)){
    if(float.right<=o.left||float.left>=o.right||float.top+lift>=o.bottom||float.bottom+lift<=o.top-gap)continue;
    lift=o.top-gap-float.bottom;
  }
  return Math.min(0,Math.max(lift,ceiling-float.top));
}

/** The least height a limited panel keeps; in less room than this it covers part of its card. */
const MIN_PANEL=160;
/** A panel of natural height `height` by its card, inside `box`: under the card when it fits, else over it, else on
 *  the side with more room with its height limited. `top` is measured from the card's top. */
export function fitPanel(card:{top:number;bottom:number},height:number,box:{top:number;bottom:number},gap:number):{top:number;maxHeight?:number}{
  const under=box.bottom-card.bottom-2*gap,over=card.top-box.top-2*gap;
  const below=height<=under||(height>over&&under>=over);
  const size=height<=under||height<=over?height:Math.min(height,Math.max(0,box.bottom-box.top-2*gap),Math.max(under,over,MIN_PANEL));
  const wanted=below?card.bottom+gap:card.top-gap-size;
  /* A card partly outside the window must not take its panel out with it. */
  const top=Math.max(box.top+gap,Math.min(wanted,box.bottom-gap-size));
  return {top:top-card.top,maxHeight:size<height?size:undefined};
}

const boxes=(stage:Element,selector:string):ClearBox[]=>Array.from(stage.querySelectorAll(selector),part=>part.getBoundingClientRect());
/** The Materials trays on a stage, on screen. */
export const trayBoxes=(stage:Element)=>boxes(stage,".ds-mtray");

/** Puts a block's settings panel by its card, inside the window: shifted sideways, under the stage's top bars, above
 *  its trays. The card sits in the zoomed world, so screen pixels are divided by its scale. */
export function placePanel(card:HTMLElement,panel:HTMLElement,stage:Element,gap:number){
  const c=card.getBoundingClientRect(),s=stage.getBoundingClientRect(),scale=c.height/card.offsetHeight||1;
  const width=panel.offsetWidth*scale,left=Math.max(Math.max(s.left,0)+gap,Math.min(c.left,Math.min(s.right,window.innerWidth)-gap-width));
  const beside=(box:ClearBox)=>box.left<left+width&&box.right>left;
  const fit=fitPanel(c,panel.scrollHeight*scale,{
    top:Math.max(s.top,0,...boxes(stage,'[class*="ds-wb-corner--top"]').filter(beside).map(bar=>bar.bottom)),
    bottom:Math.min(s.bottom,window.innerHeight,...trayBoxes(stage).filter(beside).map(tray=>tray.top)),
  },gap);
  const across=(left-c.left)/scale;
  panel.style.left=`${across}px`;panel.style.right=`${-across}px`;
  panel.style.top=`${fit.top/scale}px`;panel.style.maxHeight=fit.maxHeight===undefined?"":`${fit.maxHeight/scale}px`;
  panel.toggleAttribute("data-scrolls",fit.maxHeight!==undefined);
}

/** A new block opens where the person can see it: the shift of the view (screen px) that brings the card inside the
 *  stage, below the tool bar and above the trays it would lie behind. */
export type Box={left:number;top:number;right:number;bottom:number};

export function revealShift(card:Box,area:Box,covers:readonly Box[]=[],margin=12):{x:number;y:number}{
  const low={left:area.left+margin,right:area.right-margin,top:area.top+margin};
  const x=card.right-card.left>low.right-low.left?low.left-card.left:Math.max(low.left-card.left,Math.min(0,low.right-card.right));
  const under=covers.filter(cover=>card.right+x>cover.left&&card.left+x<cover.right);
  const bottom=Math.min(area.bottom,...under.map(cover=>cover.top))-margin;
  /* Down until its top shows, up until its bottom does; a card taller than the room keeps its head in view. */
  const y=Math.max(low.top-card.top,Math.min(0,bottom-card.bottom));
  return {x,y};
}

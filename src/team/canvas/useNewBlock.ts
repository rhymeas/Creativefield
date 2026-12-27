/** A block just made (,): its words field takes the keys at once, and it is brought into view. */
import {useCallback,useEffect,useLayoutEffect,useRef,type RefObject} from "react";
import {toScreen,type WorkbenchView} from "../../ds";
import {itemById,type Board} from "./board";
import {revealShift} from "./reveal";
import {trayRects} from "./shelf";

/** Longest the board's keys wait for a new block's field (ms), should the card never appear. */
const HOLD_MS=800;
/** Height is measured after the card is drawn (ms). */
const REVEAL_MS=350;

/** Puts the caret into the new card's words; false while the card is not drawn yet. */
export function focusNewBlock(root:Pick<Element,"querySelector">,id:string){
  const card=root.querySelector(`[data-item="${id}"]`);
  if(!card)return false;
  card.querySelector("textarea")?.focus({preventScroll:true});
  return true;
}

/** How far the view moves to show the card, from where it is now; nothing while the person pans or drags. */
export function revealStep(root:HTMLElement,made:{x:number;y:number;w:number;h:number},{view,busy}:{view:WorkbenchView;busy:()=>boolean}){
  if(busy())return null;
  const s=root.getBoundingClientRect(),bar=root.querySelector('.ds-wb-tool[aria-label="Insert"]')?.getBoundingClientRect(),at=toScreen(view,{x:made.x,y:made.y});
  const card={left:s.left+at.x,top:s.top+at.y,right:s.left+at.x+made.w*view.zoom,bottom:s.top+at.y+made.h*view.zoom};
  const shift=revealShift(card,{left:s.left,right:s.right,top:bar?.bottom??s.top,bottom:s.bottom},trayRects(root));
  return shift.x||shift.y?shift:null;
}

export function useNewBlock(stage:RefObject<HTMLElement>,board:Board|undefined,view:WorkbenchView,setView:(update:(view:WorkbenchView)=>WorkbenchView)=>void,/** The person is panning or dragging: the view is theirs. */busy:()=>boolean){
  const focus=useRef<{id:string;until:number}|null>(null),reveal=useRef<string|null>(null);
  /* The view and the gesture as they are when the timer fires, not as they were when it was set. */
  const now=useRef({view,busy});now.current={view,busy};
  const opened=useCallback((id:string,type=true)=>{reveal.current=id;focus.current=type?{id,until:Date.now()+HOLD_MS}:null;},[]);
  /** While true, the board's shortcuts wait: what is being typed is meant for the new block. */
  const holding=useCallback(()=>!!focus.current&&Date.now()<focus.current.until,[]);
  useLayoutEffect(()=>{
    if(focus.current&&stage.current&&focusNewBlock(stage.current,focus.current.id))focus.current=null;
  },[board,stage]);
  useEffect(()=>{
    const id=reveal.current,made=id&&board?itemById(board,id):undefined,root=stage.current;if(!made||!root)return;
    const timer=setTimeout(()=>{
      reveal.current=null;
      const shift=revealStep(root,made,now.current);
      if(shift)setView(v=>({...v,x:v.x+shift.x,y:v.y+shift.y}));
    },REVEAL_MS);
    return()=>clearTimeout(timer);
  },[board]); // eslint-disable-line react-hooks/exhaustive-deps -- once the block settles
  return {opened,holding};
}

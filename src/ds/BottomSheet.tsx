import { useRef, type HTMLAttributes, type MutableRefObject, type ReactNode } from "react";
import { useDragDismiss } from "./gestures";

/* The one sheet that rises from the bottom (rule 27): scrim, grabber, a title, the content. A pull downwards, the back
   gesture and a tap beside it close it. On a desktop the grabber and scrim stay hidden and `className` places it. */
export function BottomSheet({ close, title, panelRef, scrim, children, ...panel }: HTMLAttributes<HTMLDivElement> & { close: () => void; title?: string; panelRef?: MutableRefObject<HTMLDivElement | null>; /** An extra class on the scrim. */ scrim?: string; children: ReactNode }) {
  const own = useRef<HTMLDivElement | null>(null);
  const ref = panelRef ?? own;
  useDragDismiss(ref, close);
  return <>
    <div className={scrim ? `ds-sheet__scrim ${scrim}` : "ds-sheet__scrim"} onClick={close} />
    <div {...panel} ref={ref} data-sheet="" data-sheet-scroll="">
      <span className="ds-sheet__grab" data-sheet-grab="" />
      {title && <div className="ds-sheet__title" data-sheet-grab="">{title}</div>}
      {children}
    </div>
  </>;
}

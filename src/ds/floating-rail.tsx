import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

/* The tool rail floats over the whole window: a grip at its top drags it, it remembers where it was
   left, and only the viewport limits it. Until it was dragged it follows its place beside the work surface, so a bar
   that appears above (brush options) pushes it down instead of lying under it. It is portalled out of the canvas so its side panel can
   never cover or clip it. */
const RAIL_KEY = "cf-floating-rail-v2";
/** True while `anchor` sits inside a hidden ancestor, such as a kept screen in the background. A part portalled out to
 *  the page (the floating rail) does not hide with its screen by itself, so it asks this and hides too. */
function useInHiddenAncestor(anchor: RefObject<HTMLElement>): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const check = () => setHidden(!!anchor.current?.parentElement?.closest("[hidden]"));
    check();
    const watch = new MutationObserver(check);
    watch.observe(document.body, { attributes: true, attributeFilter: ["hidden"], subtree: true });
    return () => watch.disconnect();
  }, [anchor]);
  return hidden;
}
export function FloatingRail({ children }: { children: ReactNode }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const hiddenHost = useInHiddenAncestor(anchor);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const [placed, setPos] = useState<{ x: number; y: number } | null>(() => {
    try { const saved = JSON.parse(localStorage.getItem(RAIL_KEY) ?? "null"); if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) return saved; } catch { /* no saved place */ }
    return null;
  });
  const [beside, setBeside] = useState<{ x: number; y: number } | null>(null);
  const pos = placed ?? beside;
  const clamp = (x: number, y: number) => {
    const self = box.current?.getBoundingClientRect(), edge = 8;
    if (!self) return { x, y };
    return {
      x: Math.min(Math.max(edge, x), Math.max(edge, window.innerWidth - self.width - edge)),
      y: Math.min(Math.max(edge, y), Math.max(edge, window.innerHeight - self.height - edge)),
    };
  };
  useLayoutEffect(() => {
    const self = anchor.current;
    if (placed || hiddenHost || !self) return;
    const follow = () => { const rect = self.getBoundingClientRect(); setBeside(clamp(rect.left + 16, rect.top + 16)); };
    follow();
    if (!window.ResizeObserver) return;
    const watch = new ResizeObserver(follow);
    watch.observe(self.parentElement!);
    return () => watch.disconnect();
  }, [placed, hiddenHost, !!beside]);
  if (!pos || hiddenHost) return <span ref={anchor} className="ds-floatrail__anchor" aria-hidden />;
  return <>
    <span ref={anchor} className="ds-floatrail__anchor" aria-hidden />
    {createPortal(
      <div ref={box} className="ds-floatrail ds-floatrail--fixed" style={{ left: pos.x, top: pos.y }}>
        <div
          className="ds-floatrail__grip"
          role="separator"
          aria-label="Move the toolbar"
          title="Drag to move the toolbar"
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; }}
          onPointerMove={(e) => { if (!drag.current) return; setPos(clamp(e.clientX - drag.current.dx, e.clientY - drag.current.dy)); }}
          onPointerUp={() => { drag.current = null; try { localStorage.setItem(RAIL_KEY, JSON.stringify(pos)); } catch { /* not saved */ } }}
        />
        {children}
      </div>,
      document.body,
    )}
  </>;
}

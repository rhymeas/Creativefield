import { useEffect, useRef, type RefObject } from "react";

/** A dialog or the full view is open: what arrives at the page (a paste) is not for the screen behind it. */
export const modalOpen=()=>!!document.querySelector('[role="dialog"][aria-modal="true"]');

export function isTopmostModal(panel:HTMLElement|null){
  const dialogs=document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  return dialogs[dialogs.length-1]===panel;
}

/** Whether an open modal stands in front of this element: it takes no paste then. */
export function behindModal(element:Element){
  const dialogs=document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  return !!dialogs.length&&!dialogs[dialogs.length-1].contains(element);
}

/** A key pressed in an open dialog or menu stays there, so no shortcut of the screen behind acts on it (Ctrl+Enter,
 *  Delete, Ctrl+A). Only Escape, every layer's way out, and Tab, the focus trap's, go on. */
export function keepKeys(event:{key:string;stopPropagation():void}){
  if(event.key!=="Escape"&&event.key!=="Tab")event.stopPropagation();
}

/** Shared by Dialog and MediaViewer so keyboard focus stays in the topmost modal. A modal also puts `keepKeys` on its
 *  outermost element; this hook holds back the keys pressed while focus fell behind it. */
export function useModalFocus(open: boolean, panel: RefObject<HTMLElement>, onClose: () => void) {
  const closing = useRef(onClose);
  closing.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (!isTopmostModal(panel.current)) return;
      if (document.querySelector('[data-comfy-menu]') && (event.key === "Escape" ||
        (document.activeElement as Element | null)?.closest('[data-comfy-menu]'))) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closing.current();
        return;
      }
      if (event.key !== "Tab" || !panel.current) return;
      const items = Array.from(panel.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]',
      )).filter(element => element.tabIndex >= 0 && !element.closest('[inert]') &&
        element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden");
      const first = items[0], last = items.at(-1), active = document.activeElement;
      if (!first) { event.preventDefault(); panel.current.focus(); }
      else if (event.shiftKey && (active === first || active === panel.current || !panel.current.contains(active))) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (active === last || !panel.current.contains(active))) {
        event.preventDefault(); first.focus();
      }
    };
    /* Focus falls to the page on a click on the backdrop or when the focused button goes busy. What the dialog opens
       beside itself (a menu) comes after it in the page and keeps its keys. */
    const behind = (event: KeyboardEvent) => {
      const dialog = panel.current, target = event.target;
      if (dialog && isTopmostModal(dialog) && target instanceof Node && !dialog.contains(target)
        && dialog.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_PRECEDING) keepKeys(event);
    };
    window.addEventListener("keydown", behind, true);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", behind, true);
      document.removeEventListener("keydown", onKey);
      if (previous?.isConnected) previous.focus();
    };
  }, [open, panel]);
}

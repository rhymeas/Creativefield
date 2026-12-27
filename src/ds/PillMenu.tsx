import "./pill-menu.css";
import {keepKeys} from "./useModalFocus";
import {BottomSheet} from "./BottomSheet";
import {usePhone} from "./gestures";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";

/* Dropdown: a short list that hangs directly under its button (left- or right-aligned to it). */
export function Dropdown({ anchor, align, items, value, onPick, onDismiss, sheet, title }: {
  /** The heading of the phone sheet. */
  title?: string;
  /** On a phone the list rises from the bottom (mobile.css). */
  sheet?: boolean;
  anchor: RefObject<HTMLElement>;
  align: "left" | "right";
  items: Array<{ id: string; label: string; icon?: ReactNode; preview?: string }>;
  value?: string;
  onPick: (id: string, alt: boolean) => void;
  onDismiss: () => void;
}) {
  const menu = useRef<HTMLDivElement | null>(null);
  /* A desktop window keeps the menu under its button, also for a caller that asks for a sheet. */
  const asSheet = usePhone() && !!sheet;
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number; minWidth: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      // Centred under its button, kept inside the window (user 2026-12-02); upward when it does not fit below and there is more room above.
      const h = menu.current?.offsetHeight ?? 0, w = Math.max(menu.current?.offsetWidth ?? 0, r.width), up = r.bottom + 4 + h > innerHeight && r.top > innerHeight - r.bottom;
      const top = up ? r.top - 4 - h : r.bottom + 4;
      setPos({ top, left: Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)), minWidth: align === "left" ? r.width : 0 });
    };
    place();
    addEventListener("resize", place);
    addEventListener("scroll", place, true);
    return () => { removeEventListener("resize", place); removeEventListener("scroll", place, true); };
  }, [anchor, align]);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      /* The sheet's scrim closes on its own click, so the tap never reaches what lies under it. */
      if (menu.current?.contains(t) || anchor.current?.contains(t) || (t as Element).closest?.(".ds-sheet__scrim")) return;
      onDismiss();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onDismiss();
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key); };
  }, [anchor, onDismiss]);
  const list = <>
      {items.map((i) => (
        <button key={i.id} type="button" role={value === undefined ? "menuitem" : "menuitemradio"} aria-checked={value === undefined ? undefined : i.id === value} className="ds-menu__item" data-preview={i.preview} onClick={(e) => onPick(i.id, e.altKey)}>
          {value !== undefined && <span className="ds-dropdown__check">{i.id === value && <Check size={12} />}</span>}
          {i.icon}{i.label}
        </button>
      ))}
  </>;
  return createPortal(
    asSheet ? <BottomSheet close={onDismiss} title={title} panelRef={menu} scrim="ds-dropdown__scrim" className="ds-menu ds-dropdown ds-dropdown--sheet" role="menu" onKeyDown={keepKeys}>{list}</BottomSheet>
      : <div ref={menu} className="ds-menu ds-dropdown" role="menu" onKeyDown={keepKeys} style={{ position: "fixed", top: pos?.top ?? -9999, left: pos?.left ?? "auto", right: pos?.right ?? "auto", bottom: "auto", minWidth: pos?.minWidth ?? 0, zIndex: 100 }}>{list}</div>,
    document.body,
  );
}

/* PillMenu: a small chip that shows a choice (the project, the free input's mode) and opens a short list under it,
   or above it near the bottom of the screen. `name` says what is chosen ("Mode") for its accessible name. */
export function PillMenu({ icon, label, name, caption, items, value, footer, align = "right", onPick, sheet, sheetTitle }: { /** On a phone the list rises from the bottom. */ sheet?: boolean; sheetTitle?: string; icon?: ReactNode; label: string; name?: string; /** A small L3 word in front of the pill ("Projects:"), for the project picker (rule 83). */ caption?: string; items: Array<{ id: string; label: string; icon?: ReactNode; /** The `HoverPreview` key of this point (rule 87). */ preview?: string }>; value?: string; footer?: { id: string; label: string } | Array<{ id: string; label: string }>; align?: "left" | "right"; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const all = [...items, ...[footer ?? []].flat()];
  return (
    <span className={caption ? "ds-popbtn ds-popbtn--caption" : "ds-popbtn"} ref={ref}>
      {caption && <span className="ds-pillmenu__caption" aria-hidden>{caption}</span>}
      <button type="button" className="ds-picker ds-pillmenu" aria-label={name ? `${name}: ${label}` : undefined} title={name} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {icon}
        <span className="ds-picker__value">{label}</span>
        <span className="ds-picker__caret" aria-hidden>▾</span>
      </button>
      {open && <Dropdown sheet={sheet} title={sheetTitle ?? name} anchor={ref} align={align} value={value ?? ""} items={all} onPick={(id) => { setOpen(false); onPick(id); }} onDismiss={() => setOpen(false)} />}
    </span>
  );
}

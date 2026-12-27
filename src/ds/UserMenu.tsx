import "./user-menu.css";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Avatar } from "./components";
import { BottomSheet } from "./BottomSheet";

/* UserMenu: the avatar opens a small menu (account, managing, help, sign out), not a dialog. */
export type UserMenuItem = { id: string; label: string; icon?: ReactNode; /** Items of one group stand together; a hairline separates the groups. */ group?: string } & (
  | { onSelect: () => void; href?: never }
  /** A way to another site: a real link that opens in a new tab. */
  | { href: string; onSelect?: never });
export function UserMenu({ initials, photo, name, meta, extra, items }: { initials: string; photo?: string | null; name: string; meta?: ReactNode; /** A short block under the name, such as a credit balance and its link. */ extra?: ReactNode; items: UserMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  /* A dialog opened from the menu (Run on) is drawn outside it in the page: React still counts a press there as inside. */
  const inside = useRef<Event | null>(null);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const away = (e: MouseEvent) => e !== inside.current && !ref.current?.contains(e.target as Node) && setOpen(false);
    addEventListener("keydown", key);
    addEventListener("mousedown", away);
    return () => {
      removeEventListener("keydown", key);
      removeEventListener("mousedown", away);
    };
  }, [open]);
  return (
    <span className="ds-usermenu" ref={ref} onMouseDown={(e) => { inside.current = e.nativeEvent; }}>
      <button type="button" className="ds-usermenu__trigger" aria-haspopup="menu" aria-expanded={open} aria-label="Account menu" onClick={() => setOpen((o) => !o)}>
        <Avatar initials={initials} photo={photo} />
      </button>
      {open && (
        /* Desktop: a panel under the avatar. Phone: a bottom sheet (mobile.css). */
        <BottomSheet close={() => setOpen(false)} scrim="ds-usermenu__scrim" className="ds-usermenu__panel" role="menu">
          <div className="ds-usermenu__who">
            <span className="ds-usermenu__name">{name}</span>
            {meta}
          </div>
          {extra && <div className="ds-usermenu__extra">{extra}</div>}
          {items.map((i, at) => (
            <Fragment key={i.id}>
              {at > 0 && i.group !== items[at - 1].group && <span className="ds-usermenu__sep" role="separator" />}
              {i.href !== undefined ? (
                <a role="menuitem" className="ds-menu__item" href={i.href} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>
                  {i.icon}
                  {i.label}
                </a>
              ) : (
                <button type="button" role="menuitem" className="ds-menu__item" onClick={() => { setOpen(false); i.onSelect(); }}>
                  {i.icon}
                  {i.label}
                </button>
              )}
            </Fragment>
          ))}
        </BottomSheet>
      )}
    </span>
  );
}

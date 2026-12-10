/* Problems have ONE place (rule 36). Every danger Notice on a screen is rendered there through a portal, so its
   buttons stay live. The place is the jobs dropdown in the top bar (JobQueueMenu hosts a problem tray): a quiet
   amber marker on its button says how many there are, the dropdown lists them with their ways out, and Dismiss
   clears them until something new happens. A screen without that dropdown falls back to the ProblemBar: one row,
   the others behind "+N more". A Notice that is only a consequence of another (no queue because the server is
   down) is hidden while its cause is shown. Notices inside dialogs and forms stay where they are. */
import {createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction} from "react";
import {AlertCircle, X} from "lucide-react";
import {Button, IconButton} from "./components";
import {selectProblems} from "./problems";

type Slot = HTMLElement | null;
export const ProblemContext = createContext<{slot: Slot; setSlot: Dispatch<SetStateAction<Slot>>; /** A tray (jobs dropdown) holds the problems; the bar stays away. */ tray?: boolean; setTray?: Dispatch<SetStateAction<number>>}>({slot: null, setSlot: () => {}});

export function ProblemHost({children}: {children: ReactNode}) {
  const [slot, setSlot] = useState<Slot>(null);
  const [trays, setTray] = useState(0);
  const api = useMemo(() => ({slot, setSlot, tray: trays > 0, setTray}), [slot, trays]);
  return <ProblemContext.Provider value={api}>{children}</ProblemContext.Provider>;
}

const rowKey = (row: HTMLElement) =>
  [row.querySelector(".ds-problemrow__title")?.textContent, row.querySelector(".ds-problemrow__text")?.textContent].filter(Boolean).join("\n") || row.textContent || "";

/** Watches a slot and marks the rows to show. `limit` rows at most; `dismissed` keys stay hidden. Returns the count. */
function useArrange(slotRef: {current: HTMLDivElement | null}, limit: number, dismissed: ReadonlySet<string>, active: boolean) {
  const {setSlot} = useContext(ProblemContext);
  const [count, setCount] = useState(0);
  const arrange = useCallback(() => {
    const el = slotRef.current;
    if (!el) return;
    const rows = Array.from(el.children) as HTMLElement[];
    const keys = rows.map(rowKey);
    const selected = selectProblems(rows.map((row, index) => ({key: keys[index], priority: -Number(row.style.order || 0), consequence: row.hasAttribute("data-consequence")})))
      .filter(index => !dismissed.has(keys[index]));
    const shown = new Set(selected.slice(0, limit));
    rows.forEach((row, index) => { if (shown.has(index)) row.setAttribute("data-shown", ""); else row.removeAttribute("data-shown"); });
    setCount(current => current === selected.length ? current : selected.length);
  }, [slotRef, limit, dismissed]);
  useLayoutEffect(() => {
    const el = slotRef.current;
    if (!el || !active) return;
    setSlot(el);
    arrange();
    const watcher = new MutationObserver(arrange);
    watcher.observe(el, {childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["style", "data-consequence"]});
    return () => { watcher.disconnect(); setSlot(current => current === el ? null : current); };
  }, [arrange, setSlot, slotRef, active]);
  return count;
}

/** For the jobs dropdown: the slot to render, how many problems it holds, and Dismiss. */
export function useProblemTray() {
  const {setTray} = useContext(ProblemContext);
  const slotRef = useRef<HTMLDivElement | null>(null);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const count = useArrange(slotRef, Number.POSITIVE_INFINITY, dismissed, !!setTray);
  useLayoutEffect(() => { if (!setTray) return; setTray(n => n + 1); return () => setTray(n => n - 1); }, [setTray]);
  /* Dismiss hides what is listed now. A problem that goes away and comes back, or whose text changes, shows again. */
  const dismiss = useCallback(() => {
    const rows = Array.from(slotRef.current?.children ?? []) as HTMLElement[];
    setDismissed(new Set(rows.map(rowKey)));
  }, []);
  return {slotRef, count, dismiss, hosted: !!setTray};
}

export function ProblemBar() {
  const {tray} = useContext(ProblemContext);
  return tray ? null : <OwnProblemBar />;
}

function OwnProblemBar() {
  const [expanded, setExpanded] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const slotRef = useRef<HTMLDivElement | null>(null);
  const [none] = useState<ReadonlySet<string>>(() => new Set());
  const count = useArrange(slotRef, expanded ? Number.POSITIVE_INFINITY : 1, none, true);
  return (
    <div className="ds-problembar" data-empty={count === 0 || undefined} data-collapsed={collapsed || undefined}>
      {collapsed && (
        <button type="button" className="ds-problembar__bubble" aria-label={`Show ${count} error message${count === 1 ? "" : "s"}`} onClick={() => setCollapsed(false)}>
          <AlertCircle size={16} className="ds-problemrow__icon" aria-hidden />
          <span>{count}</span>
        </button>
      )}
      <div className="ds-problemslot" ref={slotRef} />
      {!collapsed && (
        <>
          {count > 1 && <Button variant="ghost" onClick={() => setExpanded(e => !e)}>{expanded ? "Show less" : `+${count - 1} more`}</Button>}
          <IconButton label="Collapse error messages" onClick={() => setCollapsed(true)}><X size={14} /></IconButton>
        </>
      )}
    </div>
  );
}

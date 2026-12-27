/* App-wide problems (rule 36). Every danger Notice on a screen goes two places, so its buttons stay live in both:
   the floating card under the Jobs button (one card, the others behind "+N more") and the list in the Jobs menu.
   Closing the card keeps the problem listed in Jobs with its amber count; the same problem does not open again.
   A screen without a Jobs menu shows the same card at the same corner, and ProblemBar brings a closed one back.
   A Notice that is only a consequence of another (no queue because the server is down) is hidden while its cause
   is shown. Notices inside dialogs, forms and hidden kept screens stay where they are. */
import {createContext,useCallback,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState,type Dispatch,type MutableRefObject,type ReactNode,type RefObject,type SetStateAction} from "react";
import {AlertCircle} from "lucide-react";
import {Button} from "./components";
import {arrangeProblems,type ProblemCause} from "./problems";

export const InDialogContext = createContext(false);

type Slot = HTMLElement | null;
export const ProblemContext = createContext<{slot: Slot; setSlot: Dispatch<SetStateAction<Slot>>; /** Where the floating card is drawn. */ cardSlot?: Slot; /** Close the floating card. */ close?: () => void; setTray?: Dispatch<SetStateAction<number>>; /** The app-wide cause shown now, and whether a card was hidden behind it. */ cause?: ProblemCause; setCause?: (cause?: ProblemCause) => void; hidden?: MutableRefObject<boolean>}>({slot: null, setSlot: () => {}});

type Keys = ReadonlySet<string>;
/** What the card, the Jobs list and ProblemBar share. A muted ProblemScope does not replace it. */
type Board = {
  closed: Keys; dismissed: Keys; close: () => void; reopen: () => void; dismiss: (keys: string[]) => void;
  /** Keys the card could show now; what closing it closes. */ listed: MutableRefObject<string[]>;
  trayOpen: boolean; setTrayOpen: (open: boolean) => void;
  anchor: Slot; setAnchor: Dispatch<SetStateAction<Slot>>; openTray: MutableRefObject<(() => void) | null>;
  /** Closed problems that are still unsolved. */ waiting: number; setWaiting: (count: number) => void;
};
const BoardContext = createContext<Board | null>(null);

export function ProblemHost({children, contained}: {children: ReactNode; /** The showcase: the card stays in flow. */ contained?: boolean}) {
  const [slot, setSlot] = useState<Slot>(null);
  const [cardSlot, setCardSlot] = useState<Slot>(null);
  const [, setTray] = useState(0);
  const [closed, setClosed] = useState<Keys>(() => new Set());
  const [dismissed, setDismissed] = useState<Keys>(() => new Set());
  const [trayOpen, setTrayOpen] = useState(false);
  const [anchor, setAnchor] = useState<Slot>(null);
  const [waiting, setWaiting] = useState(0);
  const [cause, setCause] = useState<ProblemCause>();
  const hidden = useRef(false);
  const listed = useRef<string[]>([]);
  const openTray = useRef<(() => void) | null>(null);
  const close = useCallback(() => setClosed(old => new Set([...old, ...listed.current])), []);
  const reopen = useCallback(() => setClosed(new Set()), []);
  const dismiss = useCallback((keys: string[]) => setDismissed(new Set(keys)), []);
  const api = useMemo(() => ({slot, setSlot, cardSlot, close, setTray, cause, setCause, hidden}), [slot, cardSlot, close, cause]);
  const board = useMemo(() => ({closed, dismissed, close, reopen, dismiss, listed, trayOpen, setTrayOpen, anchor, setAnchor, openTray, waiting, setWaiting}), [closed, dismissed, close, reopen, dismiss, trayOpen, anchor, waiting]);
  return <BoardContext.Provider value={board}><ProblemContext.Provider value={api}>{children}<ProblemLayer setCardSlot={setCardSlot} contained={contained} /></ProblemContext.Provider></BoardContext.Provider>;
}

/** The app-wide problems name their cause here. The returned call tells once whether a card was hidden behind it. */
export function useProblemCause(cause?: ProblemCause) {
  const {setCause, hidden} = useContext(ProblemContext);
  useEffect(() => { setCause?.(cause); return () => setCause?.(undefined); }, [cause, setCause]);
  return useCallback(() => { const any = !!hidden?.current; if (hidden) hidden.current = false; return any; }, [hidden]);
}

/* The same problem has the same key on the card and in the Jobs list. */
const rowKey = (row: Element) =>
  [row.querySelector(".ds-problemrow__title, .ds-pcard__title")?.textContent, row.querySelector(".ds-problemrow__text, .ds-pcard__text")?.textContent].filter(Boolean).join("\n") || row.textContent || "";

/** Watches a slot and marks the rows to show: every one, or with `at` the one card among those not closed.
 *  Returns the keys of the problems that are not dismissed. */
function useArrange(slotRef: {current: HTMLDivElement | null}, dismissed: Keys, closed: Keys | null, at: number) {
  const [keys, setKeys] = useState<string[]>([]);
  const arrange = useCallback(() => {
    const el = slotRef.current;
    if (!el) return;
    const rows = Array.from(el.children) as HTMLElement[];
    const all = rows.map(rowKey);
    const {shown, listed} = arrangeProblems(rows.map((row, index) => ({key: all[index], priority: -Number(row.style.order || 0), consequence: row.hasAttribute("data-consequence")})), dismissed, closed, at);
    rows.forEach((row, index) => { if (shown.has(index)) row.setAttribute("data-shown", ""); else row.removeAttribute("data-shown"); });
    setKeys(current => current.join("\u0000") === listed.join("\u0000") ? current : listed);
  }, [slotRef, dismissed, closed, at]);
  useLayoutEffect(() => {
    const el = slotRef.current;
    if (!el) return;
    arrange();
    const watcher = new MutationObserver(arrange);
    watcher.observe(el, {childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["style", "data-consequence"]});
    return () => watcher.disconnect();
  }, [arrange, slotRef]);
  return keys;
}

/* The floating card. It never takes focus. */
function ProblemLayer({setCardSlot, contained}: {setCardSlot: Dispatch<SetStateAction<Slot>>; contained?: boolean}) {
  const {closed, dismissed, listed, trayOpen, anchor, openTray, setWaiting} = useContext(BoardContext)!;
  const root = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  useLayoutEffect(() => { const el = slotRef.current; setCardSlot(el); return () => setCardSlot(current => current === el ? null : current); }, [setCardSlot]);
  const keys = useArrange(slotRef, dismissed, closed, at);
  const open = keys.filter(key => !closed.has(key)).length;
  listed.current = keys;
  useEffect(() => setWaiting(open ? 0 : keys.length), [open, keys.length, setWaiting]);
  /* Under the Jobs button, wherever the screen put it; the corner from the style sheet when there is none. */
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || contained) return;
    const place = () => {
      const box = anchor?.getBoundingClientRect();
      if (box?.width) { el.style.setProperty("--pl-top", `${box.bottom + 8}px`); el.style.setProperty("--pl-right", `${Math.max(12, window.innerWidth - box.right)}px`); }
      else { el.style.removeProperty("--pl-top"); el.style.removeProperty("--pl-right"); }
    };
    place();
    window.addEventListener("resize", place);
    const sized = anchor && typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    if (anchor) sized?.observe(anchor);
    return () => { window.removeEventListener("resize", place); sized?.disconnect(); };
  }, [anchor, open, contained]);
  return (
    <div ref={root} className={contained ? "ds-problemlayer ds-problemlayer--contained" : "ds-problemlayer"} data-empty={open === 0 || undefined} hidden={trayOpen || undefined}>
      <div className="ds-problemlayer__slot" ref={slotRef} />
      {open > 1 && <Button className="ds-problemlayer__more" onClick={() => openTray.current ? openTray.current() : setAt(value => value + 1)}>+{open - 1} more</Button>}
    </div>
  );
}

/** For the Jobs menu: the slot to render, how many problems it holds, and Dismiss. */
export function useProblemTray({root, open, onOpen}: {root: RefObject<HTMLElement>; open: boolean; onOpen: () => void}) {
  const {setSlot, setTray} = useContext(ProblemContext);
  const board = useContext(BoardContext);
  const slotRef = useRef<HTMLDivElement | null>(null);
  const [none] = useState<Keys>(() => new Set());
  const hosted = !!setTray;
  const {setAnchor, openTray, setTrayOpen} = board ?? {};
  useLayoutEffect(() => {
    const el = slotRef.current;
    if (!hosted || !el) return;
    setSlot(el);
    return () => setSlot(current => current === el ? null : current);
  }, [hosted, setSlot]);
  useLayoutEffect(() => {
    if (!hosted || !setAnchor) return;
    const el = root.current;
    setAnchor(el);
    return () => setAnchor(current => current === el ? null : current);
  }, [hosted, setAnchor, root]);
  useEffect(() => { if (hosted && openTray) openTray.current = onOpen; return () => { if (openTray?.current === onOpen) openTray.current = null; }; });
  useEffect(() => { if (hosted) setTrayOpen?.(open); }, [hosted, open, setTrayOpen]);
  const count = useArrange(slotRef, board?.dismissed ?? none, null, 0).length;
  /* Dismiss hides what is listed now; a problem whose text changes shows again. */
  const dismiss = useCallback(() => board?.dismiss(Array.from(slotRef.current?.children ?? []).map(rowKey)), [board]);
  return {slotRef, count, dismiss};
}

/** On a screen without a Jobs menu: the way back to a card that was closed while its problem is unsolved. */
export function ProblemBar() {
  const board = useContext(BoardContext);
  if (!board || board.anchor || !board.waiting) return null;
  return (
    <div className="ds-problembar">
      <button type="button" className="ds-problembar__bubble" aria-label={`Show ${board.waiting} problem${board.waiting === 1 ? "" : "s"}`} onClick={board.reopen}>
        <AlertCircle size={16} className="ds-problemrow__icon" aria-hidden />
        <span>{board.waiting}</span>
      </button>
    </div>
  );
}

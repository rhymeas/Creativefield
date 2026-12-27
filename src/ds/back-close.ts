/*
 * The back gesture closes what is open on top (rule 27). Each open sheet leaves one history entry with the same
 * address; going back past it closes the sheet instead of leaving the screen. Desktop never sees it.
 */
import { useEffect, useRef } from "react";
import { PHONE_QUERY } from "./gestures";

type Sheet = { address: string; close: () => void };
const open: Sheet[] = [];
const depth = (): number => (history.state as { cfSheet?: number } | null)?.cfSheet ?? 0;

function back() {
  const top = open[open.length - 1];
  /* Another address is a link that was followed, not the back gesture. */
  if (top && depth() < open.length && location.href === top.address) top.close();
}

export function useBackClose(close: () => void, active: boolean) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!active || typeof matchMedia === "undefined" || !matchMedia(PHONE_QUERY).matches) return;
    const sheet: Sheet = { address: location.href, close: () => latest.current() };
    if (!open.length) addEventListener("popstate", back);
    open.push(sheet);
    /* A menu that hands over to a dialog keeps the entry it already made. */
    if (depth() < open.length) history.pushState({ ...history.state, cfSheet: open.length }, "");
    return () => {
      open.splice(open.indexOf(sheet), 1);
      if (!open.length) removeEventListener("popstate", back);
      /* Closed some other way: take the unused entry back, unless a link has moved on or another sheet now uses it. A
         dialog whose code is still loading gets a moment to claim the entry: stepping back under it closed it at once. */
      setTimeout(() => { if (depth() > open.length && location.href === sheet.address) history.back(); }, 500);
    };
  }, [active]);
}

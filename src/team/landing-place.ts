import {useCallback,useEffect,useLayoutEffect,useState} from "react";
import {LANDING_HASH} from "./route-state";

/* Where a reader was on the public pages. Every history entry gets a mark, so Back returns to the same scroll
   position with the same search and the same number of articles, while a followed link opens at its top. */

export type BlogList = {query: string; pages: number};
type Kept = {top?: number; list: BlogList};
/** `top` is set only when the reader comes back to an entry seen before. */
export type Place = {hash: string; top?: number; list: BlogList};

const NEW_LIST: BlogList = {query: "", pages: 1};
const kept = new Map<string, Kept>();
let current: string | undefined, count = 0;

const mark = () => (history.state as {cfPlace?: string} | null)?.cfPlace;
/** The blog's own lists: all of it or one topic. */
const isList = (hash: string) => hash === `${LANDING_HASH}/journal` || hash.startsWith(`${LANDING_HASH}/journal/topic/`);

function arrive(before?: Place): Place {
  const {hash} = location;
  current = mark();
  if (!current) {
    current = `${Date.now()}-${count++}`;
    history.replaceState({...(history.state ?? {}), cfPlace: current}, "");
  }
  const seen = kept.get(current);
  /* A search stays while the reader switches topics. */
  const list = seen?.list ?? (before && isList(before.hash) && isList(hash) ? {query: before.list.query, pages: 1} : NEW_LIST);
  if (!seen) kept.set(current, {list});
  return {hash, top: seen?.top, list};
}

export function usePlace(): Place & {setList: (list: BlogList) => void} {
  const [place, setPlace] = useState(() => arrive());
  useEffect(() => {
    const change = () => setPlace(before => before.hash === location.hash ? before : arrive(before));
    /* Only for the entry on screen: between a click on Back and its hashchange the mark is already the other one. */
    const scrolled = () => { const here = mark(); if (here && here === current) kept.get(here)!.top = scrollY; };
    const automatic = () => { history.scrollRestoration = "auto"; }, manual = () => { history.scrollRestoration = "manual"; };
    manual();
    addEventListener("hashchange", change);
    addEventListener("scroll", scrolled, {passive: true});
    addEventListener("pagehide", automatic);
    addEventListener("pageshow", manual);
    return () => {
      automatic();
      removeEventListener("hashchange", change);
      removeEventListener("scroll", scrolled);
      removeEventListener("pagehide", automatic);
      removeEventListener("pageshow", manual);
    };
  }, []);
  /* Before the first paint, so the page never shows its top first. */
  useLayoutEffect(() => { if (place.top !== undefined) scrollTo({top: place.top, behavior: "instant"}); }, [place.hash, place.top]);
  const setList = useCallback((list: BlogList) => {
    if (current) kept.get(current)!.list = list;
    setPlace(before => ({...before, list}));
  }, []);
  return {...place, setList};
}

import {useSyncExternalStore} from "react";
import mark from "../assets/creativefield-mark.svg";
import wordmark from "../assets/creativefield-wordmark.svg";

/* The CreativeField wordmark (README rule 94): one drawing, src/assets/creativefield-wordmark.svg. The bar, the
   dialog or the page it stands in decides its height. The yellow C for tabs and home screens is made from
   src/assets/creativefield-mark.svg by scripts/make-pwa-icons.mjs. */

export const BRAND_WORDMARK = wordmark;

/** `compact`: on the narrowest phones the mark stands in for the word, so the project name keeps its room. */
export function BrandLogo({className, compact}: {className?: string; compact?: boolean}) {
  const narrow = useSyncExternalStore(watch, matches, () => false);
  if (compact && narrow) return <img className="ds-topbar__brand-mark" src={mark} alt="CreativeField"/>;
  return <img className={className} src={wordmark} alt="CreativeField"/>;
}

const NARROW = "(max-width: 340px)";
const query = () => typeof matchMedia === "function" ? matchMedia(NARROW) : null;
const matches = () => !!query()?.matches;
const watch = (changed: () => void) => { const list = query(); list?.addEventListener("change", changed); return () => list?.removeEventListener("change", changed); };

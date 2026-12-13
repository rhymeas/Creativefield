import {useEffect} from "react";
import {rootViewFromHash} from "./route-state";
import {hintStudio} from "../web-loading";

/** A brief pointer crossing shouldn't cost a studio download. A real click always
 * follows the original link, whether or not the browser supports a preload hint. */
export function useStudioIntent() {
  useEffect(() => {
    let timer: number | undefined;
    function link(event: Event) {
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href^='#']") : null;
      return anchor?.hash && rootViewFromHash(anchor.hash) === "app" ? anchor : null;
    }
    function enter(event: PointerEvent) {
      if (!link(event) || event.pointerType === "touch") return;
      window.clearTimeout(timer);
      timer = window.setTimeout(hintStudio, 120);
    }
    function leave(event: PointerEvent) {
      if (link(event)) window.clearTimeout(timer);
    }
    function intent(event: Event) { if (link(event)) hintStudio(); }
    document.addEventListener("pointerover", enter);
    document.addEventListener("pointerout", leave);
    document.addEventListener("focusin", intent);
    document.addEventListener("pointerdown", intent);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", enter);
      document.removeEventListener("pointerout", leave);
      document.removeEventListener("focusin", intent);
      document.removeEventListener("pointerdown", intent);
    };
  }, []);
}

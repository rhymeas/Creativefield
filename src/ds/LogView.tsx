/* LogView: read-only lines of a log in a monospaced box that scrolls (Developer Mode log view). It follows new
   lines at the bottom until the person scrolls up, and follows again once they scroll back down. Long lines
   wrap instead of running out of the box (rule 25). Copy and the choice of log belong to the screen around it.
   Styles: log-view.css. */
import {useLayoutEffect, useRef} from "react";
import "./log-view.css";

/** Pure: within this many pixels of the bottom counts as "at the bottom", so a wheel step does not break follow. */
export const LOG_FOLLOW_SLACK_PX = 24;
export const atLogBottom = (box: {scrollTop: number; scrollHeight: number; clientHeight: number}) =>
  box.scrollHeight - box.scrollTop - box.clientHeight <= LOG_FOLLOW_SLACK_PX;

export function LogView({lines, label}: {lines: string[]; /** What the box holds, for screen readers. */ label: string}) {
  const box = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const element = box.current;
    if (element && follow.current) element.scrollTop = element.scrollHeight;
  }, [lines]);
  return <pre ref={box} className="ds-logview" role="log" aria-label={label} tabIndex={0}
    onScroll={event => { follow.current = atLogBottom(event.currentTarget); }}>{lines.join("\n")}</pre>;
}

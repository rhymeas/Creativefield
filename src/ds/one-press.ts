// One press starts once (rule: a double click or a held Enter never starts two runs or two installs). Any button that
// starts work or spends credits carries `data-once`; this one listener, heard before the screens, drops the second half
// of a double press. GenerateButton, primary and brand buttons and ProblemCard's action carry it by themselves.

/** A second press this soon on the same button, or on a button that appeared under the pointer, is the same press. */
export const ONCE_MS = 600;
/** A mouse says it is a double click: the system's double-click time may be longer than a touch's. */
const DOUBLE_MS = 900;

type Press = {target: EventTarget | null; detail: number; clientX: number; clientY: number; timeStamp: number; pointerType?: string; preventDefault(): void; stopPropagation(): void};
type Key = {target: EventTarget | null; key: string; repeat: boolean; ctrlKey: boolean; metaKey: boolean; timeStamp: number; isTrusted?: boolean; preventDefault(): void; stopPropagation(): void};
const marked = (target: EventTarget | null) => (target as Element | null)?.closest?.("[data-once]") ?? null;
/** The starting buttons a person can see right now: one of these under the pointer later is there on purpose. */
const onScreen = (): Set<Element> => new Set(typeof document === "undefined" ? []
  : Array.from(document.querySelectorAll("[data-once]")).filter(button => button.getClientRects().length > 0));
const drop = (event: Press | Key) => { event.preventDefault(); event.stopPropagation(); };

export function onePress(shown: () => Set<Element> = onScreen) {
  /* The last press of any kind. `starts`: it was on a starting button, or was Ctrl+Enter (`keyed`, no button). */
  let last: {button: Element | null; starts: boolean; keyed: boolean; x: number; y: number; at: number; there: Set<Element>} | undefined;
  return {
    click(event: Press) {
      const button = marked(event.target), {clientX: x, clientY: y, timeStamp: at, detail} = event;
      /* A press a screen made itself (a hidden file input, a download link) is not one of the person's. */
      if (!button && !detail) return;
      if (button && last && at - last.at < (detail > 1 ? DOUBLE_MS : ONCE_MS)) {
        /* A keyboard press has no spot (0, 0): only the button itself counts then. */
        const near = !!(x || y) && Math.abs(last.x - x) < 24 && Math.abs(last.y - y) < 24;
        /* Another button that was there all along was meant, unless a mouse says double click: a list that moves up
           under it brings the next one there. A quick tap on it counts. */
        const doubled = detail > 1 && event.pointerType !== "touch";
        /* Each dropped press starts the wait again: six quick clicks are still one. */
        if (last.button === button || last.keyed || (near && (doubled || !last.there.has(button)))) { last.at = at; drop(event); return; }
      }
      last = {button, starts: !!button, keyed: false, x, y, at, there: shown()};
    },
    /** Ctrl+Enter starts like a press. Enter held down repeats: only the first one counts. */
    keydown(event: Key) {
      /* The larger prompt editor passes its Ctrl+Enter on to the field: that copy is the same press. */
      if (event.key !== "Enter" || event.isTrusted === false) return;
      const chord = event.ctrlKey || event.metaKey;
      if (event.repeat) { if (chord || marked(event.target) || (event.target as Element | null)?.tagName === "INPUT") drop(event); return; }
      if (!chord) return;
      if (last?.starts && event.timeStamp - last.at < ONCE_MS) { last.at = event.timeStamp; drop(event); return; }
      last = {button: null, starts: true, keyed: true, x: 0, y: 0, at: event.timeStamp, there: new Set()};
    },
  };
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  const guard = onePress();
  window.addEventListener("click", guard.click, true);
  window.addEventListener("keydown", guard.keydown, true);
}

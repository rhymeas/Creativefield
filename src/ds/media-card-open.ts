/** A `MediaCard whole` (a board card) opens with a click anywhere on its title bar, not just its picture.
 *  Its renamable name keeps double-click to rename (rule 84): a single click there opens once the double-click
 *  time has passed, a second click within it cancels the open. Fields, buttons and links in the bar never open. */
export const MEDIACARD_DOUBLE_CLICK_MS = 500;

type BarClick = { target: EventTarget | null; detail: number };

/** One card's bar handler; it keeps that card's pending name click. */
export function barClicker(wait = MEDIACARD_DOUBLE_CLICK_MS) {
  let pending: ReturnType<typeof setTimeout> | undefined;
  return ({ target, detail }: BarClick, open: () => void) => {
    const at = target as { closest?: (selector: string) => unknown } | null;
    if (at?.closest?.("input,textarea,button,a")) return;
    if (pending !== undefined) { clearTimeout(pending); pending = undefined; }
    if (!at?.closest?.(".ds-rename-text")) { open(); return; }
    if (detail < 2) pending = setTimeout(() => { pending = undefined; open(); }, wait);
  };
}

import type {ButtonHTMLAttributes, KeyboardEvent} from "react";

/** Ordinary menu commands and single-choice rows share the same button and states. */
export function MenuItem({checked, className, ...props}: ButtonHTMLAttributes<HTMLButtonElement> & {checked?: boolean}) {
  return <button {...props} type="button" role={checked === undefined ? "menuitem" : "menuitemradio"}
    aria-checked={checked} className={className ? "ds-menu__item " + className : "ds-menu__item"} />;
}

/** A nested popup or a control in the footer owns its own keys. */
function choices(panel: HTMLElement) {
  const selector = ':is([role^="menuitem"],[role="option"]):not(:disabled,[aria-disabled="true"])';
  return Array.from(panel.querySelectorAll<HTMLElement>(selector))
    .filter(item => item.closest('[role="menu"],[role="listbox"],[role="dialog"]') === panel);
}

export function focusMenuChoice(panel: HTMLElement | null, options?: FocusOptions) {
  if (!panel) return;
  const items = choices(panel);
  const selected = items.find(item => item.matches('[aria-checked="true"],[aria-selected="true"]'));
  const target = selected ?? items[0];
  target?.focus(options);
  // Keep the page still when the current model is below the visible rows.
  if (options?.preventScroll && target?.offsetParent === panel) {
    const bottom = target.offsetTop + target.offsetHeight;
    if (bottom > panel.scrollTop + panel.clientHeight) panel.scrollTop = bottom - panel.clientHeight;
    else if (target.offsetTop < panel.scrollTop) panel.scrollTop = target.offsetTop;
  }
}

export function navigateMenu(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const items = choices(event.currentTarget);
  const at = items.indexOf(event.target as HTMLElement);
  if (at < 0) return;
  event.preventDefault();
  const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
    : (at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items[next].focus();
}

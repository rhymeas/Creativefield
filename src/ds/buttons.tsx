import type { AnchorHTMLAttributes, ButtonHTMLAttributes, RefObject } from "react";
import { Plus, Repeat } from "lucide-react";
import { Tooltip } from "./hover-tag";
import { emitGlitter, type GlitterDirection } from "./glitter";

type ActionStyle = {
  variant?: "primary" | "secondary" | "surface" | "accent" | "ghost" | "brand";
  className?: string;
};

function actionClass({ variant = "secondary", className }: ActionStyle) {
  return ["ds-btn", `ds-btn--${variant}`, className].filter(Boolean).join(" ");
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & ActionStyle & {
  buttonRef?: RefObject<HTMLButtonElement>;
  disabledReason?: string;
  /** Primary actions outside dialogs glitter by default. A dialog usually closes on that click. */
  glitter?: GlitterDirection | false;
};

export function Button({ buttonRef, disabledReason, glitter, onClick, variant, className, ...rest }: ButtonProps) {
  const trail = glitter ?? (variant === "primary" ? "auto" : false);
  const off = rest.disabled || rest["aria-disabled"] === true || rest["aria-disabled"] === "true";
  const button = (
    <button type="button" data-once={variant === "primary" || variant === "brand" || undefined}
      ref={buttonRef} {...rest} className={actionClass({variant, className})} onClick={event => {
        if (trail && !off && (glitter || !event.currentTarget.closest(".ds-dialog"))) emitGlitter(event.currentTarget, trail);
        onClick?.(event);
      }} />
  );
  return rest.disabled && disabledReason ? <Tooltip content={disabledReason} focusable>{button}</Tooltip> : button;
}

export function LinkButton({ variant, className, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & ActionStyle) {
  return <a {...rest} className={actionClass({variant, className})} />;
}

type IconAction = { label: string; className?: string };

function iconProps({ label, className }: IconAction) {
  return { "aria-label": label, title: label, className: ["ds-iconbtn", className].filter(Boolean).join(" ") };
}

export function IconButton({ label, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & IconAction) {
  return <button type="button" {...iconProps({label, className})} {...rest} />;
}

/** External links open separately. Downloads and in-page links keep the current window. */
export function IconLink({ label, className, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & IconAction) {
  const external = rest.target === "_blank" || (rest.target === undefined && rest.download == null);
  return <a target={external ? "_blank" : undefined} rel={external ? "noreferrer noopener" : undefined}
    {...iconProps({label, className})} {...rest} />;
}

/* AddButton: the dashed "add another" row at the end of a list (shot, character, board). */
export function AddButton({ children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className="ds-addshot" {...rest}>
      <Plus size={14} />
      {children}
    </button>
  );
}

/** The same action in media cards, results and history, including the details menu. */
export function RecreateAction({overlay, onClick}: {overlay?: boolean; onClick: ButtonProps["onClick"]}) {
  return <Button variant="brand" className={overlay ? "ds-media__recreate" : undefined}
    onClick={onClick}><Repeat size={14} />Recreate</Button>;
}

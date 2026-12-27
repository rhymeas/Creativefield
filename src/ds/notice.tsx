/* Notice: a problem (or a hint) that a screen states. It draws the panel size of ProblemCard. A danger Notice on a
   screen is an app-wide problem: it opens as the one floating card and is listed in Jobs (problem-bar.tsx). With
   `here` it stays where it is written; inside a dialog it stays too unless `global`. */
import {createContext,useContext,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {AlertCircle} from "lucide-react";
import {ProblemContext} from "./problem-bar";
import {ProblemCard} from "./problem-card";
import {ProblemWays} from "./problem-details";

export const InDialogContext = createContext(false);

export function Notice({
  tone = "danger",
  title,
  children,
  actions,
  details,
  priority = 20,
  consequence,
  here,
  inline,
  global,
}: {
  tone?: "danger" | "info";
  title?: string;
  children?: ReactNode;
  /** The ways out of the problem. Always below the text, left-aligned, never mixed into the sentence. */
  actions?: ReactNode;
  /** The technical text (a code, an address, a worker message), kept for support and shown only when asked. */
  details?: string;
  /** Higher is shown first. */
  priority?: number;
  /** Only a result of another problem: hidden while that one is shown. */
  consequence?: boolean;
  /** Stay in place (beside its button, in a form), never go to the floating card and Jobs. */
  here?: boolean;
  /** The older name of `here`. */
  inline?: boolean;
  /** Route a dialog-level problem to the floating card and Jobs. */
  global?: boolean;
}) {
  const { slot, cardSlot, close } = useContext(ProblemContext);
  const inDialog = useContext(InDialogContext);
  const card = { title, text: children, actions, details };
  if (tone === "danger" && (slot || cardSlot) && !here && !inline && (!inDialog || global)) {
    const mark = <AlertCircle size={16} className="ds-problemrow__icon" aria-hidden />;
    const place = { style: { order: -priority }, "data-consequence": consequence ? "" : undefined };
    /* A sentence too long for its three lines in Jobs is read in full behind Details. */
    const long = typeof children === "string" && children.length > 140;
    return <>
      {slot && createPortal(
        <div className="ds-problemrow" {...place}>
          {mark}
          <div className="ds-problemrow__body">
            {title && <span className="ds-problemrow__title">{title}</span>}
            {children && <div className="ds-problemrow__text">{children}</div>}
          </div>
          <ProblemWays title={title} details={details} icon={mark} actions={actions}>{long ? children : undefined}</ProblemWays>
        </div>,
        slot,
      )}
      {cardSlot && createPortal(<div className="ds-problemcard" {...place}><ProblemCard {...card} onDismiss={close} dismissLabel="Close" /></div>, cardSlot)}
    </>;
  }
  return <ProblemCard {...card} tone={tone === "danger" ? "failed" : "needs"} role={tone === "danger" ? "alert" : "note"} className="ds-notice" />;
}

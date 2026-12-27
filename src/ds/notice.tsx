/* Notice: a problem (or a hint) that a screen states. It draws the panel size of ProblemCard. A danger Notice on a
   screen is an app-wide problem: it opens as the one floating card and is listed in Jobs (problem-bar.tsx). With
   `here` it stays where it is written; inside a dialog it stays too unless `global`. A `quiet` one is only listed in Jobs
   (neutral count, calm mark) and never opens the card by itself, unless the screen has no Jobs button; `working` is app-wide and calm while the app retries. */
import {useContext,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {AlertCircle,Info} from "lucide-react";
import {SparkleLoader} from "./components";
import {InDialogContext,ProblemContext} from "./problem-bar";
import {causeOf} from "./problems";
import {ProblemCard} from "./problem-card";
import {ProblemWays} from "./problem-details";

export {InDialogContext};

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
  quiet,
  root,
}: {
  tone?: "danger" | "info" | "working";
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
  /** Not urgent: listed in Jobs only, never opens the floating card. */
  quiet?: boolean;
  /** The app-wide cause itself: never hidden as a repeat of it. */
  root?: boolean;
}) {
  const { slot, cardSlot, close, cause, hidden } = useContext(ProblemContext);
  const inDialog = useContext(InDialogContext);
  const card = { title, text: children, actions, details };
  if (tone !== "info" && (slot || cardSlot) && !here && !inline && (!inDialog || global)) {
    const mark = tone === "working" ? <SparkleLoader size="sm" /> : quiet ? <Info size={16} className="ds-problemrow__icon" data-calm aria-hidden /> : <AlertCircle size={16} className="ds-problemrow__icon" aria-hidden />;
    const repeat = !root && !inDialog && !!cause && causeOf(details ?? (typeof children === "string" ? children : "")) === cause;
    if (repeat && hidden) hidden.current = true;
    const place = { style: { order: -priority }, "data-consequence": consequence || repeat ? "" : undefined };
    /* A sentence too long for its three lines in Jobs is read in full behind Details. */
    const long = typeof children === "string" && children.length > 140;
    return <>
      {slot && createPortal(
        <div className="ds-problemrow" data-calm={quiet || tone === "working" || undefined} {...place}>
          {mark}
          <div className="ds-problemrow__body">
            {title && <span className="ds-problemrow__title">{title}</span>}
            {children && <div className="ds-problemrow__text">{children}</div>}
          </div>
          <ProblemWays title={title} details={details} icon={mark} actions={actions}>{long ? children : undefined}</ProblemWays>
        </div>,
        slot,
      )}
      {cardSlot && !(quiet && slot) && createPortal(<div className="ds-problemcard" {...place}><ProblemCard root {...card} tone={tone === "working" ? "working" : "failed"} onDismiss={close} dismissLabel="Close" /></div>, cardSlot)}
    </>;
  }
  return <ProblemCard root={root} {...card} tone={tone === "danger" ? "failed" : tone === "working" ? "working" : "needs"} role={tone === "danger" ? "alert" : "note"} className="ds-notice" />;
}

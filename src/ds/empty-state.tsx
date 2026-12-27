/* EmptyState: nothing here yet. One title, one sentence, one action. Never a Notice. */
import {useContext,type ReactNode} from "react";
import {AmbientReel,reelContext} from "./components";

export function EmptyState({ icon, title, text, action, stage, plain }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode; /** No loop behind it: a calm empty area such as "No runs yet". */ plain?: boolean; /** The only content of a whole area: centered in it, calm, without a card. */ stage?: boolean }) {
  const reel = useContext(reelContext);
  const clip = stage && !plain ? reel : undefined;
  return (
    <div className={stage ? "ds-empty ds-empty--stage" : "ds-empty"} data-reel={clip ? "" : undefined}>
      <AmbientReel src={clip} />
      {icon && <span className="ds-empty__icon">{icon}</span>}
      <span className="ds-empty__title">{title}</span>
      {text && <span className="ds-empty__text">{text}</span>}
      {action}
    </div>
  );
}

// The screen for an address that cannot show its tool yet: one sentence and one way on. While no ComfyUI is
// connected, "look in Models" leads nowhere, so the way on is the same setup button every tool has (ImageSetupStep).
import {Button, EmptyState} from "../ds";
import {SetupEmpty} from "./ImageSetupStep";

export function RecoveryScreen({title, text, next, noEngine, viewer, admin, canQueue, onConnect}: {
  title: string;
  text?: string;
  next?: {href: string; label: string};
  /** No ComfyUI is connected to this computer's workspace. */
  noEngine: boolean;
  viewer: boolean;
  admin: boolean;
  canQueue: boolean;
  onConnect: () => void;
}) {
  if (noEngine && next?.href === "#catalogue") return <SetupEmpty stage viewer={viewer} admin={admin} canQueue={canQueue} onConnect={onConnect} then="This tool opens here afterwards."/>;
  return <EmptyState stage title={title} text={text} action={next ? <Button variant="secondary" onClick={() => { location.hash = next.href; }}>{next.label}</Button> : undefined}/>;
}

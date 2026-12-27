// Generate's place (tool-step.ts): Generate, or the one next step on the same big button with at most one sentence.
import type {ReactNode} from "react";
import {GenerateButton, Meta, Notice} from "../ds";
import {FieldNote} from "../ds/field-note";
import {ProblemDetails} from "../ds/problem-details";
import {InstallLine} from "./InstallProgress";
import type {StepAction, ToolStep} from "./tool-step";

export function ToolStepSlot({progress, step, generate, notice, onAction, busy, failure, extra}: {
  step: ToolStep;
  generate: ReactNode;
  /** The measured share (0 to 1) of the running download. */
  progress?: number;
  /** The install's card, for `install-notice`. */
  notice?: ReactNode;
  onAction: (action: StepAction) => void;
  busy?: boolean;
  /** Why the last press on this button did not work. */
  failure?: string;
  /** Under the sentence: the model's terms before an install. */
  extra?: ReactNode;
}) {
  if (step.kind === "ready") return <>{generate}</>;
  if (step.kind === "install-notice") return <>{notice}</>;
  if (step.kind === "locked") return <Notice here tone="info" title={step.title}>{step.text}</Notice>;
  /* A download says one line; no grey button that cannot be pressed beside it. */
  if (step.kind === "wait") return <div className="cf-form">
    {step.line ? <InstallLine line={step.line} progress={progress}/> : <><GenerateButton busy disabled label={step.label}/><Meta>{step.text}</Meta></>}
  </div>;
  return <div className="cf-form">
    <GenerateButton busy={busy} disabled={busy} label={step.label} onClick={() => onAction(step.action)}/>
    <Meta>{step.text}</Meta>
    {extra}
    {failure && <FieldNote>{failure}</FieldNote>}
    {step.details && <ProblemDetails title={step.label} details={step.details}>{step.text}</ProblemDetails>}
  </div>;
}

/** Puts the person at the field a press is missing. */
export function showField(field: string) {
  requestAnimationFrame(() => {
    const box = document.querySelector<HTMLElement>(`[data-need="${field}"]`);
    box?.scrollIntoView({block: "center", behavior: "smooth"});
    box?.querySelector<HTMLElement>("textarea, input:not([type=file]), button, input")?.focus({preventScroll: true});
  });
}

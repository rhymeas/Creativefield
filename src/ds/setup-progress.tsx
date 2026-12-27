// A long setup of known steps (rule 13): the whole in one bar, the working step with its own, finished ones ticked.
import {Progress} from "./components";

export type SetupProgressStep = {id: string; label: string; state: "pending" | "active" | "done" | "failed";
  /** Percent of the working step, only where its size is measured. */ value?: number;
  /** What it does now, with real numbers. */ detail?: string};

export function SetupProgress({label, value, detail, steps}: {label: string; value: number; detail?: string; steps: SetupProgressStep[]}) {
  return <div className="ds-setup">
    <Progress label={label} value={value} detail={detail}/>
    <ol className="ds-setup__steps">
      {steps.map(step => <li key={step.id} data-state={step.state} aria-current={step.state === "active" ? "step" : undefined}>
        {step.state === "active" ? <Progress label={step.label} value={step.value ?? null} detail={step.detail}/>
          : <><span aria-hidden="true">{step.state === "done" ? "✓" : ""}</span>{step.label}{step.state === "failed" ? ": did not finish" : ""}</>}
      </li>)}
    </ol>
  </div>;
}

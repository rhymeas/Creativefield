/*
 * The one list of facts every result view shows about the run that made it: model, quality,
 * format, length, seed, render time and where it ran. The project feed, the asset full view and
 * the Library viewer all call this, so a fact added here appears everywhere at once.
 */
import type {Run} from "./api";
import {runLocation} from "./job-queue";
import {renderTime} from "./RunDevelop";
import {EXACT_COLOUR_CAPABILITY} from "../workflow/exact-colour";

export type RunFact = {label: string; value: string};

/**
 * `latest` is the freshest copy of the run (the polled list row): state and times come from it,
 * because a detail fetched while the run was still rendering would otherwise hide the render time
 * for good. `detail` adds the invocation (controls) when it was loaded separately.
 */
function saidOf(run: Run): string | undefined {
  const lines = (run.invocation as {said?: {lines?: unknown}} | undefined)?.said?.lines;
  return Array.isArray(lines) && lines.length ? lines.join(" ") : undefined;
}

export function runFacts(latest: Run, options: {model: string; detail?: Run; /** Unknown (undefined) leaves "Ran on" out instead of guessing. */ cloud?: boolean}): RunFact[] {
  const controls = (options.detail?.invocation ?? latest.invocation)?.controls ?? {};
  const out = (options.detail ?? latest).outputs?.[0] ?? latest.outputs?.[0];
  const outWidth = typeof out?.width === "number" && out.width > 0 ? out.width : undefined;
  const outHeight = typeof out?.height === "number" && out.height > 0 ? out.height : undefined;
  const outMp = outWidth && outHeight ? Math.round((outWidth * outHeight) / 1e5) / 10 : undefined;
  const took = renderTime(latest);
  return [
    {label: "Model", value: options.model},
    ...(outWidth && outHeight
      ? [{label: "Resolution", value: `${outWidth} × ${outHeight} (${outMp} MP)`}]
      : typeof controls.width === "number" && typeof controls.height === "number"
        ? [{label: "Quality", value: `${controls.width} × ${controls.height}`}]
        : controls.megapixels !== undefined
          ? [{label: "Quality", value: `${controls.megapixels} MP`}]
          : controls.resolution !== undefined
            ? [{label: "Quality", value: String(controls.resolution)}]
            : []),
    ...(controls.aspect_ratio !== undefined ? [{label: "Format", value: String(controls.aspect_ratio).replace(/ \(.*\)$/, "")}] : []),
    ...(controls.length !== undefined ? [{label: "Length", value: `${controls.length} s`}] : []),
    ...(controls.seed !== undefined ? [{label: "Seed", value: String(controls.seed)}] : []),
    // What the prompt interpreter added after the user's words (; server/prompt-interpreter.ts).
    ...(saidOf(options.detail ?? latest) ? [{label: "For the model", value: saidOf(options.detail ?? latest)!}] : []),
    ...(took ? [{label: "Render time", value: took}] : []),
    ...(options.cloud !== undefined ? [{label: "Ran on", value: latest.capability_id === EXACT_COLOUR_CAPABILITY ? "CreativeField" : runLocation(latest.transport, options.cloud)}] : []),
  ];
}

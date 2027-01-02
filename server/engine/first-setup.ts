// After "Set it up for me": start the new engine, connect it as this computer's ComfyUI and download the starter
// packs the person picked (masterplan step 5.3: Pictures, Video, or Later = none), so the first session ends on a
// picture instead of an empty studio (first-user walkthrough 2026-12-10, finding 1).
// Runs on the server, so closing the dialog never stops it.
//
//   state        event                                   next
//   (none)       chain runs                              starting
//   starting     the engine answers (started if needed)  connecting
//   starting     no answer within 3 minutes              failed (stall rule; Try again runs the chain again)
//   connecting   worker saved and read; no packs chosen  done (Later: the engine only)
//   connecting   the first tool to fetch is found        downloading {tool, workflow, left}
//   connecting   nothing to fetch (all there / no tool)  done {tool?}
//   downloading  that tool's install job ended (done)    downloading {next workflow, left - 1} | done {tool?}
//   downloading  the install job was stopped             done {tool?} (the person stopped it; the rest waits)
//   downloading  a restart waits for a running job       the same step; its limit is setup-film-studio.ts's
//   downloading  still running at that limit             the next tool; at the end one entry says to restart
//   downloading  the install job failed                  failed (its plain reason; Try again resumes the files)
//   downloading  the last tool is there, the card can run   downloading {Film Studio, left 0} -> done (also when it
//                a film model and Film Studio is missing    fails: setup-film-studio.ts)
//   any step     an error                                failed
//   (app closed) app start with a queue on disk          starting (resumeFirstSetup; at most 3 starts, then given up)
//
// The same chain brings the packs to a ComfyUI the person already had (tool-routes.ts): `worker` is given, and only
// the packs' downloads run. What was chosen is kept in setup-queue.ts until the last tool is there or Stop.
// Packs are fetched one tool after another through the one install job (model-install.ts beginInstall); each tool
// waits its turn (install-queue.ts) and reads again what is missing. `tool` is the picture tool the dialog opens (the pictures pack's lead tool).
import {STEADY_MS} from "../download-rate";
import {lifeOf, untilAnswers} from "./alive";
import {noteInstall} from "../telemetry";
import type {Pool} from "pg";
import type {CapabilityBundle} from "../../src/capabilities/types";
import {launchInstall, rememberInstall, savedInstall, type ComfyInstall} from "../comfy-install";
import {newId} from "../crypto";
import {beginInstall, installJob, installPlan, LOOPBACK_HOSTS, noteFailedInstall, settleInstalls, toolNodes, type InstallJob} from "../model-install";
import {probeWorker} from "../workers";
import {pickTier, scanHardware} from "./hardware";
import type {EngineState, EngineStep} from "./install";
import {loadModelCatalog} from "./manifest";
import {forgetQueue, readQueue, writeQueue} from "./setup-queue";
import {filmFits, leadCandidates, packQueue, pickSlot, PICTURES_PACK, planQueue} from "./starter-packs";
import {addFilmStudio, beforeSetupRestart, findEditor, jobEnded, STILL_BUSY, STOPPED_BEFORE_RESTART} from "./setup-film-studio";
import {FILM_STUDIO} from "../film-studio-install";
import {noteSetupFiles} from "../install-coming";
import {inTurn, REMOVED_WORKER} from "../install-queue";
import {systemStats} from "../../scripts/comfy-system-stats.mjs";

export type SetupTimelineStep = {
  id: string;
  label: string;
  state: "pending" | "active" | "done" | "failed";
};

export type SetupTimelineView = {
  active: boolean;
  done: boolean;
  failed: boolean;
  phaseIndex: number;
  totalPhases: number;
  headline: string;
  sublabel?: string;
  tool?: string;
  reason?: string;
  steps: SetupTimelineStep[];
  bytesDone?: number;
  bytesTotal?: number;
  etaSeconds?: number;
  /** The whole setup, 0 to 100: steps weighted by their measured times, plus real bytes inside a step. */
  percent?: number;
  /** The running step's own share, only where its size is known. */
  stepPercent?: number;
  bytesWritten?: number;
  bytesPerSecond?: number;
  startedAt?: number;
  stepStartedAt?: number;
  /** Seconds left by the measured step times; absent while the running step is past its usual time. */
  secondsLeft?: number;
  slowDrive?: boolean;
};

/** Seconds each phase took on a measured install (RTX 4090 PC, 2026-12-26): their weight in the one bar. */
export const PHASE_SECONDS = [20, 40, 300, 60, 20, 400];

/** What is left by the same times: the rest of the running step and the later ones. Nothing is said once the
 *  running step has taken longer than usual and its share is not measured. A share counts only after STEADY_MS:
 *  the first seconds extrapolate to days. */
export function setupSecondsLeft(timeline: Pick<SetupTimelineView, "phaseIndex">, share: number, stepSeconds: number, tools = true) {
  const at = Math.max(0, timeline.phaseIndex - 1), weights = tools ? PHASE_SECONDS : PHASE_SECONDS.slice(0, -1), usual = weights[at] ?? 0;
  const later = weights.slice(at + 1).reduce((all, value) => all + value, 0);
  if (share > 0.05 && stepSeconds * 1000 >= STEADY_MS) return Math.round(later + stepSeconds * (1 - share) / share);
  return stepSeconds < usual ? Math.round(later + usual - stepSeconds) : undefined;
}

/** About what the package step writes (the engine's size on its drive, ENGINE_BYTES). */
const PACKAGE_STEP_BYTES = 15 * 1024 ** 3;
/** How far the package step is by what it has written: the longest step, whose announced files arrive in large lumps.
 *  Never full from this alone; undefined in the other steps and before anything is measured. */
export function writtenShare(timeline: Pick<SetupTimelineView, "steps" | "bytesWritten">) {
  if (!timeline.bytesWritten || timeline.steps.find(step => step.state === "active")?.id !== "packages") return undefined;
  return Math.min(0.95, timeline.bytesWritten / PACKAGE_STEP_BYTES);
}

/** Where the whole setup stands: finished phases by weight, plus the measured share of the running one. */
export function setupPercent(timeline: Pick<SetupTimelineView, "phaseIndex" | "done">, share = 0, tools = true) {
  if (timeline.done) return 100;
  const at = Math.max(0, timeline.phaseIndex - 1), sum = (list: number[]) => list.reduce((all, value) => all + value, 0);
  /* "Later": nothing to download, so the last phase has no weight. */
  const weights = tools ? PHASE_SECONDS : PHASE_SECONDS.slice(0, -1);
  return Math.min(99, Math.floor(100 * (sum(weights.slice(0, at)) + Math.min(1, Math.max(0, share)) * (weights[at] ?? 0)) / sum(weights)));
}

const TIMELINE_TEMPLATE: Array<{id: string; label: string}> = [
  {id: "engine", label: "Setting up the AI engine"},
  {id: "source", label: "Getting ComfyUI and add-ons"},
  {id: "packages", label: "Preparing your graphics card"},
  {id: "check", label: "Checking everything starts cleanly"},
  {id: "connect", label: "Connecting to your studio"},
  {id: "tools", label: "Downloading starter tools"},
];

const ENGINE_STEP_INDEX: Record<EngineStep, number> = {
  uv: 0,
  python: 0,
  source: 1,
  packages: 2,
  check: 3,
};

function makeSteps(doneCount: number, activeIndex?: number, failedIndex?: number): SetupTimelineStep[] {
  return TIMELINE_TEMPLATE.map((item, index) => ({
    ...item,
    state: failedIndex === index ? "failed" : activeIndex === index ? "active" : index < doneCount ? "done" : "pending",
  }));
}

/** Projects low-level engine installer state and post-install setup step into one calm, creator-friendly timeline. */
export function buildSetupTimeline(engine: EngineState, setup?: SetupStep): SetupTimelineView {
  const totalPhases = TIMELINE_TEMPLATE.length;

  if (engine.state === "idle") {
    return {
      active: false,
      done: false,
      failed: false,
      phaseIndex: 0,
      totalPhases,
      headline: "Ready to set up your studio",
      steps: makeSteps(0),
    };
  }

  if (engine.state === "installing") {
    const idx = ENGINE_STEP_INDEX[engine.step];
    return {
      active: true,
      done: false,
      failed: false,
      phaseIndex: idx + 1,
      totalPhases,
      headline: TIMELINE_TEMPLATE[idx].label,
      sublabel: engine.sublabel,
      steps: makeSteps(idx, idx),
      ...(engine.bytesDone !== undefined ? {bytesDone: engine.bytesDone} : {}),
      ...(engine.bytesTotal !== undefined ? {bytesTotal: engine.bytesTotal} : {}),
      ...(engine.etaSeconds !== undefined ? {etaSeconds: engine.etaSeconds} : {}),
      ...(engine.bytesWritten !== undefined ? {bytesWritten: engine.bytesWritten} : {}),
      ...(engine.bytesPerSecond !== undefined ? {bytesPerSecond: engine.bytesPerSecond} : {}),
      ...(engine.startedAt !== undefined ? {startedAt: engine.startedAt} : {}),
    };
  }

  if (engine.state === "failed") {
    const idx = ENGINE_STEP_INDEX[engine.step];
    return {
      active: false,
      done: false,
      failed: true,
      phaseIndex: idx + 1,
      totalPhases,
      headline: "Setup paused",
      reason: engine.reason,
      steps: makeSteps(idx, undefined, idx),
    };
  }

  // engine.state === "ready"
  if (!setup) {
    return {
      active: false,
      done: true,
      failed: false,
      phaseIndex: 4,
      totalPhases,
      headline: "Your AI engine is ready",
      steps: makeSteps(4),
    };
  }

  if (setup.step === "starting" || setup.step === "connecting") {
    return {
      active: true,
      done: false,
      failed: false,
      phaseIndex: 5,
      totalPhases,
      headline: "Connecting to your studio",
      ...("slow" in setup && setup.slow ? {sublabel: "Still loading. This can take a while."} : {}),
            steps: makeSteps(4, 4),
    };
  }

  if (setup.step === "downloading") {
    return {
      active: true,
      done: false,
      failed: false,
      phaseIndex: 6,
      totalPhases,
      headline: "Downloading starter tools",
      sublabel: setup.label ?? (setup.left > 0
        ? `${setup.left} more to go after this one.`
        : "Finishing your starter pack."),
      ...(setup.tool ? {tool: setup.tool} : {}),
      steps: makeSteps(5, 5),
    };
  }

  if (setup.step === "failed") {
    const failedIndex = setup.failedStep === "starting" || setup.failedStep === "connecting" ? 4 : 5;
    return {
      active: false,
      done: false,
      failed: true,
      phaseIndex: failedIndex + 1,
      totalPhases,
      headline: "Setup paused",
      reason: setup.reason,
      steps: makeSteps(failedIndex, undefined, failedIndex),
    };
  }

  return {
    active: false,
    done: true,
    failed: false,
    phaseIndex: 6,
    totalPhases,
    headline: "Your studio is ready",
    ...(setup.step === "done" && setup.tool ? {tool: setup.tool} : {}),
    steps: makeSteps(6),
  };
}

export type SetupStep =
  | {step: "starting" | "connecting"; /** Still loading after some minutes. */ slow?: boolean}
  | {step: "downloading"; tool?: string; workflow: string; left: number; /** Said instead of how many are left. */ label?: string}
  | {step: "done"; tool?: string}
  | {step: "failed"; reason: string; failedStep?: "starting" | "connecting" | "downloading"};
let current: SetupStep | undefined;
// At startup the interrupted model resumes before the pack queue can advance.
// Keep the original choice visible throughout that wait, including on a second
// worker that was discovered while the saved one was still starting.
let resumingWorker: string | undefined;
export function firstSetup(): SetupStep | undefined {
  if (current || !resumingWorker) return current;
  const job = installJob();
  if (job?.workerId === resumingWorker && (job.state === "installing" || job.state === "restarting")) {
    return {step: "downloading", workflow: job.capabilityId, left: job.after ?? 0, label: "Continuing your downloads."};
  }
  return {step: "starting"};
}

export function beginSetupResume() {
  const queue = readQueue();
  if (!queue || queue.engine || queue.starts >= MAX_QUEUE_STARTS || !queue.workerId) return;
  resumingWorker = queue.workerId;
  chooseStarterPacks(queue.packs);
  return () => { resumingWorker = undefined; };
}

/** The packs picked in the dialog; until someone picks, the pictures pack (the behaviour before the choice). */
let chosen: string[] = [PICTURES_PACK];
export function chooseStarterPacks(ids: string[]) { chosen = [...new Set(ids)]; }
export const chosenStarterPacks = () => chosen;

/** The parts that touch the computer, swappable in tests. */
const LIVE = {
  answers: async (origin: string) => {
    try { return (await systemStats(origin, url => fetch(url, {signal: AbortSignal.timeout(2000)}))).ok; } catch { return false; }
  },
  launch: launchInstall, remember: rememberInstall, probe: probeWorker, begin: beginInstall, job: installJob,
  save: writeQueue, forget: forgetQueue, editor: findEditor, failed: noteFailedInstall, settle: settleInstalls,
  /** The ComfyUI was removed in the app since the chain read it. */
  removed: async (pool: Pool, workerId: string) => !(await pool.query("SELECT id FROM workers WHERE id=$1", [workerId])).rows.length,
  tier: async () => pickTier(await scanHardware(), loadModelCatalog()) as string,
  pause: (ms: number) => new Promise(resolve => setTimeout(resolve, ms)),
};
export type SetupParts = typeof LIVE & {/** Signs of life of the program that was started. */ life?: typeof lifeOf; now?: () => number};

/** How often a start that was given up is looked at again: an engine that answers late goes on by itself. */
const LATE_LOOK_MS = 10_000;
/** The picture tool of the "pictures" starter pack for this computer's tier, e.g. FLUX.2 Klein on a 16 GB card. */
export function starterPicture(tier: string, catalog = loadModelCatalog()): string | undefined {
  return starterPictures(tier, catalog)[0];
}

/** Text-to-picture candidates, best first: this tier's pick, then the picks of the smaller tiers (they fit too). */
export function starterPictures(tier: string, catalog = loadModelCatalog()): string[] {
  return leadCandidates(PICTURES_PACK, tier, catalog);
}

let run = 0;
export async function continueFirstSetup(input: {pool: Pool; catalogue: CapabilityBundle[]; workspaceId: string; origin: string; install?: ComfyInstall; packs?: string[];
  /** A ComfyUI that is already connected. */ worker?: {id: string; origin: string}; /** The drive picked for the files. */ drive?: string;
  /** App starts this queue already took (resumeFirstSetup). */ starts?: number; log: (line: string) => void; onUpdate?: () => void}, parts: SetupParts = LIVE) {
  const {pool, catalogue, workspaceId, origin, install, log, onUpdate} = input;
  if (current && current.step !== "done" && current.step !== "failed") return;
  const mine = ++run;
  const setStep = (next: SetupStep) => {
    current = next;
    if (next.step === "done" || next.step === "failed") noteSetupFiles("", []);
    onUpdate?.();
  };
  let at: "start" | "connect" | "download" = "start";
  let stage: "starting" | "connecting" | "downloading" = "starting";
  try {
    if (!install && !input.worker) throw new Error("Some installed files are missing. Try again.");
    setStep({step: "starting"});
    if (!await parts.answers(origin)) {
      const launched = install ? parts.launch(install, origin) : undefined;
      const end = await untilAnswers({answers: () => parts.answers(origin), life: (parts.life ?? lifeOf)(launched?.child, launched?.logFile), pause: parts.pause, now: parts.now,
        onSlow: () => setStep({step: "starting", slow: true})});
      if (mine !== run) return;
      if (end !== "answers") throw new Error(input.worker ? "ComfyUI is not answering. Start it; the downloads continue the next time CreativeField opens."
        : end === "dead" ? "CreativeField's engine closed while starting. Try again; if it happens again, restart the computer."
        : "CreativeField's engine stopped responding while starting. Try again; if it happens again, restart the computer.");
    }
    if (install) await parts.remember(origin, install);
    noteInstall("start"); at = "connect";
    stage = "connecting";
    setStep({step: "connecting"});
    let worker = input.worker ?? (await pool.query("SELECT * FROM workers WHERE workspace_id=$1 AND origin=$2", [workspaceId, origin])).rows[0];
    if (!worker) worker = (await pool.query("INSERT INTO workers(id,workspace_id,name,origin,kind,api_prefix) VALUES($1,$2,$3,$4,'local','/api') RETURNING *", [newId(), workspaceId, "This computer", origin])).rows[0];
    const packs = input.packs ?? chosen;
    if (!packs.length) {
      /* Read once, so the dialog sees it running; without it, "installed but not running" greeted the person whose
         setup had just finished (2026-12-22). */
      await parts.probe(pool, catalogue, worker);
      parts.forget();
      setStep({step: "done"}); log("== first setup: no starter pack chosen (Later)"); return;
    }
    parts.save({workerId: worker.id, packs, ...(input.drive ? {drive: input.drive} : {}), starts: input.starts ?? 0});
    /* Another ComfyUI on this computer may already have a file: it is linked, not downloaded (local-copy.ts). */
    const siblings = input.worker ? (await pool.query("SELECT origin FROM workers WHERE workspace_id=$1 AND id<>$2 AND kind<>'cloud'", [workspaceId, worker.id])).rows
      .map(row => String(row.origin)).filter(other => other !== origin && LOOPBACK_HOSTS.has(new URL(other).hostname)) : [];
    noteInstall("connect"); at = "download";
    const tier = await parts.tier(), slots = packQueue(tier, packs, loadModelCatalog());
    /* Every pack brings the Film Studio on a card that can run its film model; it counts as one more to come only while
       it is missing. A ComfyUI that cannot be looked at is left to the step itself, which says why and never fails the
       setup. */
    const editor = slots.length && filmFits(tier, loadModelCatalog()) ? await parts.editor(origin).catch(() => undefined) : "there", film = editor !== "there";
    const more = Number(film);
    if (mine !== run) return;
    const taken = new Set<string>();
    let tool: string | undefined, stopped = false;
    /* A finished tool's job may have something to tell (slim-build.ts): said in the steps that follow. */
    let note: string | undefined;
    /* Installs that could not restart ComfyUI because a picture or video was still being made: the tools go on, and a
       later restart that goes through loads them all. */
    let unloaded: string[] = [];
    const afterRestart = (capabilityId: string, job: InstallJob) => {
      if (job.state === "restart" && job.error === STILL_BUSY) unloaded.push(capabilityId);
      else if (job.state === "done" && job.items?.some(item => item.kind === "node")) unloaded = [];
    };
    const said = () => [unloaded.length ? STILL_BUSY : undefined, note].filter(Boolean);
    for (const [index, slot] of slots.entries()) {
      /* Read again before each tool: the previous job may have added files or node packs this one shares. */
      const inventory = await parts.probe(pool, catalogue, worker);
      /* Only a tool whose every missing file has a download address: a tool that downloads gigabytes and still
         cannot run is worse than none (tiers A/B lacked two FLUX.2 Klein sources on 2026-12-10). */
      const plan = (id: string) => { const bundle = catalogue.find(found => found.manifest.id === id); return bundle && {bundle, plan: installPlan(bundle, inventory)}; };
      const usable = (found: string) => !!plan(found) && !plan(found)!.plan.manual.length;
      /* Every tool screen knows what this queue still brings, and offers no second Install for it. */
      noteSetupFiles(worker.id, planQueue(tier, packs, loadModelCatalog(), found => usable(found) ? plan(found)!.plan.items : undefined).items);
      const id = pickSlot(slot, taken, usable);
      if (!id) { log(`== first setup: no tool of ${slot.candidates.join(", ")} can be downloaded for this computer`); continue; }
      taken.add(id);
      if (slot.opens) tool = id;
      const {bundle, plan: needs} = plan(id)!;
      if (!needs.items.length) continue;
      stage = "downloading";
      setStep({step: "downloading", ...(tool ? {tool} : {}), workflow: id, left: slots.length - index - 1 + more, ...(said().length ? {label: said().join(" ")} : {})});
      log(`== first setup: ${id}, ${(needs.bytes / 1e9).toFixed(1)} GB`);
      /* A tool's own Install may be running: this one waits its turn, then fetches what is still missing. */
      const job = await inTurn({capabilityId: id, workerId: worker.id, title: bundle.manifest.title, items: needs.items}, async turn => {
        if (await parts.removed?.(pool, worker.id)) throw new Error(REMOVED_WORKER);
        const fresh = installPlan(bundle, await parts.probe(pool, catalogue, worker));
        if (mine !== run || !fresh.items.length) return undefined;
        return parts.begin({capabilityId: id, workerId: worker.id, title: bundle.manifest.title, origin, items: fresh.items, siblings, drive: input.drive, after: slots.length - index - 1 + more, nodes: toolNodes(bundle), turn,
          beforeRestart: (signal, held) => beforeSetupRestart(origin, signal, held)});
      });
      if (mine !== run) return;
      if (!job) continue;
      if (!await jobEnded(job, parts, () => mine !== run)) return;
      if (job.notice) { note = job.notice; log(`== first setup: ${id}: ${note}`); }
      /* Stop during the wait before a restart leaves the job at "restart ComfyUI": it is a stop, not a failure. */
      if (job.state === "stopped" || job.error === STOPPED_BEFORE_RESTART) { log("== first setup: the download was stopped; the rest waits"); stopped = true; break; }
      afterRestart(id, job);
      if (job.state === "failed" || job.state === "restart" && job.error !== STILL_BUSY) throw new Error(job.error ?? "A download did not finish. Try again.");
    }
    if (film && !stopped) {
      const added = await addFilmStudio({pool, workerId: worker.id, origin, parts, replaced: () => mine !== run, log,
        starting: () => { stage = "downloading"; setStep({step: "downloading", ...(tool ? {tool} : {}), workflow: FILM_STUDIO, left: 0, label: ["Adding the Film Studio.", ...said()].join(" ")}); }});
      if (mine !== run) return;
      if (added) afterRestart(FILM_STUDIO, added);
    }
    /* Said once: of the installs that wait for the restart, only the last stays listed in Jobs. */
    if (unloaded.length) {
      parts.settle(entry => entry.state === "restart" && entry.error === STILL_BUSY && entry.workerId === worker.id && entry.capabilityId !== unloaded.at(-1));
      log(`== first setup: ${STILL_BUSY}`);
    }
    parts.forget();
    noteInstall("download");
    setStep({step: "done", ...(tool ? {tool} : {})});
  } catch (error) {
    if (mine !== run) return;
    noteInstall(at, error);
    setStep({step: "failed", reason: (error as Error).message, failedStep: stage});
    log(`== first setup failed: ${(error as Error).message}`);
    /* Given up, but it may still come: then the setup goes on without a press. */
    if (stage === "starting" && !input.worker) {
      const look = setInterval(() => void parts.answers(origin).then(up => {
        if (mine !== run) return clearInterval(look);
        if (!up) return;
        clearInterval(look);
        void continueFirstSetup(input, parts);
      }), LATE_LOOK_MS);
      look.unref?.();
    }
  }
}

/** Starts a queue may take before it is given up (server/install-resume.ts has the same rule for one tool). */
const MAX_QUEUE_STARTS = 3;

/** At the app start: goes on with the starter packs that were still downloading when the app closed. */
export async function resumeFirstSetup(input: {pool: Pool; catalogue: CapabilityBundle[]; log: (line: string) => void; onUpdate?: () => void}, parts: SetupParts = LIVE, read = readQueue): Promise<boolean> {
  const {pool, catalogue, log, onUpdate} = input, queue = read();
  /* The engine itself first (routes.ts resumeEngineSetup). */
  if (!queue || queue.engine) return false;
  const worker = (await pool.query("SELECT * FROM workers WHERE id=$1", [queue.workerId])).rows[0];
  if (queue.starts >= MAX_QUEUE_STARTS || !worker) {
    parts.forget();
    log(`== starter downloads not continued: ${worker ? `given up after ${queue.starts} starts` : "their ComfyUI no longer exists"}`);
    return false;
  }
  /* The tool that was in flight continues first (install-resume.ts). Stopped by the person: the rest stops too. */
  const inFlight = parts.job();
  while (["installing", "restarting"].includes(parts.job()?.state ?? "")) await parts.pause(3000);
  if (inFlight?.state === "stopped") { parts.forget(); return false; }
  await continueFirstSetup({pool, catalogue, log, onUpdate, workspaceId: worker.workspace_id, origin: worker.origin, worker, install: savedInstall(worker.origin)?.install, packs: queue.packs, drive: queue.drive, starts: queue.starts + 1}, parts);
  return true;
}

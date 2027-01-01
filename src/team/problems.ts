import {ownEngine, SETUP_FAILED, setupRunning} from "./setup-running";
import {RESTARTING, restartingByApp} from "./tool-gap";
import { causeOf } from "../ds/problems";
import type { Readiness, Requirement } from "../capabilities/types";
import type { Worker } from "./api";

/**
 * One place that turns a technical failure into everyday words, the one action that clears it,
 * and the raw text kept for support behind "Details" (rule 36, rule 39).
 *
 * Nothing here prints a code in the sentence a person reads: `object_info:request_failed` is a
 * fact for support, so it travels in `details` and the screen shows it only when asked.
 */

/** The one action that clears a problem. A screen turns it into a button carrying this label. */
export type FixKind = "install" | "start-comfy" | "connect-comfy" | "cloud-sign-in" | "check-again" | "open-settings" | "open-models" | "run-local" | "retry";
export type ProblemFix = { kind: FixKind; label: string };
export type PlainProblem = {
  title: string;
  /** What happened, in everyday words. Never a code, a colon-joined identifier or a stack fragment. */
  text: string;
  fix: ProblemFix;
  /** The technical text, for support. Shown only behind "Details". */
  details?: string;
  /** Not a failure (the person stopped it): show it calmly, never as a problem. */
  calm?: true;
};
/** The place that changes what the person needs, named in this mode's words ("Settings" or "Team settings"). */
export type ProblemContext = { address?: string; settings?: string };

const FIX_LABELS: Record<FixKind, string> = {
  install: "Install",
  "start-comfy": "Start ComfyUI",
  "connect-comfy": "Set up CreativeField",
  "cloud-sign-in": "Sign in with your Comfy key",
  "check-again": "Check again",
  "open-settings": "Open worker settings",
  "open-models": "Open Models",
  "run-local": "Run on this computer",
  retry: "Try again",
};
export const fixFor = (kind: FixKind): ProblemFix => ({ kind, label: FIX_LABELS[kind] });

/* A file's full path on the ComfyUI or app computer: a Windows drive or share, or a Unix system folder. A folder name
   may hold up to two more capitalised words ("Program Files (x86)"), so the words after a path are never taken for part of it. */
const FOLDER = String.raw`[^\\/:*?"'<>|\s]+(?: [A-Z0-9(][^\\/:*?"'<>|\s]*){0,2}[\\/]+`;
/* A person's own folders may be named in any words ("jane doe\my models"): between backslashes, and right after the
   user folder, every folder is cut. A word ending a file name or a sentence is never taken for part of a name. */
const WORD = String.raw`[^\\/:*?"'<>|\s]+`;
const SPACED = String.raw`(?:(?![^\\/\s]*(?:\.\w{1,5}|[,;.]) )${WORD} ){0,4}${WORD}`;
const USER = String.raw`(?:(?<=[\\/](?:Users|home)[\\/]+)(?:${SPACED}[\\/]+){1,2}|(?<=[\\/](?:Users|home)[\\/]+)${WORD}(?: [a-z]+)?(?=$|["',;:\n)]))?`;
const PATH = String.raw`(?:\b[A-Za-z]:[\\/]+|\\\\|(?<![\w.:/])/(?:home|Users|mnt|media|opt|var|tmp|srv|root|usr|data|workspace|app)/)(?:(?:Users|home)[\\/]+)?${USER}(?:${FOLDER}|${SPACED}\\+)*`;
/* What looks like a key or a token: a named value, a sign-in header, a password in an address, the known key shapes,
   and any long run of letters and digits. */
const SECRETS: [RegExp, string][] = [
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{6,}/gi, "$1 [hidden]"],
  [/((?:api[_-]?key|access[_-]?key|secret|token|passw(?:or)?d|authorization|signature)["']?\s*[:=]\s*["']?)(?!(?:Bearer|Basic)\b|\[hidden\])[^\s"',;&}\]]+/gi, "$1[hidden]"],
  [/(:\/\/)[^\s/@]+:[^\s/@]+@/g, "$1[hidden]@"],
  [/\b(?:sk-|sk_|hf_|rpa_|gh[pousr]_|github_pat_|xox[abprs]-|AIza|comfyui-)[\w-]{8,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[hidden]"],
  [/\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{32,}\b(?!\.[A-Za-z])/g, "[hidden]"],
];
const hideSecrets = (text: string) => SECRETS.reduce((said, [found, shown]) => said.replace(found, shown), text);
/** The same text with every full path cut to its file name and every key hidden: what "Details" shows. */
export const shortPaths = (text: string) => hideSecrets(text.replace(new RegExp(PATH, "g"), ""));

/** A code, a file position, a stack frame or a runtime error name: never something to show in a sentence. */
export function looksTechnical(text: string): boolean {
  return /(?:^|[\s(])[a-z_]+\/[a-z_]+:[a-z_]+/i.test(text)
    || /(?:^|[\s(])[a-z_]+:[a-z_]+(?=$|[\s,.;)])/.test(text)
    || /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|ENOSPC|EACCES|EPIPE|EAI_AGAIN)\b/.test(text)
    || /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|ApiError)\b/.test(text)
    || /Request failed \(\d{3}\)/.test(text)
    || /(?:^|\s)at\s+\S+\s+\([^)]*:\d+:\d+\)/.test(text)
    || /(?:^|\s)at\s+\S+:\d+:\d+/.test(text)
    || /\bstack\b/i.test(text)
    || /\bWorker failed\b|\bWorker:|\bSDK\b|\bCUDA\b/.test(text)
    || new RegExp(PATH).test(text);
}

type LibraryCode = "request_failed" | "invalid_response";
type LibraryIssue = { scope: string; code: LibraryCode; folder?: string };

/** `object_info:request_failed`, `models:request_failed`, `models/loras:invalid_response`. */
function parseIssue(issue: string): LibraryIssue | null {
  const at = issue.lastIndexOf(":");
  if (at <= 0) return null;
  const scope = issue.slice(0, at).trim(), code = issue.slice(at + 1).trim();
  if (code !== "request_failed" && code !== "invalid_response") return null;
  return { scope, code, folder: scope.startsWith("models/") ? scope.slice("models/".length) : undefined };
}

const at = (context: ProblemContext) => context.address ? ` at ${context.address}` : "";

function notAnswering(context: ProblemContext, details: string): PlainProblem {
  return { title: "ComfyUI isn't answering", text: `ComfyUI isn't answering${at(context)}. It may not be running.`, fix: fixFor("start-comfy"), details };
}
function wrongServer(context: ProblemContext, details: string): PlainProblem {
  return { title: "Something else is answering", text: `Something else is answering${at(context)}, not ComfyUI. Check the address in ${context.settings ?? "Settings"}.`, fix: fixFor("open-settings"), details };
}

/**
 * The problem behind a failed read of ComfyUI's models and node list. Several failed folders that
 * have one cause become one message (rule 36), because they are one problem the person has.
 */
export function libraryProblem(issues: string[], context: ProblemContext = {}): PlainProblem | null {
  const parsed = issues.map(parseIssue).filter((issue): issue is LibraryIssue => !!issue);
  const details = issues.join("\n");
  if (!parsed.length) return issues.length ? plainProblem(issues.join(" "), context) : null;
  if (parsed.some(issue => !issue.folder && issue.code === "request_failed")) return notAnswering(context, details);
  if (parsed.some(issue => !issue.folder && issue.code === "invalid_response")) return wrongServer(context, details);
  const folders = [...new Set(parsed.map(issue => issue.folder).filter((folder): folder is string => !!folder))];
  if (!folders.length) return parsed[0].code === "invalid_response" ? wrongServer(context, details) : notAnswering(context, details);
  const named = folders.length === 1 ? `the ${folders[0]} folder` : `${folders.length} folders (${folders.slice(0, 3).join(", ")})`;
  return { title: "Some model folders couldn't be read", text: `ComfyUI couldn't list ${named}. Every other model is still there.`, fix: fixFor("check-again"), details };
}

/** One folder the library could not list, said without its code. */
export function folderProblem(folder: string, code: LibraryCode): string {
  return code === "invalid_response" ? `The ${folder} folder answered with something that isn't a file list.` : `The ${folder} folder didn't answer.`;
}

/** A message that is already a sentence a person wrote for a person: it is shown as it is. */
export function plainAlready(text: string): boolean {
  return text.length > 12 && /^[A-Z]/.test(text) && /[.!]$/.test(text) && !looksTechnical(text);
}

/**
 * Any failed request or worker message, in everyday words. Every answer carries one action; an
 * unknown message keeps its own text for support and offers "Try again".
 */
export function plainProblem(raw: string, context: ProblemContext = {}): PlainProblem {
  const text = hideSecrets((raw ?? "").trim());
  const details = shortPaths(text) || "No detail was reported.";
  /* Words written for a person ("Choose a project with creator access to save a crop.") are not
     rewritten: the map exists for codes and runtime messages, not for our own sentences. */
  if (/^(?:The (?:run|job|test picture|render) was (?:stopped|cancell?ed)(?: by you)?|Cancell?ed(?: by (?:you|the user))?|Interrupted by (?:you|the user)|AbortError\b.*)\.?$/i.test(text)) {
    return { title: "Stopped", text: "You stopped this. Nothing is wrong.", fix: fixFor("retry"), calm: true };
  }
  /* The app's own reason with the worker's words behind it ("... Worker: ..."): the reason is the sentence. */
  const own = text.split(/\s+Worker:\s/);
  if (own.length > 1 && plainAlready(own[0])) return { title: "", text: own[0], fix: fixFor("retry"), details };
  /* A worker's memory error reads like a sentence, so it is caught before plain sentences pass through. */
  if (/out of memory|OutOfMemoryError|Allocation on device/i.test(text) && (!plainAlready(text) || /CUDA|HIP|MPS|GiB|MiB|OutOfMemoryError/.test(text))) {
    return { title: "The graphics memory ran full", text: "This needs more graphics memory than is free. Choose a smaller size or a shorter clip, then try again.", fix: fixFor("retry"), details };
  }
  /* The app's own two causes read like sentences or codes, so they are caught before plain sentences pass through. */
  const cause = causeOf(text);
  if (cause === "server") return { title: "CreativeField is not answering", text: "It reconnects by itself. Nothing was started twice.", fix: fixFor("retry"), details };
  if (cause === "session") return { title: "You were signed out", text: "Sign in again to go on. Your words and pictures are kept.", fix: fixFor("retry"), details };
  const gone = missingFile(text, details);
  if (gone) return gone;
  if (plainAlready(text)) return { title: "", text, fix: fixFor("retry") };
  if (/outcome is being reconciled|unknown SDK submission|SDK submission (?:has no external job id|could not be confirmed)/i.test(text)) {
    return { title: "Comfy Cloud did not confirm this run", text: "Comfy Cloud did not confirm this run, so it may or may not have been rendered. It is not sent again by itself; try again if you still need it.", fix: fixFor("retry"), details };
  }
  if (/SDK proxy rejected/i.test(text)) {
    return { title: "Comfy Cloud did not accept this run", text: "Comfy Cloud did not accept this run. Open its tool, check the files and settings, then run it again.", fix: fixFor("retry"), details };
  }
  if (/upload failed/i.test(text)) {
    return { title: "A file did not arrive", text: "A start file could not be sent to the worker. Check that ComfyUI is running, then try again.", fix: fixFor("check-again"), details };
  }
  if (/ComfyUI (?:was )?restart|restarted (?:during|while)|lost the job|stopped by a restart/i.test(text)) {
    return { title: "ComfyUI restarted during this run", text: "The run was lost when ComfyUI restarted. Your settings are kept, so try again.", fix: fixFor("retry"), details };
  }
  if (/^413\b|\(413\)|payload too large|(?:file|image|video|picture|upload) (?:is )?too large|request entity too large|LIMIT_FILE_SIZE/i.test(text)) {
    return { title: "That file is too big", text: "Choose a smaller file, or a shorter clip, and try again.", fix: fixFor("retry"), details };
  }
  if (/^415\b|\(415\)|unsupported media type|unsupported (?:file|image|video|audio) (?:type|format)|does not match the input/i.test(text)) {
    return { title: "That kind of file does not work here", text: "Choose a different file, for example a PNG or JPG picture or an MP4 video.", fix: fixFor("retry"), details };
  }
  const issue = parseIssue(text);
  if (issue) return libraryProblem([text], context) ?? notAnswering(context, details);
  if (/ECONNREFUSED|refused the connection/i.test(text)) return notAnswering(context, details);
  if (/ENOTFOUND|EAI_AGAIN|host name did not resolve|name or service not known/i.test(text)) {
    return { title: "That address doesn't exist", text: `Nothing answers${at(context)}. Check the address in ${context.settings ?? "Settings"}.`, fix: fixFor("open-settings"), details };
  }
  if (/ETIMEDOUT|timed out|timeout|did not answer in time|took too long/i.test(text)) {
    return { title: "That took too long", text: "The request didn't finish in time. Try again in a moment.", fix: fixFor("retry"), details };
  }
  if (/ECONNRESET|socket hang up|connection (?:was )?(?:closed|reset)/i.test(text)) {
    return { title: "The connection dropped", text: "ComfyUI closed the connection before it answered. Try again.", fix: fixFor("check-again"), details };
  }
  if (/ENOSPC|no space left|disk (?:is )?full/i.test(text)) {
    return { title: "This computer is out of disk space", text: "Free some space on the drive that holds the models, then try again. Models shows how much room each drive has.", fix: fixFor("open-models"), details };
  }
  if (/\bCUDA\b/.test(text)) {
    return { title: "The graphics card reported an error", text: "The graphics card reported an error. Restart ComfyUI, then try again.", fix: fixFor("retry"), details };
  }
  if (/\bWorker failed\b|\bWorker:/.test(text)) {
    return { title: "ComfyUI stopped during the run", text: "One step of the workflow failed. Try again; Details say which step it was.", fix: fixFor("retry"), details };
  }
  if (/\bSDK\b/.test(text)) {
    return { title: "Comfy Cloud did not finish this run", text: "Comfy Cloud stopped before the result arrived. Try again.", fix: fixFor("retry"), details };
  }
  if (/Workspace permission required|permission required|forbidden|^403\b/i.test(text)) {
    return { title: "This workspace doesn't allow that", text: "You can look, but not change this workspace. Try again after your access is updated.", fix: fixFor("retry"), details };
  }
  if (/(?:not found|^404\b)/i.test(text)) {
    return { title: "That is no longer here", text: "It was removed, or belongs to another project. Reload this screen to see what is left.", fix: fixFor("retry"), details };
  }
  if (/invalid request|^400\b|validation/i.test(text)) {
    return { title: "That was not accepted", text: "One of the settings does not fit. Check them, then try again.", fix: fixFor("retry"), details };
  }
  if (/Team server unavailable|server unavailable|failed to fetch|fetch failed|networkerror|\bload failed/i.test(text)) {
    return { title: "CreativeField is not answering", text: "It reconnects by itself. Nothing was started twice.", fix: fixFor("retry"), details };
  }
  const status = /Request failed \((\d{3})\)/.exec(text)?.[1];
  if (status) return Number(status) >= 500
    ? { title: "CreativeField could not finish", text: "Something went wrong inside CreativeField. Try again.", fix: fixFor("retry"), details }
    : { title: "That was not accepted", text: "One of the settings does not fit. Check them, then try again.", fix: fixFor("retry"), details };
  return { title: "Something went wrong", text: "It stopped before it was done. Try again.", fix: fixFor("retry"), details };
}

/** A model or a start file that is not there: said by name, with what brings it back. */
function missingFile(text: string, details: string): PlainProblem | undefined {
  const lost = /ENOENT|FileNotFoundError|No such file or directory|Model in folder .+ not found|Value not in list/i.test(text);
  const name = /([^\\/'"\s:]+\.(safetensors|ckpt|pt|pth|gguf|bin|onnx|png|jpe?g|webp|mp4|webm|wav|mp3|glb))\b/i.exec(text);
  if (lost && name && /safetensors|ckpt|pth?$|gguf|bin|onnx/i.test(name[2])) {
    return { title: "A model file is missing", text: `ComfyUI does not have the model file ${name[1]}. Open Models to install it, then try again.`, fix: fixFor("open-models"), details };
  }
  const input = /\b(source video|source clip|source image|reference image|input image|motion source video)\b.{0,20}(?:is unavailable|is no longer available)/i.exec(text)?.[1].toLowerCase()
    ?? /Could not read ([a-z]+(?:_[a-z]+)*)/.exec(text)?.[1].replace(/_\d+$/, "").replace(/_/g, " ");
  if (!input && !lost) return undefined;
  const what = input ? `The ${input} it started from` : name ? `The file ${name[1]}` : "A file it needs";
  return { title: "A file is missing", text: `${what} is no longer there. Add it again in its tool, then run it.`, fix: fixFor("retry"), details };
}

/** The server's own reason for a refused press: a message no rule knows is shown as it came, not as "it stopped". */
export function reasonWords(raw: string): string {
  const plain = plainProblem(raw);
  return plain.title === "Something went wrong" && /^[A-Z]/.test(raw) && !looksTechnical(raw) ? raw.replace(/[.!]?$/, ".") : plain.text;
}

/** Readiness reasons are already sentences; a code that slips in is said in words instead. */
export function plainReasons(reasons: string[], context: ProblemContext = {}): string {
  return reasons.map(reason => looksTechnical(reason) ? plainProblem(reason, context).text : reason).join(" ");
}

function needsText(missing: Requirement[]): string {
  const models = missing.filter(item => item.kind === "model").length;
  const nodes = missing.filter(item => item.kind === "node").length;
  const rest = missing.length - models - nodes;
  return [
    models ? `${models} ${models === 1 ? "model" : "models"}` : "",
    nodes ? `${nodes} ${nodes === 1 ? "node" : "nodes"}` : "",
    rest ? `${rest} other ${rest === 1 ? "file" : "files"}` : "",
  ].filter(Boolean).join(nodes || rest ? " and " : ", ");
}

/** Why this tool cannot run on the chosen worker, and the one action that gets it running. */
export type BlockerCause = "setup" | "starting" | "restarting" | "offline" | "no-worker" | "missing-files" | "credentials" | "incompatible";
export type WorkerBlocker = PlainProblem & { cause: BlockerCause };

export function workerBlocker(input: {
  worker?: Worker;
  workers: Worker[];
  readiness: Readiness | null;
  /** A registered worker that is not answering, so its Start action can be offered. */
  offlineWorker?: Worker;
  starting: boolean;
  settings?: string;
  /** Picking this computer is a real way out of a cloud run that cannot start. */
  canRunLocal?: boolean;
  /** A hosted guest: their worker is Comfy Cloud, reached by signing in with their own key. */
  guest?: boolean;
  /** What CreativeField can install itself on this computer for this tool (model files and node packs). */
  install?: { bytes: number; files: number; /** Files without a public download. */ manual?: number };
}): WorkerBlocker | null {
  const { worker, workers, readiness, offlineWorker, starting, settings = "Settings", canRunLocal, guest, install } = input;
  const setup = setupRunning();
  if (setup && !guest && readiness?.state !== "ready") return { cause: "setup", title: setup === SETUP_FAILED ? "Setup did not finish" : "CreativeField is being set up", text: setup, fix: fixFor("start-comfy") };
  if (starting) return { cause: "starting", title: "ComfyUI is starting", text: "This model runs as soon as ComfyUI answers.", fix: fixFor("start-comfy") };
  if (offlineWorker) return offlineBlocker(offlineWorker);
  if (!workers.length && guest) {
    return { cause: "no-worker", title: "Sign in with your Comfy key", text: "On this website, renders run on your own Comfy account, the free plan included. Sign in with your Comfy API key to start, or get the free app and render on your own computer.", fix: fixFor("cloud-sign-in") };
  }
  /* Our own engine is set up: its person is never sent to add an address. */
  if (!workers.length && ownEngine()) return { cause: "setup", title: "CreativeField is not running", text: "CreativeField's engine is not running yet.", fix: fixFor("start-comfy") };
  if (!workers.length) {
    return { cause: "no-worker", title: "Not connected to ComfyUI", text: "Set up CreativeField once, then it makes pictures and videos on this computer.", fix: fixFor("connect-comfy") };
  }
  const state = readiness?.state;
  if (!readiness || state === "ready") return null;
  if (state === "offline") return offlineBlocker(worker ?? workers.find(restartingByApp) ?? workers[0]);
  const missing = readiness.missing ?? [];
  /* Missing files that CreativeField can fetch itself: the one action is Install, with the download size. */
  if (install?.files && missing.length && (state === "install_required" || state === "download_required" || state === "incompatible")) {
    return { cause: "missing-files", title: "This tool needs more files", text: install.manual ? `This tool needs ${needsText(missing)}. CreativeField can install ${install.files} of them into your ComfyUI; Models shows the ${install.manual === 1 ? "one" : install.manual} to add by hand.` : `This tool needs ${needsText(missing)}. CreativeField can install them into your ComfyUI.`, fix: { kind: "install", label: install.bytes ? `Install · ${(install.bytes / 1e9).toFixed(1)} GB` : "Install" }, details: missing.map(item => `${item.kind} ${item.name}${item.location ? ` (${item.location})` : ""}`).join("\n") };
  }
  if ((state === "install_required" || state === "download_required") && missing.length) {
    return { cause: "missing-files", title: "This tool needs more files", text: `This tool needs ${needsText(missing)} before it can run here. Models shows which ones and where they go.`, fix: fixFor("open-models"), details: missing.map(item => `${item.kind} ${item.name}${item.location ? ` (${item.location})` : ""}`).join("\n") };
  }
  if (state === "credentials_required") {
    return { cause: "credentials", title: "This run can't start here", text: plainReasons(readiness.reasons, { settings }) || "This account cannot start runs from CreativeField.", fix: fixFor(canRunLocal ? "run-local" : "open-settings"), details: readiness.reasons.join("\n") };
  }
  if (state === "incompatible") {
    const detail = missing.length ? missing.map(item => `${item.kind} ${item.name}`).join("\n") : readiness.reasons.join("\n");
    return { cause: "incompatible", title: "This worker can't run this tool", text: plainReasons(readiness.reasons, { settings }) || `The worker is missing something this tool needs. Check it in ${settings}.`, fix: fixFor("open-settings"), details: detail };
  }
  /* A route that was never implemented is not a worker problem: there is nothing here to fix. */
  return null;
}

function offlineBlocker(worker: Worker): WorkerBlocker {
  if (restartingByApp(worker)) return { cause: "restarting", ...RESTARTING, fix: fixFor("check-again") };
  return { cause: "offline", title: "ComfyUI is offline", text: worker.can_start ? "Start it on this computer to run this model." : "ComfyUI isn't running. Start it on the computer that runs it, then check again.", fix: fixFor(worker.can_start ? "start-comfy" : "check-again") };
}

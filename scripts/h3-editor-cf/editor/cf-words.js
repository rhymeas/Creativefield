// CreativeField: the app's plain words for a failure, mirrored from src/team/problems.ts (plainProblem), so the Film
// Studio says the same sentences. test/h3-editor-problems.test.tsx keeps both equal, rule by rule: change the words
// there, then here.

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
const SECRETS = [
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{6,}/gi, "$1 [hidden]"],
  [/((?:api[_-]?key|access[_-]?key|secret|token|passw(?:or)?d|authorization|signature)["']?\s*[:=]\s*["']?)(?!(?:Bearer|Basic)\b|\[hidden\])[^\s"',;&}\]]+/gi, "$1[hidden]"],
  [/(:\/\/)[^\s/@]+:[^\s/@]+@/g, "$1[hidden]@"],
  [/\b(?:sk-|sk_|hf_|rpa_|gh[pousr]_|github_pat_|xox[abprs]-|AIza|comfyui-)[\w-]{8,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[hidden]"],
  [/\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{32,}\b(?!\.[A-Za-z])/g, "[hidden]"],
];
const hideSecrets = (text) => SECRETS.reduce((said, [found, shown]) => said.replace(found, shown), text);
/** The same text with every full path cut to its file name and every key hidden: what "Details" shows. */
export const shortPaths = (text) => hideSecrets(text.replace(new RegExp(PATH, "g"), ""));

export function looksTechnical(text) {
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

export function plainAlready(text) {
  return text.length > 12 && /^[A-Z]/.test(text) && /[.!]$/.test(text) && !looksTechnical(text);
}

const words = (title, text, details, fix = "retry") => ({ title, text, details, fix });
const notAnswering = (details) => words("ComfyUI isn't answering", "ComfyUI isn't answering. It may not be running.", details, "start-comfy");

// `object_info:request_failed`, `models:request_failed`, `models/loras:invalid_response`.
function parseIssue(issue) {
  const at = issue.lastIndexOf(":");
  if (at <= 0) return null;
  const scope = issue.slice(0, at).trim(), code = issue.slice(at + 1).trim();
  if (code !== "request_failed" && code !== "invalid_response") return null;
  return { code, folder: scope.startsWith("models/") ? scope.slice("models/".length) : undefined };
}
const wrongServer = (details) => words("Something else is answering", "Something else is answering, not ComfyUI. Check the address in Settings.", details, "open-settings");
function libraryProblem(issue, details) {
  if (!issue.folder) return issue.code === "request_failed" ? notAnswering(details) : wrongServer(details);
  return words("Some model folders couldn't be read", `ComfyUI couldn't list the ${issue.folder} folder. Every other model is still there.`, details, "check-again");
}

// A model or a start file that is not there: said by name, with what brings it back.
function missingFile(text, details) {
  const lost = /ENOENT|FileNotFoundError|No such file or directory|Model in folder .+ not found|Value not in list/i.test(text);
  const name = /([^\\/'"\s:]+\.(safetensors|ckpt|pt|pth|gguf|bin|onnx|png|jpe?g|webp|mp4|webm|wav|mp3|glb))\b/i.exec(text);
  if (lost && name && /safetensors|ckpt|pth?$|gguf|bin|onnx/i.test(name[2])) {
    return words("A model file is missing", `ComfyUI does not have the model file ${name[1]}. Open Models to install it, then try again.`, details, "open-models");
  }
  const input = /\b(source video|source clip|source image|reference image|input image|motion source video)\b.{0,20}(?:is unavailable|is no longer available)/i.exec(text)?.[1].toLowerCase()
    ?? /Could not read ([a-z]+(?:_[a-z]+)*)/.exec(text)?.[1].replace(/_\d+$/, "").replace(/_/g, " ");
  if (!input && !lost) return undefined;
  const what = input ? `The ${input} it started from` : name ? `The file ${name[1]}` : "A file it needs";
  return words("A file is missing", `${what} is no longer there. Add it again in its tool, then run it.`, details);
}

export function plainProblem(raw) {
  const text = hideSecrets((raw ?? "").trim());
  const details = shortPaths(text) || "No detail was reported.";
  if (/^(?:The (?:run|job|test picture|render) was (?:stopped|cancell?ed)(?: by you)?|Cancell?ed(?: by (?:you|the user))?|Interrupted by (?:you|the user)|AbortError\b.*)\.?$/i.test(text)) {
    return { title: "Stopped", text: "You stopped this. Nothing is wrong.", fix: "retry", calm: true };
  }
  const own = text.split(/\s+Worker:\s/);
  if (own.length > 1 && plainAlready(own[0])) return words("", own[0], details);
  if (/out of memory|OutOfMemoryError|Allocation on device/i.test(text) && (!plainAlready(text) || /CUDA|HIP|MPS|GiB|MiB|OutOfMemoryError/.test(text))) {
    return words("The graphics memory ran full", "This needs more graphics memory than is free. Choose a smaller size or a shorter clip, then try again.", details);
  }
  if (/^Team server unavailable\b|^Failed to fetch\.?$|^Request failed \(50[234]\)$/i.test(text)) {
    return words("CreativeField is not answering", "It reconnects by itself. Nothing was started twice.", details);
  }
  if (/^(?:Session expired|Sign in to your team workspace|Request failed \(401\))\.?$/i.test(text)) {
    return words("You were signed out", "Sign in again to go on. Your words and pictures are kept.", details);
  }
  const gone = missingFile(text, details);
  if (gone) return gone;
  if (plainAlready(text)) return words("", text, undefined);
  if (/outcome is being reconciled|unknown SDK submission|SDK submission (?:has no external job id|could not be confirmed)/i.test(text)) {
    return words("Comfy Cloud did not confirm this run", "Comfy Cloud did not confirm this run, so it may or may not have been rendered. It is not sent again by itself; try again if you still need it.", details);
  }
  if (/SDK proxy rejected/i.test(text)) {
    return words("Comfy Cloud did not accept this run", "Comfy Cloud did not accept this run. Open its tool, check the files and settings, then run it again.", details);
  }
  if (/upload failed/i.test(text)) {
    return words("A file did not arrive", "A start file could not be sent to the worker. Check that ComfyUI is running, then try again.", details, "check-again");
  }
  if (/ComfyUI (?:was )?restart|restarted (?:during|while)|lost the job|stopped by a restart/i.test(text)) {
    return words("ComfyUI restarted during this run", "The run was lost when ComfyUI restarted. Your settings are kept, so try again.", details);
  }
  if (/^413\b|\(413\)|payload too large|(?:file|image|video|picture|upload) (?:is )?too large|request entity too large|LIMIT_FILE_SIZE/i.test(text)) {
    return words("That file is too big", "Choose a smaller file, or a shorter clip, and try again.", details);
  }
  if (/^415\b|\(415\)|unsupported media type|unsupported (?:file|image|video|audio) (?:type|format)|does not match the input/i.test(text)) {
    return words("That kind of file does not work here", "Choose a different file, for example a PNG or JPG picture or an MP4 video.", details);
  }
  const issue = parseIssue(text);
  if (issue) return libraryProblem(issue, details);
  if (/ECONNREFUSED|refused the connection/i.test(text)) return notAnswering(details);
  if (/ENOTFOUND|EAI_AGAIN|host name did not resolve|name or service not known/i.test(text)) {
    return words("That address doesn't exist", "Nothing answers. Check the address in Settings.", details, "open-settings");
  }
  if (/ETIMEDOUT|timed out|timeout|did not answer in time|took too long/i.test(text)) {
    return words("That took too long", "The request didn't finish in time. Try again in a moment.", details);
  }
  if (/ECONNRESET|socket hang up|connection (?:was )?(?:closed|reset)/i.test(text)) {
    return words("The connection dropped", "ComfyUI closed the connection before it answered. Try again.", details, "check-again");
  }
  if (/ENOSPC|no space left|disk (?:is )?full/i.test(text)) {
    return words("This computer is out of disk space", "Free some space on the drive that holds the models, then try again. Models shows how much room each drive has.", details, "open-models");
  }
  if (/\bCUDA\b/.test(text)) {
    return words("The graphics card reported an error", "The graphics card reported an error. Restart ComfyUI, then try again.", details);
  }
  if (/\bWorker failed\b|\bWorker:/.test(text)) {
    return words("ComfyUI stopped during the run", "One step of the workflow failed. Try again; Details say which step it was.", details);
  }
  if (/\bSDK\b/.test(text)) {
    return words("Comfy Cloud did not finish this run", "Comfy Cloud stopped before the result arrived. Try again.", details);
  }
  if (/Workspace permission required|permission required|forbidden|^403\b/i.test(text)) {
    return words("This workspace doesn't allow that", "You can look, but not change this workspace. Try again after your access is updated.", details);
  }
  if (/(?:not found|^404\b)/i.test(text)) {
    return words("That is no longer here", "It was removed, or belongs to another project. Reload this screen to see what is left.", details);
  }
  if (/invalid request|^400\b|validation/i.test(text)) {
    return words("That was not accepted", "One of the settings does not fit. Check them, then try again.", details);
  }
  if (/Team server unavailable|server unavailable|failed to fetch|fetch failed|networkerror|\bload failed/i.test(text)) {
    return words("CreativeField is not answering", "It reconnects by itself. Nothing was started twice.", details);
  }
  const status = /Request failed \((\d{3})\)/.exec(text)?.[1];
  if (status) return Number(status) >= 500
    ? words("CreativeField could not finish", "Something went wrong inside CreativeField. Try again.", details)
    : words("That was not accepted", "One of the settings does not fit. Check them, then try again.", details);
  return words("Something went wrong", "It stopped before it was done. Try again.", details);
}

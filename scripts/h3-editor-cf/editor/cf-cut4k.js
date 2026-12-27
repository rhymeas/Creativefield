// CreativeField: bring the whole cut to 4K in one click (,).
// Upscales every un-upscaled 2K final on the cut through the ladder's upscale step ("ladder-4k", RelayVSR 2x),
// waits for the queue with a 20-minute silent stall guard, then opens Export and runs it at scale 1 (As rendered).

import * as problem from "./cf-problem.js";

export const LADDER_UPSCALER = "ladder-4k";
export const UPSCALE_MOST = 240;
export const POLL_MS = 1500;
export const STALL_SILENT_MS = 20 * 60 * 1000;

let running = false;

/** The active take of a clip, matching project.py active_take(). */
export function activeTakeOf(clip) {
  const takes = clip?.takes;
  if (!Array.isArray(takes) || !takes.length) return null;
  if (clip.active) {
    const picked = takes.find((take) => take.id === clip.active);
    if (picked) return picked;
  }
  return takes[takes.length - 1] || null;
}

function itemEndOf(item) {
  const speed = Number(item?.speed) || 1;
  return Number(item.start) + Math.max(1, (Number(item.out) - Number(item.in)) / speed);
}

/** Unique clips placed on the timeline (V1 and visible V2), filtered by cf_export_range if set. */
export function cutClips(project) {
  if (!project) return [];
  const clipsById = new Map((project.clips || []).map((c) => [c.id, c]));
  const v1 = [...(project.timeline || [])].sort((a, b) => a.start - b.start);
  const v2 = project.cf_hide_v2 ? [] : [...(project.cf_v2 || [])].sort((a, b) => a.start - b.start);

  const range = project.cf_export_range;
  const end = v1.reduce((max, item) => Math.max(max, itemEndOf(item)), 0);
  const rangeIn = Math.max(0, Number(range?.in || 0) || 0);
  const rangeOut = range?.out != null ? Math.min(end, Number(range.out)) : end;
  const hasRange = Boolean(
    range && typeof range === "object"
    && Number.isFinite(rangeIn) && Number.isFinite(rangeOut)
    && rangeOut - rangeIn >= 1 && (rangeIn > 0 || rangeOut < end),
  );

  const seen = new Set();
  const ordered = [];
  for (const item of [...v1, ...v2]) {
    if (!item?.clip || seen.has(item.clip)) continue;
    if (hasRange && (item.start >= rangeOut || itemEndOf(item) <= rangeIn)) continue;
    const clip = clipsById.get(item.clip);
    if (!clip) continue;
    seen.add(clip.id);
    ordered.push(clip);
  }
  return ordered;
}

/** Partition the cut's clips into what needs 4K upscaling vs what is busy, already 4K, or skipped. */
export function planCut4k(project, jobs, upscalers) {
  const installed = Boolean((upscalers || []).find((row) => row.id === LADDER_UPSCALER)?.installed);
  const pendingByClip = new Map();
  for (const job of project?.pending || []) {
    if (job?.clip && !pendingByClip.has(job.clip)) pendingByClip.set(job.clip, job);
  }
  const jobList = jobs instanceof Map ? [...jobs.values()] : (jobs || []);
  for (const job of jobList) {
    if (job?.clip && !pendingByClip.has(job.clip)) pendingByClip.set(job.clip, job);
  }

  const todo = [];
  const busy = [];
  const already4k = [];
  const drafts = [];
  const footage = [];
  const missing = [];
  const tooLong = [];

  for (const clip of cutClips(project)) {
    const job = pendingByClip.get(clip.id);
    if (job) {
      busy.push({ clip, job, isUpscale: Boolean(job.upscaled || job.upscaler === LADDER_UPSCALER) });
      continue;
    }
    const take = activeTakeOf(clip);
    if (!take) {
      missing.push(clip);
      continue;
    }
    if (take.upscaled) {
      already4k.push(clip);
      continue;
    }
    if (clip.kind === "footage") {
      footage.push(clip);
      continue;
    }
    if (take.quality === "draft") {
      drafts.push(clip);
      continue;
    }
    if (Number(take.frames || 0) > UPSCALE_MOST) {
      tooLong.push(clip);
      continue;
    }
    if (take.quality === "final") {
      todo.push(clip);
    }
  }
  return { installed, todo, busy, already4k, drafts, footage, missing, tooLong };
}

/** Check tracked 4K upscale jobs against the latest project snapshot. */
export function summarizeOutcome(tracked, project) {
  const pendingIds = new Set((project?.pending || []).map((job) => job.id));
  const clipsById = new Map((project?.clips || []).map((clip) => [clip.id, clip]));
  const pending = [];
  const succeeded = [];
  const failed = [];

  for (const entry of tracked) {
    if (pendingIds.has(entry.jobId)) {
      pending.push(entry);
      continue;
    }
    const clip = clipsById.get(entry.clipId);
    if ((clip?.takes || []).some((take) => take.id === entry.takeId && take.upscaled)) {
      succeeded.push(entry);
    } else {
      failed.push({ ...entry, reason: clip?.error || "cancelled" });
    }
  }
  return { pending, succeeded, failed, done: pending.length === 0 };
}

/** Plain-English note describing any non-final or over-limit clips left out of the 4K pass. */
export function skipSummary(plan) {
  const parts = [];
  if (plan.drafts.length) {
    const n = plan.drafts.length;
    parts.push(" Leaving " + n + (n === 1 ? " draft" : " drafts") + " as-is.");
  }
  if (plan.tooLong.length) {
    const n = plan.tooLong.length;
    parts.push(" " + n + (n === 1 ? " clip is" : " clips are") + " over " + UPSCALE_MOST + " frames and cannot upscale.");
  }
  if (plan.missing.length) {
    const n = plan.missing.length;
    parts.push(" Skipping " + n + " unrendered " + (n === 1 ? "clip." : "clips."));
  }
  return parts.join("");
}

function docRef() {
  return typeof document !== "undefined" ? document : null;
}

function showDialogStatus(text, stateName) {
  const doc = docRef();
  const dialog = doc?.getElementById("exporter");
  const result = doc?.getElementById("exporterResult");
  if (!dialog?.open || !result) return;
  result.textContent = text;
  if (stateName) result.dataset.state = stateName;
  else delete result.dataset.state;
}

// Where a problem of this export stands: in the export dialog, above its status line, when that is open.
function dialogSpot() {
  const doc = docRef();
  return doc?.getElementById("exporter")?.open ? doc.getElementById("exporterResult") : null;
}

function stopped(card) {
  showDialogStatus("", "bad");
  problem.show({ ...card, key: "export", at: dialogSpot() });
}

function setDialogButtons(disabled) {
  const doc = docRef();
  const go = doc?.getElementById("exporterGo");
  const cut4k = doc?.getElementById("cfExport4k");
  if (go) go.disabled = disabled;
  if (cut4k) cut4k.disabled = disabled;
}

function livenessSignature(project, outcome, jobs) {
  const active = [];
  if (jobs instanceof Map) {
    for (const job of jobs.values()) {
      active.push([job.id, job.step || 0, job.stage || ""].join(":"));
    }
  }
  return [project?.revision || 0, outcome.succeeded.length, outcome.failed.length, active.join("|")].join("/");
}

// The film of another project is never exported: its upscales go on there.
function leftBehind() {
  problem.tellBehind(problem.behind("The film was not exported"));
  return { status: "switched" };
}

async function finishWithExport(t, opts, kept) {
  const folder = t.state.folder;
  if (typeof opts.openExporter === "function") await opts.openExporter();
  if (folder !== t.state.folder) return leftBehind();
  const doc = docRef();
  if (doc && kept) {
    const nameEl = doc.getElementById("exporterName");
    const qualityEl = doc.getElementById("exporterQuality");
    const downloadEl = doc.getElementById("exporterDownload");
    if (nameEl && kept.name) nameEl.value = kept.name;
    if (qualityEl && kept.quality) qualityEl.value = kept.quality;
    if (downloadEl && typeof kept.download === "boolean") downloadEl.checked = kept.download;
  }
  const scaleEl = doc?.getElementById("exporterScale");
  if (scaleEl) scaleEl.value = "1";
  if (typeof opts.runExport === "function") await opts.runExport();
  syncDialog(t);
}

/** Upscale every 2K final on the cut to 4K, wait for completion, then export at scale 1 (As rendered). */
export async function runCut4k(t, opts = {}) {
  if (running) {
    t.toast("Already bringing this cut to 4K.");
    return { status: "busy" };
  }
  const sleep = opts.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const pollMs = opts.pollMs ?? POLL_MS;
  const stallMs = opts.stallMs ?? STALL_SILENT_MS;
  const doc = docRef();
  const kept = opts.fromDialog ? {
    name: doc?.getElementById("exporterName")?.value,
    quality: doc?.getElementById("exporterQuality")?.value,
    download: doc?.getElementById("exporterDownload")?.checked,
  } : null;

  running = true;
  problem.clear("export");
  const again = { label: "Try again", run: () => runCut4k(t, opts) };
  const folder = t.state.folder;
  const switched = () => folder !== t.state.folder;
  try {
    await t.flush();
    if (switched()) return leftBehind();
    const plan = planCut4k(t.state.project, t.state.jobs, t.state.upscalers);
    if (!plan.installed && plan.todo.length) {
      stopped({ tone: "needs", title: "4K is not ready yet", text: "The 4K model is not on this computer yet. The normal export works without it." });
      return { status: "unavailable" };
    }

    const inFlight = plan.busy.filter((entry) => entry.isUpscale);
    if (plan.todo.length === 0 && inFlight.length === 0) {
      if (plan.already4k.length > 0) {
        await finishWithExport(t, opts, kept);
        return { status: "exported", upscaled: 0 };
      }
      stopped({ tone: "needs", title: "Nothing to bring to 4K yet",
        text: plan.drafts.length > 0 ? "No 2K finals on the timeline yet. Render all finals first." : "There are no 2K finals on the timeline to bring to 4K.",
        action: plan.drafts.length > 0 ? { label: "Render all finals", run: () => docRef()?.getElementById("cfRenderFinals")?.click() } : null });
      return { status: "nothing" };
    }

    const tracked = inFlight.map(({ clip, job }) => ({
      clipId: clip.id,
      clipName: clip.name || clip.id,
      jobId: job.id,
      takeId: job.take,
    }));

    if (plan.todo.length) {
      const ops = plan.todo.map((clip) => ({
        op: "render",
        clip: clip.id,
        quality: "upscale",
        upscaler: LADDER_UPSCALER,
        client_id: t.clientId,
      }));
      const reply = await t.postJson("/project/" + folder + "/ops", { ops });
      for (const res of reply?.results || []) {
        if (res && res.job && res.take) {
          tracked.push({
            clipId: res.clip,
            clipName: t.clipOf(res.clip)?.name || res.clip,
            jobId: res.job,
            takeId: res.take,
          });
        }
      }
      const adopted = await t.api("/project/" + folder);
      if (switched()) return leftBehind();
      if (adopted && !t.unsaved()) t.adopt(adopted);
      t.updateQueue();
      t.renderAll();
    }

    if (!tracked.length) {
      await finishWithExport(t, opts, kept);
      return { status: "exported", upscaled: 0 };
    }

    const note = skipSummary(plan);
    t.toast("Upscaling " + tracked.length + (tracked.length === 1 ? " clip" : " clips") + " to 4K, then exporting as rendered." + note);
    setDialogButtons(true);
    showDialogStatus("Upscaling 0 of " + tracked.length + (tracked.length === 1 ? " clip" : " clips") + " to 4K..." + note, "busy");

    let lastAlive = Date.now();
    let lastSig = "";
    while (true) {
      await sleep(pollMs);
      if (switched()) return leftBehind();
      const fresh = await t.api("/project/" + folder);
      if (switched()) return leftBehind();
      if ((fresh.revision || 0) > (t.state.project?.revision || 0) && !t.unsaved()) {
        t.adopt(fresh);
        t.updateQueue();
        t.renderAll();
      }
      const outcome = summarizeOutcome(tracked, fresh);
      const sig = livenessSignature(fresh, outcome, t.state.jobs);
      if (sig !== lastSig) {
        lastSig = sig;
        lastAlive = Date.now();
      }
      showDialogStatus("Upscaling to 4K: " + outcome.succeeded.length + " of " + tracked.length + (tracked.length === 1 ? " clip" : " clips") + " done..." + note, "busy");

      if (outcome.done) {
        if (!t.unsaved()) {
          t.adopt(fresh);
          t.updateQueue();
          t.renderAll();
        }
        if (outcome.failed.length > 0) {
          const first = outcome.failed[0];
          stopped({ title: "The film was not exported", action: again, details: first.reason,
            text: outcome.failed.length + " of " + tracked.length + (tracked.length === 1 ? " clip" : " clips") + " did not reach 4K, the first is " + first.clipName + "." });
          return { status: "failed", outcome };
        }
        await finishWithExport(t, opts, kept);
        return { status: "exported", upscaled: outcome.succeeded.length };
      }

      if (Date.now() - lastAlive > stallMs) {
        stopped({ tone: "needs", title: "The film was not exported yet", action: again,
          text: "4K made no progress for 20 minutes. Check the queue, then export again." });
        return { status: "stalled", outcome };
      }
    }
  } catch (error) {
    if (switched()) return leftBehind();
    const msg = String(error?.message || error);
    showDialogStatus("", "bad");
    problem.failed("The film was not exported", error, { key: "export", at: dialogSpot(), retry: again.run });
    return { status: "error", error: msg };
  } finally {
    running = false;
    setDialogButtons(false);
    syncDialog(t);
  }
}

/** Show "Export in 4K" inside the export dialog only while un-upscaled 2K finals wait on the cut. */
export function syncDialog(t) {
  const doc = docRef();
  const btn = doc?.getElementById("cfExport4k");
  if (!btn || !t?.state) return;
  const plan = planCut4k(t.state.project, t.state.jobs, t.state.upscalers);
  btn.hidden = !(plan.installed && plan.todo.length > 0);
  btn.disabled = running;
  btn.title = "Upscale " + plan.todo.length + (plan.todo.length === 1 ? " 2K final" : " 2K finals") + " to 4K, then export as rendered";
}

/** Wire the top-bar/menu trigger, standalone project menu entry, and export-dialog button. */
export function bind(getTools, opts = {}) {
  const doc = docRef();
  if (!doc) return;
  doc.getElementById("cfCut4k")?.addEventListener("click", () => runCut4k(getTools(), { ...opts, fromDialog: false }));

  const menu = doc.getElementById("projectMenu");
  const hasEntry = menu && (menu.querySelector("[data-cf-cut4k]")
    || [...menu.querySelectorAll("button > b")].some((el) => el.textContent === "Export in 4K"));
  if (menu && !hasEntry) {
    const item = doc.createElement("button");
    item.type = "button";
    item.setAttribute("role", "menuitem");
    item.dataset.cfCut4k = "1";
    const title = doc.createElement("b");
    title.textContent = "Export in 4K";
    const desc = doc.createElement("span");
    desc.textContent = "Upscale every 2K final on the timeline to 4K, then export as rendered";
    item.title = desc.textContent;
    item.append(title, desc);
    item.addEventListener("click", () => {
      try { menu.hidePopover?.(); } catch (_) {}
      runCut4k(getTools(), { ...opts, fromDialog: false });
    });
    const anchor = menu.querySelector("#projectRename") || menu.firstElementChild;
    menu.insertBefore(item, anchor);
  }

  const foot = doc.querySelector("#exporter .exporter-foot");
  const go = doc.getElementById("exporterGo");
  if (foot && go && !doc.getElementById("cfExport4k")) {
    const btn = doc.createElement("button");
    btn.id = "cfExport4k";
    btn.type = "button";
    btn.className = "quiet";
    btn.textContent = "Export in 4K";
    btn.hidden = true;
    btn.addEventListener("click", () => runCut4k(getTools(), { ...opts, fromDialog: true }));
    foot.insertBefore(btn, go);
  }
}

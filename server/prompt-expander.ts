import { ownJob, ownPrompt } from "./comfy-prompt";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { member, HttpError } from "./auth";
import { assertWorkerUrl } from "../src/capabilities/policy";
import { aiTextSettings, generateText } from "./ai-text";
import { gpuLaneEnabled, localQueueState, onThisComputer } from "./gpu-lane";
import { GENERATION_PITFALLS, H3_VIDEO_STYLE } from "./cinematography";

/** One shared prompt expander for every workflow: the small Qwen3.5 9B caption model that already
 *  ships on this machine for FLUX, loaded by the local ComfyUI worker. The app sends the user's
 *  prompt here and writes the returned caption back into the workflow's own prompt control. */
export const PROMPT_EXPANDER_MODEL = "qwen3.5_9b_prompt_upsampler_w4a8.safetensors";
export const PROMPT_EXPANDER_SYSTEM = [
  "You are the prompt expander for a text-to-image model.",
  "Rewrite the user's request into one detailed English caption that the image model reads.",
  "Keep every concrete noun, count, material, colour, pose, camera, direction and requested text exactly as written:",
  "never generalise a specific part into a category word and never drop a part.",
  "You may add only visible supporting detail that does not contradict or replace the request.",
  "Answer with the caption alone: no notes, no quotes, no markdown, no lists.",
].join(" ");

/** The same Enhance on a video screen writes one finished prompt in the app's H3 video style (cinematography.ts). */
export function videoExpanderSystem(seconds?: number): string {
  return [
    "You are the prompt writer for the MiniMax H3 video model.",
    `Turn the user's request into one finished video prompt${seconds ? ` for a clip of ${seconds} seconds` : ""}.`,
    "Keep every concrete noun, count, material, colour, action, camera move, direction, spoken line and requested text exactly as written:",
    "never generalise a specific part into a category word and never drop a part.",
    "You may add only visible and audible supporting detail that does not contradict or replace the request.",
    H3_VIDEO_STYLE,
    GENERATION_PITFALLS,
    "Answer with the prompt alone: no notes, no markdown, no code fences.",
  ].join(" ");
}

const body = z.object({ prompt: z.string().trim().min(1).max(20000), kind: z.enum(["image", "video"]).default("image"), seconds: z.number().min(1).max(60).optional() }).strict();
const params = z.object({ workspaceId: z.uuid() });

type WorkerRow = { name: string; origin: string; inventory?: { models?: Array<{ name?: string; location?: string }> } };

function expanderWorker(rows: WorkerRow[]): WorkerRow | undefined {
  return rows.find((row) => Array.isArray(row.inventory?.models)
    && row.inventory.models.some((model) => model.name === PROMPT_EXPANDER_MODEL));
}

/** The model list in the worker row only covers workflows' required models, so a shared prompt
 *  expander may be installed but absent from the inventory. Ask the worker's own loader list. */
/* Cache model discovery only. Check the queue separately before sending optional work. */
const HAD_MODEL_MS = 10 * 60_000;
const hadModel = new Map<string, number>();
/** The worker to use, or why each one was passed over (shown in the error, so a missing model is told from a busy worker). */
async function workerWithModel(rows: WorkerRow[], checked: string[] = []): Promise<{ row: WorkerRow; origin: string } | undefined> {
  const known = expanderWorker(rows);
  const recent = (row: WorkerRow) => Date.now() - (hadModel.get(row.origin) ?? 0) < HAD_MODEL_MS;
  const preferred = (row: WorkerRow) => (recent(row) ? 0 : /\(H3\)/i.test(row.name) ? 1 : known === row ? 2 : 3);
  const ordered = [...rows].sort((a, b) => preferred(a) - preferred(b));
  for (const row of ordered) {
    if (row === known || recent(row)) {
      try { return { row, origin: assertWorkerUrl(row.origin).origin }; } catch { continue; }
    }
    let origin: string;
    try { origin = assertWorkerUrl(row.origin).origin; } catch { checked.push(`${row.name}: not an allowed address`); continue; }
    try {
      const answer = await fetch(`${origin}/object_info/CLIPLoader`, { signal: AbortSignal.timeout(15000) });
      if (!answer.ok) { checked.push(`${row.name}: answered ${answer.status}`); continue; }
      const info = await answer.json() as { CLIPLoader?: { input?: { required?: { clip_name?: [unknown] } } } };
      const names = info.CLIPLoader?.input?.required?.clip_name?.[0];
      if (Array.isArray(names) && names.includes(PROMPT_EXPANDER_MODEL)) { hadModel.set(row.origin, Date.now()); return { row, origin }; }
      checked.push(`${row.name}: model not installed`);
    } catch (error) { checked.push(`${row.name}: ${(error as Error).name === "TimeoutError" ? "no answer in 15 s" : "not reachable"}`); }
  }
  return undefined;
}

// An optional caption can hold the same GPU that an interactive image needs.
// Bound elaboration on short local image requests only. Keep long briefs,
// lettering-heavy instructions and the video writer at the original budget.
export function localCaptionGraph(prompt: string, system: string) {
  const compact = system === PROMPT_EXPANDER_SYSTEM && prompt.length <= 240 && prompt.split(/\s+/).length <= 48;
  return {
    "1": { class_type: "CLIPLoader", inputs: { clip_name: PROMPT_EXPANDER_MODEL, type: "flux3", device: "default" } },
    "2": {
      class_type: "TextGenerate",
      inputs: {
        clip: ["1", 0],
        prompt,
        system_prompt: compact ? system + " Use a single concise paragraph of about 60 to 90 words. Give priority to the requested details and stop once they are covered." : system,
        max_length: compact ? 320 : 2048,
        sampling_mode: "on",
        "sampling_mode.temperature": 0.7,
        "sampling_mode.top_k": 40,
        "sampling_mode.top_p": 0.95,
        "sampling_mode.min_p": 0,
        "sampling_mode.repetition_penalty": 1.05,
        "sampling_mode.seed": Math.floor(Math.random() * 2147483647),
        "sampling_mode.presence_penalty": 1,
        thinking: false,
        use_default_template: true,
        mtp: "off",
      },
    },
    "3": { class_type: "PreviewAny", inputs: { source: ["2", 0] } },
  };
}

function textOf(entry: unknown): string | undefined {
  const outputs = (entry as { outputs?: Record<string, { text?: unknown }> } | undefined)?.outputs;
  for (const node of Object.values(outputs ?? {})) {
    const value = node?.text;
    if (Array.isArray(value) && typeof value[0] === "string" && value[0].trim()) return value[0].trim();
  }
  return undefined;
}

export async function expand(origin: string, prompt: string, system: string, timeoutMs = 120000): Promise<{ text: string; seconds: number }> {
  const started = Date.now();
  const submit = await fetch(`${origin}/prompt`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(ownPrompt(localCaptionGraph(prompt, system), "prompt-expander")),
  });
  const submitted = await submit.json().catch(() => ({})) as { prompt_id?: string; error?: { message?: string } };
  if (!submit.ok || !submitted.prompt_id) throw new HttpError(502, `The prompt expander worker rejected the request${submitted.error?.message ? `: ${submitted.error.message}` : "."}`);
  const id = submitted.prompt_id;
  return ownJob(origin, id, fetch, async (over) => {
    while (Date.now() - started < timeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const history = await fetch(`${origin}/history/${encodeURIComponent(id)}`);
      if (!history.ok) continue;
      const entry = (await history.json() as Record<string, unknown>)[id];
      if (!entry) continue;
      const text = textOf(entry);
      if (text) { over(); return { text, seconds: Number(((Date.now() - started) / 1000).toFixed(1)) }; }
      const status = (entry as { status?: { status_str?: string } }).status;
      if (status?.status_str === "error") { over(); throw new HttpError(502, "The prompt expander could not write a caption."); }
    }
    throw new HttpError(504, "The prompt expander took too long; try again.");
  });
}

/** Optional writing must yield to renders, including jobs submitted outside the app. */
export async function checkCaptionQueue(origin: string, workers: { origin: string }[], shared = gpuLaneEnabled(), request = fetch) {
  const origins = new Set([origin]);
  if (shared && onThisComputer({ origin })) {
    for (const worker of workers) {
      if (!onThisComputer(worker)) continue;
      try { origins.add(assertWorkerUrl(worker.origin).origin); } catch { continue; }
    }
  }
  await Promise.all([...origins].map(async url => {
    const state = await localQueueState(() => request(url + "/queue", { signal: AbortSignal.timeout(1500) }));
    if (state === "busy" || (url === origin && state === "unavailable")) {
      throw new HttpError(409, "Help me write is busy. You can generate with your original prompt or try again later.");
    }
  }));
}

/** Mount the one shared prompt expander route. */
export async function promptExpanderRoutes(app: FastifyInstance, pool: Pool) {
  app.post("/api/v1/workspaces/:workspaceId/prompt-expand", async (request) => {
    const { workspaceId } = params.parse(request.params);
    const user = await member(pool, request, workspaceId);
    if (!user) throw new HttpError(403, "Workspace membership is required.");
    const { prompt, kind, seconds } = body.parse(request.body);
    const system = kind === "video" ? videoExpanderSystem(seconds) : PROMPT_EXPANDER_SYSTEM;
    /* One text model everywhere (user 2026-12-02): when the workspace's AI text runs elsewhere (Settings: ChatGPT or an
       API key), the expander follows that choice; on this computer it is the shared Qwen3.5 9B below. */
    const active = (await aiTextSettings(pool, workspaceId)).active;
    if (active && active !== "local-comfy") {
      const started = Date.now();
      try {
        const answer = await Promise.race([generateText(active, { system, prompt, maxTokens: 2048, workspaceId }, { pool }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("no answer within 20 s")), 20_000))]);
        if (answer.text.trim()) return { text: answer.text.trim(), model: answer.model, worker: answer.provider, seconds: Number(((Date.now() - started) / 1000).toFixed(1)) };
      } catch (error) { console.warn(`prompt-expand: ${active} unavailable, using this computer: ${(error as Error).message}`); }
    }
    const workers = (await pool.query(
      "SELECT name,origin,inventory FROM workers WHERE workspace_id=$1 AND enabled=true AND kind='local' ORDER BY name",
      [workspaceId],
    )).rows as WorkerRow[];
    const checked: string[] = [];
    const found = await workerWithModel(workers, checked);
    if (!found) throw new HttpError(422, `No worker could expand the prompt with ${PROMPT_EXPANDER_MODEL}${checked.length ? ` (${checked.join("; ")})` : " (no enabled local worker)"}.`);
    await checkCaptionQueue(found.origin, workers);
    const expanded = await expand(found.origin, prompt, system);
    return { text: expanded.text, model: PROMPT_EXPANDER_MODEL, worker: found.row.name, seconds: expanded.seconds };
  });
}

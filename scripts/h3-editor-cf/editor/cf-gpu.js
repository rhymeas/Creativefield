// CreativeField: other programs on the GPU when a render starts (user 2026-11-28,; the server side is
// cf_gpu.py). They never make a render worse, only slower. After a render is queued the editor asks who holds the
// GPU. By default the server pauses Ollama for the render and loads its models again once the queue is empty (the
// user's idea: unload, finish the job, load it back); the editor says so, with a way to keep Ollama loaded. With that
// switched off, a loaded Ollama model gets a warning with Pause, then the offer to pause it for every render.
// Other programs holding a lot are named. Said at most once every QUIET_MS, so Render all drafts does not repeat it.

import * as problem from "./cf-problem.js";

export const QUIET_MS = 10 * 60 * 1000;
let lastSaid = 0;

const gb = (n) => (Math.round(n * 10) / 10).toLocaleString("en", { maximumFractionDigits: 1 }) + " GB";
const listed = (rows) => rows.map((r) => r.name + (r.gb ? " " + gb(r.gb) : "")).join(", ");

// What the editor says about a reading of GET /gpu, or null when nothing is worth saying.
export function message(found) {
  const models = (found?.ollama || []).filter((m) => m.gb > 0);
  if (models.length) {
    return { ollama: true, text: "Ollama keeps " + listed(models) + " on the GPU, so this render runs slower." };
  }
  if (found?.warn && found.others?.length) {
    return { ollama: false, text: "Other programs hold " + gb(found.others_gb) + " of the GPU (" + listed(found.others.slice(0, 3)) + "), so renders run slower." };
  }
  return null;
}

async function change(t, body) {
  return t.postJson("/gpu", body);
}

function offerAlways(t, names) {
  const always = async () => {
    try {
      await change(t, { auto: true });
      t.toast("Ollama is paused for every render from now on and comes back afterwards.");
    } catch (error) {
      problem.failed("The setting was not saved", error, { retry: always });
    }
  };
  t.toast("Paused " + names.join(", ") + "; it comes back when the renders are done. Pause Ollama for every render?", false, { label: "Always", run: always });
}

// job: the queued render's job; job.gpu says what the server freed first (cf_gpu.before_render).
export async function afterRender(job, t, now = Date.now()) {
  const freed = job?.gpu?.unloaded || [];
  if (freed.length) {
    const keep = async () => {
      try {
        await change(t, { auto: false });
        t.toast("Ollama stays loaded during renders again.");
      } catch (error) {
        problem.failed("The setting was not saved", error, { retry: keep });
      }
    };
    t.toast("Ollama's " + freed.join(", ") + " is paused for this render and comes back when the renders are done.", false, { label: "Keep it loaded", run: keep });
    lastSaid = now;
    return;
  }
  if (now - lastSaid < QUIET_MS) return;
  let found;
  try {
    found = await t.api("/gpu");
  } catch (_) {
    return;   // an older worker without the check: say nothing
  }
  const said = message(found);
  if (!said) return;
  lastSaid = now;
  const pause = async () => {
    try {
      const reply = await change(t, { unload: true });
      if ((reply.unloaded || []).length) offerAlways(t, reply.unloaded);
      else t.toast("Ollama had nothing loaded any more.");
    } catch (error) {
      problem.failed("Ollama was not paused", error, { retry: pause });
    }
  };
  t.toast(said.text, false, said.ollama ? { label: "Pause", run: pause } : null);
}

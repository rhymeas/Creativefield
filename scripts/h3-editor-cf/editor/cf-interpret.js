// CreativeField: the prompt interpreter in the editor (; the reading itself is cf_interpret.py on the worker,
// from the one definition in scripts/prompt-interpreter/interpreter.json). Leaving What happens or Camera asks the
// worker to read the shot; the lines it adds for the video model show under the text as one quiet line, so what the
// model is told is visible before a render. A render reads the text itself when this has not happened.

let tools = null;                 // () => the editor's toolbox (cfTools)
const reading = new Set();        // clip ids being read now
const FIELDS = new Set(["What happens", "Camera"]);

// The text a reading is made from, exactly as cf_interpret.source() builds it.
export function source(clip) {
  const squash = (text) => String(text || "").split(/\s+/).filter(Boolean).join(" ");
  const action = squash(clip?.action), camera = squash(clip?.camera);
  return action + (camera ? "\nCamera: " + camera : "");
}

// The stored lines while the shot's text is unchanged, else null.
export function fresh(clip) {
  const says = clip?.cf_says;
  return says && says.for === source(clip) && Array.isArray(says.lines) ? says.lines : null;
}

export async function read(clip, t) {
  if (!clip || reading.has(clip.id) || !String(clip.action || "").trim() || clip.kind === "footage" || fresh(clip)) return;
  reading.add(clip.id);
  t.renderAll();
  const folder = t.state.folder;
  try {
    await t.flush();              // the worker reads the text as it is now
    await t.postJson("/project/" + folder + "/interpret", { clip: clip.id, client: t.clientId });
  } catch (_) {
    // nothing shown: a render reads the text itself, or the keyword rules apply
  } finally {
    reading.delete(clip.id);
    t.renderAll();
  }
}

// Leaving What happens or Camera of the selected shot reads it.
export function bind(get) {
  tools = get;
  document.addEventListener("focusout", (event) => {
    const key = event.target?.dataset?.key;
    if (!FIELDS.has(key) || !tools) return;
    const t = tools();
    const clip = t.state.clip && t.clipOf(t.state.clip);
    if (clip) setTimeout(() => read(t.clipOf(clip.id) || clip, t), 350);   // after the field's own save
  });
}

// The quiet line under What happens: what the model is told besides the shot's own words.
export function line(clip) {
  const lines = fresh(clip);
  if (!reading.has(clip?.id) && !lines?.length) return [];
  const p = document.createElement("p");
  p.className = "cf-says";
  p.textContent = reading.has(clip.id) ? "Reading your text for the model..." : "For the model: " + lines.join(" ");
  p.title = "Added after your words when this shot renders (the prompt interpreter). Edit the text to change it.";
  return [p];
}

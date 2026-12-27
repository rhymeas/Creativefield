// CreativeField: "Generate SFX" in a clip's right-click menu (Phase 1 audio integration).
// Opens the shared panel dialog prefilled with the clip's sound note, sends the rendered clip span to
// HunyuanVideo-Foley via /project/<folder>/clip_sfx, and adds the generated sound onto a free lane.

import * as problem from "./cf-problem.js";

let active = null;

function buildContent(item, clip, t) {
  const wrap = document.createElement("div");
  wrap.className = "panel-pad";

  const field = document.createElement("label");
  field.className = "field";
  const label = document.createElement("span");
  label.textContent = "Sound effects (optional)";
  const input = document.createElement("textarea");
  input.placeholder = "Describe sounds, or leave blank to follow the clip frames";
  input.value = String(clip.sound || "").trim();
  field.append(label, input);

  const status = document.createElement("p");
  status.className = "hint";
  status.textContent = "Generates 48 kHz synchronized sound effects on a free sound lane.";

  const actions = document.createElement("div");
  actions.className = "actions";
  const go = document.createElement("button");
  go.type = "button";
  go.className = "primary";
  go.textContent = "Generate SFX";

  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "quiet";
  cancel.textContent = "Cancel";
  cancel.addEventListener("click", () => {
    if (!active?.busy) document.getElementById("panelDialog")?.close();
  });

  go.addEventListener("click", async () => {
    if (!active || active.busy) return;
    active.busy = true;
    go.disabled = true;
    cancel.disabled = true;
    input.disabled = true;
    go.textContent = "Generating…";
    status.className = "hint";
    status.textContent = "Generating SFX from the clip's frames. First run may load the model.";
    const folder = t.state.folder;
    try {
      const reply = await t.postJson("/project/" + folder + "/clip_sfx", {
        clip: clip.id,
        item: item.id,
        prompt: input.value.trim(),
        client: t.clientId,
      });
      if (folder !== t.state.folder) return;   // the sound is in that project, on disk
      if (reply?.project && !t.unsaved()) {
        t.adopt(reply.project);
      } else if (reply?.sound) {
        t.state.project.sounds = [...(t.state.project.sounds || []), reply.sound];
      }
      t.renderAll();
      document.getElementById("panelDialog")?.close();
      t.toast("Added SFX to " + (clip.name || "clip") + " on sound lane " + (Number(reply?.lane ?? 0) + 1) + ".");
    } catch (error) {
      status.textContent = "";
      if (folder !== t.state.folder) return problem.tellBehind(problem.behind("The sound was not made"));
      problem.failed("The sound was not made", error, { at: status, retry: () => go.click() });
    } finally {
      if (active) active.busy = false;
      go.disabled = false;
      cancel.disabled = false;
      input.disabled = false;
      go.textContent = "Generate SFX";
    }
  });

  actions.append(go, cancel);
  wrap.append(field, status, actions);
  return wrap;
}

export function openDialog(item, clip, t) {
  const key = clip.id + ":" + item.id;
  if (!active || active.key !== key) {
    active = { key, busy: false, el: buildContent(item, clip, t) };
  }
  t.openPanelDialog("Generate SFX · " + (clip.name || "Clip"), () => [active.el]);
}

/** Right-click menu entry for a timeline clip item. */
export function menuRow(item, clip, t, act, rendered) {
  return [act("Generate SFX", () => openDialog(item, clip, t), {
    off: rendered ? "" : "Render the clip first; SFX follows its frames",
  })];
}

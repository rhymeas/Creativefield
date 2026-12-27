// CreativeField: whose project an answer of the server is. api() remembers it here, and adopt() never takes a project
// of another folder than the open one: an answer that comes after the person switched leaves this project alone. The
// server has already written what was asked, so the other project is right when it opens again.
const owners = new WeakMap();

export function remember(path, reply) {
  const found = /^\/project\/([^/?]+)/.exec(path);
  if (found) for (const one of [reply, reply?.project]) if (one && typeof one === "object") owners.set(one, decodeURIComponent(found[1]));
  return reply;
}

export const elsewhere = (project, folder) => owners.has(project) && owners.get(project) !== folder;

// A picture drawn for a shot whose upload answered after another project opened (the error carries its file and folder):
// it goes on that shot in the project it was drawn for. The server takes the change only at the revision read here, and a
// picture put on that side meanwhile stays (`was` is the file there when the drawing began). Returns what to say.
export async function keepFrame(t, left, clipId, side, was, name) {
  const path = "/project/" + encodeURIComponent(left.folder), { file, subfolder } = left.asset;
  let kept = false;
  for (let tries = 0; !kept && tries < 4; tries++) {
    try {
      const project = await t.api(path);
      const there = (project.clips || []).find((one) => one.id === clipId);
      kept = there?.[side]?.file === file;   // it arrived, only the answer to it was lost
      if (kept || !there || (there[side]?.file || "") !== was || tries === 3) break;
      await t.postJson(path + "/ops", { revision: project.revision, ops: [{ op: "update_clip", clip: clipId, fields: { [side]: { file, subfolder } } }] });
      kept = true;
    } catch (_) {}   // changed meanwhile, or not reachable: read it again
  }
  return Object.assign(new Error(kept ? name + " is now on that shot in the other project."
    : name + " is not on its shot, because you opened another project. You find the file in ComfyUI's output folder: " + subfolder + "/" + file), { behind: true });
}

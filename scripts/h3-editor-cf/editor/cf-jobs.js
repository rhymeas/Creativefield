// CreativeField: render jobs the server no longer has (user 2026-11-30, screenshot: SH020 stayed "Queued" and Cancel
// said "nothing is rendering for d5a288ff-..."). After a worker restart the editor can keep a job the server has
// already dropped: the reload on reconnect only takes a newer revision, and none while edits wait to be saved.
//   - Cancel on such a job takes it off the timeline instead of showing an error.
//   - While the editor shows jobs, it asks the server every 15 s which are still pending and drops the others.
// States of a job in the editor: queued -> running -> gone (taken over by the project's takes); a ghost goes too.

let tools = null;
const t = () => tools();

/** The ids among `shown` the server no longer lists as pending. Pure, for the tests. */
export const ghosts = (shown, pending) => {
  const live = new Set((pending || []).map((job) => job.id));
  return [...shown].filter((id) => !live.has(id));
};

function drop(ids) {
  if (!ids.length) return;
  for (const id of ids) t().state.jobs.delete(id);
  t().updateQueue?.();
  t().renderAll();
}

/** Cancel failed: when the server does not know the job, take it off here. Returns true when it did. */
export function gone(job, error) {
  if (!/nothing is rendering/i.test(String(error?.message || error))) return false;
  drop([job.id]);
  t().toast("That render was no longer in the queue; it is cleared.");
  return true;
}

async function check() {
  const s = t()?.state;
  if (!s?.project || !s.folder || !s.jobs?.size || t().unsaved?.()) return;
  const folder = s.folder;
  try {
    const project = await t().api("/project/" + folder);
    if (folder === s.folder && project && Array.isArray(project.pending)) drop(ghosts(s.jobs.keys(), project.pending));
  } catch (_) { /* the server is restarting; the next look tries again */ }
}

export function bind(toolsFn) {
  tools = toolsFn;
  setInterval(check, 15000);
}

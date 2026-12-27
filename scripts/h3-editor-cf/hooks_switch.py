"""An answer that arrives after the person opened another project never changes the project now open. adopt() refuses it
in one place (editor/cf-owner.js); what else a step does after it waited (queue, selection, Try again) stops here. These
hooks come after hooks_problem.py and use its patched text."""


def hook(name, old, new):
    return ("editor/editor.js", name, old, new)


def left(what):
    """JavaScript that says in one sentence what did not arrive; `what` is the expression that starts it."""
    return "cfProblem.tellBehind(cfProblem.behind(%s))" % what


HOOKS = [
    hook("project owner import",
         'import * as cfProblem from "./cf-problem.js";  // CreativeField: the one problem card\n',
         'import * as cfProblem from "./cf-problem.js";  // CreativeField: the one problem card\n'
         'import * as cfOwner from "./cf-owner.js";  // CreativeField: whose project an answer is\n'),
    hook("an answer remembers its project",
         '  return response.json();\n}\n\nconst postJson',
         '  return cfOwner.remember(path, await response.json());  // CreativeField: whose project this is\n}\n\nconst postJson'),
    hook("another project's answer is not taken",
         'function adopt(project, { external = false } = {}) {\n',
         'function adopt(project, { external = false } = {}) {\n'
         '  if (cfOwner.elsewhere(project, state.folder)) return;  // CreativeField: a late answer of another project\n'),
    hook("an upload stays with its project",
         '  form.append("file", file);\n'
         '  return api("/project/" + state.folder + "/asset", { method: "POST", body: form });\n',
         '  form.append("file", file);\n'
         '  const asset = await api("/project/" + folder + "/asset", { method: "POST", body: form });\n'
         '  if (folder !== state.folder) throw Object.assign(what ? cfProblem.behind(what + " was not added") : cfProblem.behindFiles([file], "added"), { asset, folder });  // CreativeField: elsewhere now, the file is in that project\n'
         '  return asset;\n'),
    hook("an upload is told its project",
         'async function uploadPicture(file) {\n',
         '// CreativeField: `folder` is the project the upload was started in, `what` names it when it does not arrive.\n'
         'async function uploadPicture(file, folder = state.folder, what = "") {\n'),
    hook("a toolbox uploads into its own project",
         '  return { project: () => state.project, upload: uploadPicture,',
         '  const cfFolder = state.folder;  // CreativeField: what is made with this toolbox is uploaded there\n'
         '  return { project: () => state.project, upload: (file, what) => uploadPicture(file, cfFolder, what),'),
    hook("a note's picture goes to the note's project",
         '    const asset = await uploadPicture(new File([blob], note.id + ".png", { type: "image/png" }));\n',
         '    // CreativeField: the picture goes to the note\'s own project\n'
         '    const asset = await uploadPicture(new File([blob], note.id + ".png", { type: "image/png" }), folder, "The picture of your note");\n'),
    hook("a sound file stays with its project",
         '    const asset = await api("/project/" + state.folder + "/asset?sound=1", { method: "POST", body: form });\n',
         '    const folder = state.folder;  // CreativeField: the project this sound was chosen in\n'
         '    const asset = await api("/project/" + folder + "/asset?sound=1", { method: "POST", body: form });\n'
         '    if (folder !== state.folder) throw cfProblem.behindFiles([file], "added");\n'),
    hook("an imported file stays with its project",
         '  toast("Importing " + file.name);\n  try {\n    await flush();\n'
         '    const result = await api("/project/" + state.folder + "/import", { method: "POST", body: form });\n',
         '  toast("Importing " + file.name);\n'
         '  const folder = state.folder;  // CreativeField: the project the footage is imported into\n'
         '  try {\n    await flush();\n'
         '    const result = await api("/project/" + folder + "/import", { method: "POST", body: form });\n'
         '    if (folder !== state.folder) return;\n'),
    hook("a failed import of the last project",
         '    toast(file.name + " is on the timeline.");\n  } catch (error) {\n    toast(error.message, true);\n',
         '    toast(file.name + " is on the timeline.");\n  } catch (error) {\n'
         '    if (folder !== state.folder) return ' + left('\'The file "\' + file.name + \'" was not imported\'') + ';  // CreativeField: said there is no second try here\n'
         '    toast(error.message, true);\n'),
    hook("a render is cancelled in its project",
         'async function cancelJob(job) {\n  try {\n    await flush();\n'
         '    const result = await postJson("/project/" + state.folder + "/cancel",',
         'async function cancelJob(job) {\n'
         '  const folder = state.folder;  // CreativeField: the project this render belongs to\n'
         '  try {\n    await flush();\n'
         '    const result = await postJson("/project/" + folder + "/cancel",'),
    hook("a failed cancel of the last project",
         '    cfProblem.failed("The render was not stopped", error,',
         '    if (folder !== state.folder) return ' + left('"The render was not stopped"') + ';  // CreativeField: it may still run over there\n'
         '    cfProblem.failed("The render was not stopped", error,'),
    hook("a project is renamed, not the next one",
         '  if (!name || name === projectTitle()) return;\n  try {\n    await flush();\n'
         '    const reply = await postJson("/project/" + state.folder + "/rename",',
         '  if (!name || name === projectTitle()) return;\n'
         '  const folder = state.folder, title = projectTitle();  // CreativeField: the project that was named\n'
         '  try {\n    await flush();\n'
         '    const reply = await postJson("/project/" + folder + "/rename",'),
    hook("a late rename says nothing about this project",
         '    toast("The project is now called " + name + ".");\n  } catch (error) {\n    toast(error.message, true);\n',
         '    if (folder === state.folder) toast("The project is now called " + name + ".");  // CreativeField: only where it was renamed\n'
         '  } catch (error) {\n'
         '    if (folder !== state.folder) return ' + left('\'The project "\' + title + \'" was not renamed\'') + ';  // CreativeField\n'
         '    toast(error.message, true);\n'),
    # A render: pressed in one project, sent and shown only there.
    hook("a render is pressed in one project",
         'async function renderClip(clip, quality, detail, upscaler) {\n',
         'async function renderClip(clip, quality, detail, upscaler) {\n'
         '  const cfFrom = state.folder;  // CreativeField: pressed in this project\n'),
    hook("a render's pictures took until another project",
         '  let folder = state.folder;  // CreativeField: the project this render was asked in\n',
         '  if (cfFrom !== state.folder) return ' + left('clip.name + " did not render"') + ';  // CreativeField: drawn too late\n'
         '  let folder = state.folder;  // CreativeField: the project this render was asked in\n'),
    hook("a render is not sent to another project",
         '    folder = state.folder;\n    cfProblem.shotClear(clip.id);',
         '    if (folder !== state.folder) return ' + left('clip.name + " did not render"') + ';  // CreativeField: before it is sent\n'
         '    cfProblem.shotClear(clip.id);'),
    hook("a late render answer stays out of this queue",
         '    const result = await postJson("/project/" + state.folder + "/render", body);\n',
         '    const result = await postJson("/project/" + folder + "/render", body);\n'
         '    if (folder !== state.folder) return cfGpu.afterRender(result.job, cfTools());  // CreativeField: queued there\n'),
    hook("a late render failure of the last project",
         '    const cfTakes = clipOf(clip.id)?.takes.length;\n',
         '    if (folder !== state.folder) return ' + left('clip.name + " may not have rendered"') + ';  // CreativeField: answered late\n'
         '    const cfTakes = clipOf(clip.id)?.takes.length;\n'),
    hook("Try again renders in the project it stood in",
         'async function cfRenderAgain(id, settings) {\n  await flush();\n',
         'async function cfRenderAgain(id, settings) {\n'
         '  const folder = state.folder;  // CreativeField: where Try again was pressed\n'
         '  await flush();\n'),
    hook("Try again after a switch",
         '  if (clip && !jobFor(id) && clip.takes.length === takes) await renderClip(',
         '  if (folder !== state.folder) return ' + left('"The shot did not render"') + ';  // CreativeField: ids repeat in a copy\n'
         '  if (clip && !jobFor(id) && clip.takes.length === takes) await renderClip('),
    hook("footage becomes a shot in its project",
         '  const item = state.project.timeline.find((i) => i.clip === clip.id);\n  try {\n    await flush();\n    checkpoint();\n',
         '  const item = state.project.timeline.find((i) => i.clip === clip.id);\n'
         '  const folder = state.folder;  // CreativeField: the project this footage is in\n'
         '  const cfGone = () => ' + left('clip.name + " did not render"') + ';\n'
         '  try {\n    await flush();\n    if (folder !== state.folder) return cfGone();\n    checkpoint();\n'),
    hook("a shot from footage is asked of its project",
         '    await postJson("/project/" + state.folder + "/ops", { ops, client: clientId });\n'
         '    adopt(await api("/project/" + state.folder));\n    state.tab = "shot";\n',
         '    if (folder !== state.folder) return cfGone();  // CreativeField: the frame took until another project\n'
         '    await postJson("/project/" + folder + "/ops", { ops, client: clientId });\n'
         '    adopt(await api("/project/" + folder));\n'
         '    if (folder !== state.folder) return cfGone();\n'
         '    state.tab = "shot";\n'),
    hook("a failed shot from footage of the last project",
         '    cfProblem.failed("The clip did not become a shot", error,',
         '    if (folder !== state.folder) return cfGone();  // CreativeField: no Try again in another project\n'
         '    cfProblem.failed("The clip did not become a shot", error,'),
    hook("drafts are rendered in their project",
         '  (async () => {\n    if (ready.length) {\n      try {\n',
         '  const folder = state.folder;  // CreativeField: the project whose drafts were asked\n'
         '  const cfGone = () => ' + left('"The drafts were not rendered"') + ';\n'
         '  (async () => {\n    if (ready.length) {\n      try {\n'),
    hook("drafts are not sent to another project",
         '        await postJson("/project/" + state.folder + "/ops", { ops });\n        adopt(',
         '        if (folder !== state.folder) return cfGone();  // CreativeField: before they are sent\n'
         '        await postJson("/project/" + folder + "/ops", { ops });\n        adopt('),
    hook("a failed batch of the last project is not retried here",
         '        for (const clip of ready) await renderClip(clip, "draft");\n',
         '        if (folder !== state.folder) return cfGone();  // CreativeField: not one by one in another project\n'
         '        for (const clip of ready) await renderClip(clip, "draft");\n'),
    hook("finals are sent to their project",
         '    await postJson("/project/" + state.folder + "/ops", { ops: drafts.map(',
         '    // CreativeField: the finals go to the project they were asked in, however long the save took\n'
         '    await postJson("/project/" + folder + "/ops", { ops: drafts.map('),
    hook("failed finals of the last project",
         '    await refreshProject(false).catch(() => {});\n    if (folder !== state.folder || drafts.every(',
         '    await refreshProject(false).catch(() => {});\n'
         '    if (folder !== state.folder) return ' + left('"The finals may not have started"') + ';  // CreativeField: no Try again in another project\n'
         '    if (folder !== state.folder || drafts.every('),
    hook("a project that fails late stays quiet",
         '  catch (error) {\n    cfProblem.failed("The project did not open", error,',
         '  catch (error) {\n'
         '    if (cfAsk !== openProject.asked) return false;  // CreativeField: another one was asked for meanwhile\n'
         '    cfProblem.failed("The project did not open", error,'),
    hook("a failed start can be tried again",
         'start().catch((error) => toast(error.message, true));',
         'cfProblem.names(() => (state.project?.clips || []).map((clip) => clip.name));  // CreativeField: names in a reason\n'
         'const cfStart = () => start().catch((error) =>\n'
         '  cfProblem.failed("The Film Studio did not open", error, { key: "start", retry: cfStart }));\n'
         'cfStart();'),
    hook('a grabbed voice stays with its project',
         '  try {\n    const last = Math.min(item.out, item.in + 30 * FPS);\n    setVoice(person, await postJson("/project/" + state.folder + "/grab_sound", { file: take.file, subfolder: take.subfolder, first: item.in, last }));\n',
         '  const folder = state.folder;  // CreativeField: the project this voice is taken in\n  try {\n    const last = Math.min(item.out, item.in + 30 * FPS);\n    const voice = await postJson("/project/" + folder + "/grab_sound", { file: take.file, subfolder: take.subfolder, first: item.in, last });\n    if (folder !== state.folder) return cfProblem.tellBehind(cfProblem.behind("The voice was not added"));\n    setVoice(person, voice);\n'),
    hook('a grabbed frame stays with its project',
         '    setClipFrame(clip, side, await postJson("/project/" + state.folder + "/grab", { file: take.file, subfolder: take.subfolder, frame }));\n',
         '    const folder = state.folder;  // CreativeField: the project this frame is taken in\n    const still = await postJson("/project/" + folder + "/grab", { file: take.file, subfolder: take.subfolder, frame });\n    if (folder !== state.folder) return cfProblem.tellBehind(cfProblem.behind("The frame was not added"));\n    setClipFrame(clip, side, still);\n'),
    hook('a RefMod is made in its project',
         'async function makeRefmod(person) {\n  try {\n    await flush();\n    const reply = await postJson("/project/" + state.folder + "/ops", { ops: [{ op: "make_refmod", cast: person.id, client_id: clientId }] });\n    const name = reply.results[0].refmod;\n    adopt(await api("/project/" + state.folder));\n',
         'async function makeRefmod(person) {\n  const folder = state.folder;  // CreativeField: the project of this cast member\n  try {\n    await flush();\n    const reply = await postJson("/project/" + folder + "/ops", { ops: [{ op: "make_refmod", cast: person.id, client_id: clientId }] });\n    const name = reply.results[0].refmod;\n    adopt(await api("/project/" + folder));\n'),
    hook('the catalog works on the project asked',
         'async function catalogOps(ops, done) {\n  try {\n    await flush();\n    checkpoint();\n    const reply = await postJson("/project/" + state.folder + "/ops", { ops, client: clientId });\n    adopt(await api("/project/" + state.folder));\n',
         'async function catalogOps(ops, done) {\n  const folder = state.folder;  // CreativeField: the project these references are for\n  try {\n    await flush();\n    if (folder !== state.folder) return cfProblem.tellBehind(cfProblem.behind("The reference was not added")) ?? null;\n    checkpoint();\n    const reply = await postJson("/project/" + folder + "/ops", { ops, client: clientId });\n    adopt(await api("/project/" + folder));\n'),
    hook('filmstrips stop with their project',
         '  const project = state.project;\n  for (const clip of project.clips) {\n',
         '  const project = state.project, folder = state.folder;  // CreativeField: whose takes these are\n  for (const clip of project.clips) {\n'),
    hook('a filmstrip saves only its own project',
         '        continue;\n      }\n      save();\n      renderBin();\n',
         '        continue;\n      }\n      if (folder !== state.folder) return;  // CreativeField: another project is open\n      save();\n      renderBin();\n'),
    hook('the duplicated project is the one asked',
         '  if (!name) return;\n  try {\n    await flush();\n    toast("Copying " + projectTitle() + ".");\n    const { folder } = await postJson("/project/" + state.folder + "/duplicate",',
         '  if (!name) return;\n  const from = state.folder;  // CreativeField: the project that was named\n  try {\n    await flush();\n    toast("Copying " + projectTitle() + ".");\n    const { folder } = await postJson("/project/" + from + "/duplicate",'),
    hook('the zip is of the project asked',
         '$("projectDownload").addEventListener("click", async () => {\n  try {\n',
         '$("projectDownload").addEventListener("click", async () => {\n  const folder = state.folder;  // CreativeField: the project being downloaded\n  try {\n'),
    hook('the zip is not measured for another project',
         '  result.textContent = "Measuring the project.";\n',
         '  if (folder !== state.folder) return cfProblem.tellBehind(cfProblem.behind("The zip was not made"));  // CreativeField: no zip of another\n  result.textContent = "Measuring the project.";\n'),
    hook('the zip is measured by its folder',
         '    sizes = (await api("/project/" + encodeURIComponent(state.folder) + "/archive")).levels;\n',
         '    sizes = (await api("/project/" + encodeURIComponent(folder) + "/archive")).levels;  // CreativeField: measured\n'),
    hook('the zip link is of its folder',
         '    link.href = h3base + "/h3take/api/project/" + encodeURIComponent(state.folder) + "/archive?keep=" + keep;\n',
         '    link.href = h3base + "/h3take/api/project/" + encodeURIComponent(folder) + "/archive?keep=" + keep;  // CreativeField: downloaded\n'),
    hook('the deleted project is the one asked',
         '  if (!sure) return;\n  try {\n    await flush();\n    const { trash } = await api("/project/" + state.folder, { method: "DELETE" });\n    state.savedEdits = state.edits;  // CreativeField: the deleted project is in the trash\n',
         '  if (!sure) return;\n  const folder = state.folder;  // CreativeField: the project named in the question\n  try {\n    await flush();\n    const { trash } = await api("/project/" + folder, { method: "DELETE" });\n    if (folder !== state.folder) return refreshProjects(state.folder);  // CreativeField: another is open; its edits stay unsaved\n    state.savedEdits = state.edits;  // CreativeField: the deleted project is in the trash\n'),
    hook('drawn drafts stop after a switch',
         '        for (const c of ready) await cfFrame.viewPictures(c, "draft", cfTools());  // CreativeField: unusual views and cranes get their pictures first\n'
         '        await flush();\n',
         '        for (const c of ready) if (folder !== state.folder) return cfGone(); else await cfFrame.viewPictures(c, "draft", cfTools());  // CreativeField: each in its project\n'
         '        await flush();  // after the pictures (the changed line keeps apply.py from adding the loop again)\n'),
    hook('a drafts batch reads its project',
         '        await postJson("/project/" + folder + "/ops", { ops });\n        adopt(await api("/project/" + state.folder));\n',
         '        await postJson("/project/" + folder + "/ops", { ops });\n        adopt(await api("/project/" + folder));  // CreativeField: its queue\n'),
    hook('a failed batch reads its project',
         '        try { adopt(await api("/project/" + state.folder)); } catch (_) {}\n',
         '        try { adopt(await api("/project/" + folder)); } catch (_) {}  // CreativeField: what was queued\n'),
    hook('the finals batch reads its project',
         'client_id: clientId })) });\n    adopt(await api("/project/" + state.folder));\n',
         'client_id: clientId })) });\n    adopt(await api("/project/" + folder));  // CreativeField: the finals\n'),
    hook('the export is of the project asked',
         '  clearTimeout(saveTimer);\n  await flush();\n  let plan;\n  try {\n    plan = (await postJson("/project/" + state.folder + "/export", { plan: true })).plan;\n',
         '  clearTimeout(saveTimer);\n  const folder = state.folder;  // CreativeField: the project whose export was asked\n  await flush();\n  let plan;\n  try {\n    plan = (await postJson("/project/" + folder + "/export", { plan: true })).plan;\n'),
    hook('an export that answers late does not open',
         '  cfProblem.clear("export");\n  if (!plan.clips) {\n',
         '  if (folder !== state.folder) return cfProblem.tellBehind(cfProblem.behind("The export did not open"));  // CreativeField: asked elsewhere\n  cfProblem.clear("export");\n  if (!plan.clips) {\n'),
    hook('no note target without a project',
         'function noteTarget() {\n',
         'function noteTarget() {\n  if (!state.project) return null;  // CreativeField: the start failed, nothing is open\n'),
    # A VFX take is drawn over the film it was started in: what lies under each frame is read before the first wait.
    hook("the picture below a VFX clip is named at once",
         'async function exactBelow(frame, w, h, work) {\n'
         '  const item = cfTimeline.v2.at(frame) || (cfTimeline.v2.v1Hidden() ? null : leading(frame));  // CreativeField: picture 2 lies under a VFX clip where it covers V1; a hidden Picture is black\n'
         '  const url = item && frame < itemEnd(item) ? sourceOf(item) : null;\n'
         '  if (!url) return null;\n',
         '// CreativeField: what one frame under a VFX clip shows, read from the open project without waiting\n'
         'function belowSource(frame) {\n'
         '  const item = cfTimeline.v2.at(frame) || (cfTimeline.v2.v1Hidden() ? null : leading(frame));  // CreativeField: picture 2 lies under a VFX clip where it covers V1; a hidden Picture is black\n'
         '  const url = item && frame < itemEnd(item) ? sourceOf(item) : null;\n'
         '  return url ? { url, seconds: sourceSeconds(item, frame) + 0.5 / FPS } : null;  // the middle of the frame, clear of rounding\n'
         '}\n'
         '\n'
         'async function exactBelow(source, w, h, work) {\n'
         '  if (!source) return null;\n'
         '  const url = source.url;\n'),
    hook("the frame below is found by the named second",
         '  const seconds = sourceSeconds(item, frame) + 0.5 / FPS;      // the middle of the frame, clear of rounding\n',
         '  const seconds = source.seconds;  // CreativeField: named before the first wait\n'),
    hook("a VFX take reads its sources before it waits",
         '  const folder = state.folder;\n  fx.rendering = { id, done: 0, total: effect.frames, name: effect.name, began: performance.now(), title: document.title };\n',
         '  const folder = state.folder;\n'
         '  // CreativeField: what lies under each frame, and the size, belong to the project the render was started in\n'
         '  const cfBelow = Array.from({ length: effect.frames }, (_, k) => belowSource(effect.start + k)), cfSize = renderSize();\n'
         '  fx.rendering = { id, done: 0, total: effect.frames, name: effect.name, began: performance.now(), title: document.title };\n'),
    hook("a VFX take keeps its size",
         '    const [w, h] = renderSize();\n    await runtime.load(',
         '    // CreativeField: an empty first batch, so the server notes now what this take is drawn from\n'
         '    const job = claimed || "j" + Math.random().toString(16).slice(2, 12);\n'
         '    const cfNoted = await fetch(h3base + "/h3take/api" + path + "/frames?job=" + job, { method: "POST", body: new Blob([]) });\n'
         '    if (!cfNoted.ok) throw new Error((await cfNoted.text()) || "The server refused the frames.");\n'
         '    const [w, h] = cfSize;  // CreativeField: the size it was started with\n    await runtime.load('),
    hook("a VFX take is named before its first batch",
         '    const job = claimed || "j" + Math.random().toString(16).slice(2, 12);\n    let batch = [];\n',
         '    let batch = [];  // CreativeField: the job is named above\n'),
    # A footage swapped while the take renders leaves it out of date: it is stamped with what stood there when it began.
    ("editor_api.py", "a VFX render notes what it is drawn from",
     '    os.makedirs(folder, exist_ok=True)\n    body = await request.read()\n',
     '    os.makedirs(folder, exist_ok=True)\n'
     '    noted = os.path.join(folder, "stamp.json")  # CreativeField: what stood under the clip when this render began\n'
     '    if not os.path.exists(noted):\n'
     '        write_json(noted, store.effect_stamp(data, store.find_effect(data, request.match_info["effect"])))\n'
     '    body = await request.read()\n'),
    ("editor_api.py", "a VFX take reads what was noted",
     '    take_id = "t" + uuid.uuid4().hex[:8]\n    # Named from an id made here',
     '    try:  # CreativeField: read before the frames are cleared away\n'
     '        with open(os.path.join(folder, "stamp.json"), encoding="utf-8") as noted:\n'
     '            stamp = json.load(noted)\n'
     '    except (OSError, ValueError):\n'
     '        stamp = None\n'
     '    take_id = "t" + uuid.uuid4().hex[:8]\n    # Named from an id made here'),
    ("editor_api.py", "a VFX take carries what was noted",
     '            "poster": info["poster"], "strip": info["strip"]}\n    async with lock(name):\n        data = read_project(name)\n        store.accept_effect_take(',
     '            "poster": info["poster"], "strip": info["strip"]}\n'
     '    if stamp:  # CreativeField: see effect_frames\n'
     '        take["stamp"] = stamp\n'
     '    async with lock(name):\n        data = read_project(name)\n        store.accept_effect_take('),
    ("project.py", "a VFX take keeps its own stamp",
     '    take = dict(take, stamp=effect_stamp(project, effect))\n',
     '    take = dict(take, stamp=take.get("stamp") or effect_stamp(project, effect))  # CreativeField: from when the render began\n'),
    hook("a VFX take draws over its own sources",
         '      const bitmap = await runtime.frame(k, await exactBelow(effect.start + k, w, h, work));\n',
         '      const bitmap = await runtime.frame(k, await exactBelow(cfBelow[k], w, h, work));  // CreativeField: its own project\'s picture\n'),
    # A picture or sound travels while the project may be read again (renamed, saved elsewhere, opened anew).
    hook("the shot or cast member standing now",
         'function setVoice(person, voice) {\n  checkpoint();\n',
         '// CreativeField: the project may have been read again while a picture or sound travelled, so the write goes to the\n'
         '// shot or cast member standing in it now.\n'
         'const cfLive = (thing) => [...(state.project.clips || []), ...(state.project.cast || [])].find((one) => one.id === thing.id) || thing;\n'
         '\n'
         'function setVoice(person, voice) {\n  person = cfLive(person);  // CreativeField: the one standing now\n  checkpoint();\n'),
    hook("a frame goes to the shot standing now",
         'function setClipFrame(clip, side, asset) {\n',
         'function setClipFrame(clip, side, asset) {\n  clip = cfLive(clip);  // CreativeField: the shot standing now\n'),
    hook("a track goes to the shot standing now",
         '        clip.track = { ...asset, from: 0 };\n',
         '        cfLive(clip).track = { ...asset, from: 0 };  // CreativeField: the shot standing now\n'),
    hook("a further picture goes to the cast member standing now",
         '        checkpoint();\n        person.pictures = [...(person.pictures || []), asset];\n',
         '        checkpoint();\n        person = cfLive(person);  // CreativeField: the one standing now\n        person.pictures = [...(person.pictures || []), asset];\n'),
]

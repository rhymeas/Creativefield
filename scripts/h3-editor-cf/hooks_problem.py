"""Failures in plain words on the one problem card (editor/cf-problem.js), never as a toast. A shot whose render failed
keeps its place with the reason and Try again with the same settings. These hooks come last: their upstream text
includes lines that earlier hooks changed."""

HOOKS = [
    ("editor/editor.js", "problem card import",
     'import * as cfSfx from "./cf-sfx.js";  // CreativeField: Generate SFX in the clip menu\n',
     'import * as cfSfx from "./cf-sfx.js";  // CreativeField: Generate SFX in the clip menu\n'
     'import * as cfProblem from "./cf-problem.js";  // CreativeField: the one problem card\n'),
    ("editor/editor.js", "one press, one render",
     'import * as cfProblem from "./cf-problem.js";  // CreativeField: the one problem card\n',
     'import * as cfProblem from "./cf-problem.js";  // CreativeField: the one problem card\n'
     'import "./cf-once.js";  // CreativeField: a double click never renders twice\n'),
    ("editor/editor.js", "a bad toast is a problem card",
     'function toast(message, bad = false, action = null) {\n',
     'function toast(message, bad = false, action = null) {\n'
     '  if (bad) return cfProblem.fromToast(message, action);  // CreativeField: a failure is never a toast\n'),
    ("editor/editor.js", "a failed save says so",
     '      if (folder === state.folder && state.edits === sent) adopt(result.project);\n'
     '    } catch (error) {\n      toast(error.message, true);\n',
     '      if (folder === state.folder && state.edits === sent) adopt(result.project);\n'
     '      cfProblem.clear("save");  // CreativeField: saved now\n'
     '    } catch (error) {\n'
     '      cfProblem.failed("Your last change was not saved", error, { key: "save", retry: save });  // CreativeField: Try again saves\n'),
    ("editor/editor.js", "a render that stopped says which shot",
     '    else if (clip.error && !job.reported) toast(clip.name + ": " + clip.error, true);\n',
     '    else if (clip.error && !job.reported) cfProblem.failed(clip.name + " did not render", clip.error,  // CreativeField: the shot, with Try again\n'
     '      { key: cfProblem.shotKey(clip.id), retry: () => cfRenderAgain(clip.id, clip.cf_failed || cfProblem.again(job)) });\n'),
    # Whatever the server's copy brings (a queued render, a new take) ends the shot's old failure, however it was started.
    ("editor/editor.js", "a new render ends the old reason",
     '  const before = state.jobs;\n',
     '  const before = state.jobs;\n'
     '  cfProblem.adopted(state.project, project);  // CreativeField: a shot that renders has no old failure\n'),
    ("editor/editor.js", "a failed shot says why and renders again",
     '  if (clip.error && !job) {\n'
     '    const notice = document.createElement("p");\n'
     '    notice.className = "notice";\n'
     '    notice.textContent = "The last render failed. " + clip.error;\n'
     '    parts.push(notice);\n'
     '  }\n',
     '  const cfShot = !job && cfProblem.shotCard(clip, (settings) => cfRenderAgain(clip.id, settings));  // CreativeField: why, and Try again\n'
     '  if (cfShot) parts.push(cfShot);\n'),
    ("editor/editor.js", "a refused shot keeps its status",
     '  if (clip.error) return { kind: "danger", text: "Render failed" };\n',
     '  if (clip.error || cfProblem.shotHas(clip.id)) return { kind: "danger", text: "Render failed" };  // CreativeField: a render that did not start too\n'),
    ("editor/editor.js", "a render remembers its project",
     '  if (cfEnd) clip = clipOf(clip.id) || clip;\n',
     '  if (cfEnd) clip = clipOf(clip.id) || clip;\n'
     '  let folder = state.folder;  // CreativeField: the project this render was asked in\n'),
    ("editor/editor.js", "a render that did not start stays on the shot",
     '    if (upscaler) body.upscaler = upscaler;\n'
     '    const result = await postJson("/project/" + state.folder + "/render", body);\n',
     '    if (upscaler) body.upscaler = upscaler;\n'
     '    folder = state.folder;\n'
     '    cfProblem.shotClear(clip.id);  // CreativeField: the old reason goes with the new try\n'
     '    const result = await postJson("/project/" + state.folder + "/render", body);\n'),
    ("editor/editor.js", "a refused render is shown on its shot",
     '    updateQueue();\n    renderAll();\n  } catch (error) {\n    toast(error.message, true);\n  }\n}\n\nasync function cancelJob(job) {\n',
     '    updateQueue();\n    renderAll();\n  } catch (error) {\n'
     '    // CreativeField: the answer may be lost while the render did start: read the project before saying it did not.\n'
     '    const cfTakes = clipOf(clip.id)?.takes.length;\n'
     '    await refreshProject(false).catch(() => {});\n'
     '    if (folder !== state.folder || jobFor(clip.id) || clipOf(clip.id)?.takes.length > cfTakes) return;\n'
     '    cfProblem.shotFailed(clip.id, error, { quality, detail, upscaler });  // CreativeField: the reason stays on the shot\n'
     '    selectClip(clip.id);\n    renderAll();\n  }\n}\n\n'
     '// CreativeField: Try again reads the project first, so a render that did start is never started twice.\n'
     'async function cfRenderAgain(id, settings) {\n'
     '  await flush();\n'
     '  const takes = clipOf(id)?.takes.length;\n'
     '  await refreshProject(false).catch(() => {});\n'
     '  const clip = clipOf(id);\n'
     '  if (clip && !jobFor(id) && clip.takes.length === takes) await renderClip(clip, settings.quality, settings.detail, settings.upscaler);\n'
     '}\n\nasync function cancelJob(job) {\n'),
    ("editor/editor.js", "a render that failed in ComfyUI",
     '    toast("The render of " + (clipOf(job.clip)?.name || "a clip") + " failed: " + (data.exception_message || "see the ComfyUI log"), true);\n',
     '    const cfBroken = clipOf(job.clip);  // CreativeField: the shot by name, with Try again\n'
     '    cfProblem.failed((cfBroken?.name || "A clip") + " did not render", data.exception_message || "The picture model stopped.",\n'
     '      { key: cfBroken && cfProblem.shotKey(cfBroken.id), retry: cfBroken && (() => cfRenderAgain(cfBroken.id, cfProblem.again(job))) });\n'),
    ("editor/editor.js", "nothing to export yet",
     '  } catch (error) {\n    toast(error.message, true);\n    return;\n  }\n  if (!plan.clips) {\n'
     '    toast("There are no rendered clips on the timeline to export.", true);\n',
     '  } catch (error) {\n'
     '    cfProblem.failed("The export did not open", error, { key: "export", retry: openExporter });  // CreativeField: with Try again\n'
     '    return;\n  }\n  cfProblem.clear("export");\n  if (!plan.clips) {\n'
     '    cfProblem.needs("Nothing to export yet", "No clip on the timeline is rendered. Render the drafts, then export.",\n'
     '      { key: "export", action: { label: "Render all drafts", run: () => $("renderAll").click() } });\n'),
    ("editor/editor.js", "a failed export says so",
     '    result.textContent = error.message;\n  }\n  go.disabled = false;\n',
     '    result.textContent = "";\n'
     '    cfProblem.failed("The film was not exported", error, { key: "export", at: result });  // CreativeField: Export again stands right below\n'
     '  }\n  go.disabled = false;\n'),
    ("editor/editor.js", "a new export try clears the old reason",
     '  result.textContent = "Joining the clips. A long cut can take a minute or two.";\n',
     '  cfProblem.clear("export");  // CreativeField: the old reason goes with the new try\n'
     '  result.textContent = "Joining the clips. A long cut can take a minute or two.";\n'),
    # The failed render's settings stay with the shot, so Try again repeats exactly them.
    # Another project: nothing from the last one stays, and a change that could not be saved is not left behind unsaid.
    # The other project is read first: until it is here the editor stays on this one, so no edit of this project is ever
    # written into that one.
    ("editor/editor.js", "a project change drops the old problems",
     'async function openProject(folder) {\n  await flush();\n  state.folder = folder;\n  state.project = await api("/project/" + folder);\n',
     'async function openProject(folder, cfLeave = false) {\n'
     '  const cfAsk = openProject.asked = (openProject.asked || 0) + 1;\n'
     '  const cfStay = async () => {  // CreativeField: true while this project still has a change that could not be saved\n'
     '    if (cfLeave) return false;\n'
     '    await flush();\n'
     '    if (state.folder && state.edits !== state.savedEdits) await flush();  // typed while it saved\n'
     '    if (!state.folder || state.edits === state.savedEdits) return false;\n'
     '    cfProblem.unsaved(() => openProject(folder), () => openProject(folder, true));\n'
     '    return true;\n'
     '  };\n'
     '  if (await cfStay()) return false;\n'
     '  let cfProject;\n'
     '  try { cfProject = await api("/project/" + folder); }\n'
     '  catch (error) {\n'
     '    cfProblem.failed("The project did not open", error, { key: "open", retry: () => openProject(folder) });\n'
     '    return false;\n'
     '  }\n'
     '  if (await cfStay() || cfAsk !== openProject.asked) return false;  // CreativeField: typed meanwhile, or another one asked\n'
     '  if (cfLeave) { clearTimeout(saveTimer); while (state.saving) await state.saving; }\n'
     '  if (folder !== state.folder) cfProblem.reset();\n'
     '  cfProblem.clear("open");\n'
     '  state.folder = folder;\n'
     '  state.project = cfProject;\n'),
    # A new project's format is kept until that project opens, however late that is.
    ("editor/editor.js", "a new project gets its format when it opens",
     '  drawProjectPicker();\n  state.edits = state.savedEdits = 0;\n',
     '  drawProjectPicker();\n  state.edits = state.savedEdits = 0;\n'
     '  const cfFormat = openProject.formats?.[folder];  // CreativeField: the format chosen for a new project\n'
     '  delete openProject.formats?.[folder];\n'
     '  if (cfFormat && cfFormat !== (state.project.format || "16:9")) { state.project.format = cfFormat; save(); }\n'),
    ("editor/editor.js", "a deleted project has nothing to save",
     '    const left = await refreshProjects(null);\n',
     '    state.savedEdits = state.edits;  // CreativeField: the deleted project is in the trash\n'
     '    const left = await refreshProjects(null);\n'),
    ("editor/editor.js", "a new project says whether it opened",
     'async function createProject(name) {\n  const { folder } = await postJson("/projects", { name });\n'
     '  await refreshProjects(folder);\n  await openProject(folder);\n}\n',
     'async function createProject(name, format) {\n  const { folder } = await postJson("/projects", { name });\n'
     '  if (format) (openProject.formats ||= {})[folder] = format;  // CreativeField\n'
     '  await refreshProjects(folder);\n  return openProject(folder);  // CreativeField: false while it is not open\n}\n'),
    ("editor/editor.js", "a new format never lands on the old project",
     '    await createProject(name);\n    const format = $("creatorFormat").value;\n    if (format !== (state.project.format || "16:9")) {\n'
     '      state.project.format = format;\n      save();\n      renderAll();\n    }\n',
     '    await createProject(name, $("creatorFormat").value);  // CreativeField: set on that project when it opens\n'),
    ("editor/editor.js", "a zip that did not open is not announced",
     '    await openProject(reply.folder);\n',
     '    if (await openProject(reply.folder) === false) return;  // CreativeField: the card says why\n'),
    ("editor/editor.js", "the floating problem follows the timeline splitter",
     '  document.documentElement.style.setProperty("--tl-h", height + "px");\n',
     '  document.documentElement.style.setProperty("--tl-h", height + "px");\n'
     '  cfProblem.place();  // CreativeField: the timeline is another height\n'),
    ("editor/editor.js", "a copy that did not open is not announced",
     '    await openProject(folder);\n    toast("This is " + name + ", a copy. The original is untouched.");\n',
     '    if (await openProject(folder) === false) return;  // CreativeField: still on the unsaved project\n'
     '    toast("This is " + name + ", a copy. The original is untouched.");\n'),
    ("editor/editor.js", "a dialog shows only its own problem",
     '  panelDialog = { title, draw };\n  const dialog = $("panelDialog");\n',
     '  panelDialog = { title, draw };\n  const dialog = $("panelDialog");\n'
     '  cfProblem.clearIn(dialog);  // CreativeField: the last panel\'s problem goes\n'),
    ("editor/editor.js", "the floating problem keeps the controls free",
     'function renderInspector() {\n  drawInspector();\n',
     'function renderInspector() {\n  drawInspector();\n'
     '  cfProblem.place();  // CreativeField: the panel\'s buttons moved\n'),
    ("project.py", "a failed render keeps its settings",
     '            clip["error"] = str(message)[:400]\n',
     '            clip["error"] = str(message)[:400]\n'
     '            # An upscale\'s job says "final": what makes it an upscale is the take it enlarges.\n'
     '            clip["cf_failed"] = ({"quality": "upscale", **{k: job[k] for k in ("detail", "upscaler") if k in job}}\n'
     '                                 if job.get("upscaled") else {"quality": job["quality"]})  # CreativeField: for Try again\n'),
    ("project.py", "a new render drops the old settings",
     '    find_clip(project, job["clip"]).pop("error", None)\n',
     '    find_clip(project, job["clip"]).pop("error", None)\n'
     '    find_clip(project, job["clip"]).pop("cf_failed", None)  # CreativeField: with the old reason\n'),
]

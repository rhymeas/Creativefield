"""Hooks for the right panel (user 2026-12-05): Rewrite in place, a plus tile in In this shot, and the embedded editor's
worker paths; apply.py adds them.

- In this shot ends with a grey plus tile that adds pictures to the shot (cf-refs.js addTile), like a drop on the row.

- Rewrite opens a small instruction box under What happens and replaces the text, with a temporary Undo (cf-rewrite.js).
  The dialog stays only as the fallback when the panel cannot show the box.
- Embedded in CreativeField, the editor lives under /h3-editor/<workspaceId>/. The writer and several CreativeField
  modules call ComfyUI's own paths (/prompt, /upload/image, /history, /object_info, /view) from the page root, which the
  app answers with 404: Rewrite failed with "ComfyUI would not take a picture for the text model". One small script
  in index.html, before the editor's modules run, puts the workspace prefix in front of every root path the page
  fetches. Paths that already carry it are left alone; outside CreativeField nothing changes.
"""

HOOKS = [
    ("editor/index.html", "worker paths under the workspace prefix",
     '<div id="toast" class="toasts"></div>\n',
     '<div id="toast" class="toasts"></div>\n'
     '<script>\n'
     '// CreativeField: embedded under /h3-editor/<workspaceId>/, ComfyUI paths fetched from the page root go under that prefix\n'
     '(() => {\n'
     '  const base = (location.pathname.match(/^\\/h3-editor\\/[0-9a-f-]{36}/i) || [""])[0];\n'
     '  if (!base || window.__cfBaseFetch) return;\n'
     '  window.__cfBaseFetch = true;\n'
     '  const send = window.fetch.bind(window);\n'
     '  window.fetch = (input, init) => send(typeof input === "string" && input.startsWith("/") && !input.startsWith("//") && !input.startsWith("/h3-editor/") ? base + input : input, init);\n'
     '})();\n'
     '</script>\n'),
    # User 2026-12-06: "add to all projects drop down a little 'Projects:' above". The label and the picker stack in
    # one small column (theme .cf-pick); the list still opens under the button (it is placed from the button's box).
    ("editor/index.html", "projects label above the picker (open)",
     '    <button id="project" class="project-button" ',
     '    <span class="cf-pick"><span class="cf-pick-label" aria-hidden="true">Projects:</span><!-- CreativeField: a small Projects: above the project picker -->\n'
     '    <button id="project" class="project-button" '),
    ("editor/index.html", "projects label above the picker (close)",
     '</svg></button>\n    <div id="projectList" ',
     '</svg></button></span><!-- CreativeField: end of the Projects: column -->\n    <div id="projectList" '),
    # User 2026-12-06: "am Ende der Liste braucht es ein graues Box Add und dann kann man da direkt daraus einen neuen
    # Frame kreieren". The clip list ends with the same grey plus tile as In this shot; it adds a shot (as New clip
    # does) and opens the bubble that draws its first frame right beside the new row.
    ("editor/editor.js", "add tile ends the clip list",
     '    ...clips.filter((c) => !filed.has(c.bin)).map(clipRow),\n  );\n',
     '    ...clips.filter((c) => !filed.has(c.bin)).map(clipRow),\n'
     '    cfAddTile(),  // CreativeField: a grey Add tile ends the clip list\n'
     '  );\n'),
    ("editor/editor.js", "add tile (helper)",
     'function binGroup(bin, inside) {\n',
     '// CreativeField: the grey Add tile at the end of the clip list: a new shot, and its first frame to draw at once\n'
     'function cfAddTile() {\n'
     '  const tile = document.createElement("button");\n'
     '  tile.type = "button";\n'
     '  tile.className = "clip cf-add-clip";\n'
     '  tile.title = "Add a shot and draw its first frame";\n'
     '  const box = document.createElement("i");\n'
     '  box.textContent = "+";\n'
     '  const words = document.createElement("span");\n'
     '  words.className = "title";\n'
     '  words.textContent = "Add";\n'
     '  tile.append(box, words);\n'
     '  tile.addEventListener("click", () => {\n'
     '    addClip();\n'
     '    const clip = clipOf(state.clip);\n'
     '    // The bubble opens beside the panel\'s First frame row, as that row\'s own Generate does\n'
     '    const slot = [...document.querySelectorAll("#inspBody .slot")].find((each) => each.querySelector(".slot-name")?.textContent === "First frame");\n'
     '    slot?.scrollIntoView({ block: "center" });\n'
     '    if (clip) cfFrame.open(clip, "first", slot || document.getElementById("inspBody") || tile, cfTools());\n'
     '  });\n'
     '  return tile;\n'
     '}\n\n'
     'function binGroup(bin, inside) {\n'),
    # User 2026-12-06: "show packs in the panel". Under In this shot, the saved RefPacks as a row of quiet pills; one
    # click makes a pack's references this shot's references (cf-packs panelRow).
    ("editor/editor.js", "packs in the panel",
     '  return [title, picks, hint];\n',
     '  return [title, picks, cfPacks.panelRow(clip), hint].filter(Boolean);  // CreativeField: the packs under In this shot\n'),
    ("editor/editor.js", "rewrite module import",
     'import * as cfInterpret from "./cf-interpret.js";  // CreativeField: the prompt interpreter\n',
     'import * as cfInterpret from "./cf-interpret.js";  // CreativeField: the prompt interpreter\n'
     'import * as cfRewrite from "./cf-rewrite.js";  // CreativeField: Rewrite in the panel, with Undo\n'),
    ("editor/editor.js", "rewrite opens in the panel",
     'function openRewrite(clip) {\n  const empty = !String(clip.action || "").trim();\n',
     'function openRewrite(clip) {\n'
     '  if (cfRewrite.open(clip, { ...cfTools(), ready: () => writer.ready(), setup: () => openWriterSetup(() => openRewrite(clip)), pictures: writerPictures, castIn, craft: cfCraft.WRITING, bestWriter: () => cfBridge.bestWriter(cfTools()) })) return;  // CreativeField: Rewrite under What happens, replaces the text, Undo\n'
     '  const empty = !String(clip.action || "").trim();\n'),
    ("editor/editor.js", "plus tile in In this shot",
     '  cfRefs.dropMany(picks, (files) => { checkpoint(); cfRefs.addPictures(files, cfTools(), clip); });\n',
     '  cfRefs.dropMany(picks, (files) => { checkpoint(); cfRefs.addPictures(files, cfTools(), clip); });\n'
     '  picks.querySelector(".cf-pick-row")?.append(cfRefs.addTile(clip, cfTools()));  // CreativeField: a grey plus tile adds pictures to this shot\n'),
    # A real Rewrite of a beach drone shot ("make it golden hour", 2026-12-05) came back as the neighbouring shot, a
    # reference turnaround of @Maya in a grey studio: the 9B writer copied context instead of the shot. The shot as it
    # is now is the anchor; neighbours and pictures are context.
    ("editor/writer.js", "rewrite keeps its own shot",
     '    clean(directions) ? "What to change: " + clean(directions, 2000) : "Make it a stronger H3 shot. Keep what it is about, who is in it and what is said.",\n',
     '    "Rewrite this shot, not the shots around it: keep its place, its people, its action and its camera move, and change only what is asked. The shots before and after and the pictures are context for continuity; never copy them into this shot.",  // CreativeField: the shot is the anchor\n'
     '    clean(directions) ? "What to change: " + clean(directions, 2000) : "Make it a stronger H3 shot. Keep what it is about, who is in it and what is said.",\n'),
    # User 2026-12-05: the writer ALWAYS follows the established MiniMax H3 prompt template (cf-craft.js
    # H3_VIDEO_SECTIONS + H3_FIELDS): one shot's action is written as timed beats, which the old rule forbade as steps.
    ("editor/writer.js", "timed beats are the H3 template",
     '- Answer with JSON only, with no words before or after it.`;\n',
     '- Answer with JSON only, with no words before or after it.`.replace("- No shot lists, no numbered steps, no camera cuts, no markdown.", "- No camera cuts and no markdown. One shot\'s action is written as the H3 template\'s timed beats (0–3s — A SHORT TITLE: the shot line, the action, the state it ends in), never as a list of separate shots.");  // CreativeField: the H3 template\'s timed beats\n'),
    # User 2026-12-06: "the timeline and side panel time is not syncing". Seconds already moved an unrendered clip on
    # the timeline (resizePlanned); a trim on the timeline did not change Seconds, so a bridge trimmed to 3.4 s still
    # rendered 8 s. Now a trim of an unrendered clip sets Seconds to the length whose render shows closest to what the
    # timeline shows (on H3's legal lengths and a link's joints), and the clip snaps to it.
    ("editor/editor.js", "trim sets seconds (helper)",
     '  settle(null);\n  renderTimeline();\n}\n\nfunction placeOnTimeline(clip, start) {\n',
     '  settle(null);\n  renderTimeline();\n}\n\n'
     '// CreativeField: a trim of an unrendered clip sets its Seconds, so the render is as long as the timeline shows\n'
     'function cfSecondsFromTrim(clip, frames, move = true) {\n'
     '  if (clip.takes.length) return;\n'
     '  const shown = (s) => { const [first, last] = linkedRange(clip.link, clip.link ? linkedFrames(clip.link, s) : snapFrames(s)); return last - first; };\n'
     '  let best = clip.seconds, key = [Infinity, Infinity];\n'
     '  for (let f = 12; f <= 60 * FPS; f += 1) {\n'
     '    const s = f / FPS;\n'
     '    const now = [Math.abs(shown(s) - frames), Math.abs(s - frames / FPS)];\n'
     '    if (now[0] < key[0] || (now[0] === key[0] && now[1] < key[1])) { key = now; best = s; }\n'
     '  }\n'
     '  // Seconds reads the length the timeline shows (a bridge comes in steps of about 2.1 s), in hundredths when they\n'
     '  // give the same render\n'
     '  const exact = Math.round(shown(best) / FPS * 100) / 100;\n'
     '  clip.seconds = shown(exact) === shown(best) ? exact : best;\n'
     '  if (move) resizePlanned(clip);\n'
     '}\n\n'
     '// CreativeField: Seconds shows what the timeline shows. An unrendered clip whose Seconds and timeline length disagree\n'
     '// (trimmed before the two were linked) takes the timeline\'s length, without moving anything on the timeline.\n'
     'function cfSecondsShown(clip) {\n'
     '  const item = !clip.takes.length && state.project.timeline.find((each) => each.clip === clip.id);\n'
     '  if (!item) return clip.seconds;\n'
     '  const [first, last] = linkedRange(clip.link, plannedFrames(clip));\n'
     '  if (Math.abs(last - first - (item.out - item.in)) > 2) { cfSecondsFromTrim(clip, item.out - item.in, false); save(); }\n'
     '  return clip.seconds;\n'
     '}\n\n'
     'function placeOnTimeline(clip, start) {\n'),
    ("editor/editor.js", "trim sets seconds (call)",
     '        if (!slipping) cfTimeline.land(item, edge);  // CreativeField: timeline editing, a drop covers the clip under it (overwrite)\n',
     '        if (!slipping) cfTimeline.land(item, edge);  // CreativeField: timeline editing, a drop covers the clip under it (overwrite)\n'
     '        if (edge && !slipping && !clip.takes.length) { cfSecondsFromTrim(clip, item.out - item.in); renderAll(); }  // CreativeField: the panel\'s Seconds follows a trim\n'),
    # User 2026-12-06: "sidepanel seconds should sync and influence both ways the length of the clip". Typed Seconds
    # already moved the clip live; a value the clip cannot have (a bridge shorter than its joints) stayed in the field
    # while the timeline showed another length. On Enter or leaving the field, Seconds snaps to the length the
    # timeline shows. The field also shows the timeline's length when a clip was trimmed before the two were linked.
    ("editor/editor.js", "seconds field shows the timeline",
     '    field("Seconds", clip.seconds, (v) => {\n'
     '      if (!(Number(v) >= 0.5 && Number(v) <= 60)) return;\n'
     '      clip.seconds = Number(v);\n'
     '      resizePlanned(clip);\n'
     '    }, { type: "number" }),\n',
     '    cfSecondsField(field("Seconds", cfSecondsShown(clip), (v) => {  // CreativeField: Seconds and the timeline are one length\n'
     '      if (!(Number(v) >= 0.5 && Number(v) <= 60)) return;\n'
     '      clip.seconds = Number(v);\n'
     '      resizePlanned(clip);\n'
     '    }, { type: "number" }), clip),\n'),
    ("editor/editor.js", "seconds field snaps (helper)",
     'function placeOnTimeline(clip, start) {\n',
     '// CreativeField: on Enter or leaving Seconds, it snaps to the length the clip really has on the timeline\n'
     'function cfSecondsField(wrap, clip) {\n'
     '  const input = wrap.querySelector("input");\n'
     '  input.step = "any";\n'
     '  input.addEventListener("change", () => {\n'
     '    const v = Number(input.value);\n'
     '    if (clip.takes.length || !(v >= 0.5 && v <= 60)) { input.value = clip.seconds; return; }\n'
     '    cfSecondsFromTrim(clip, Math.round(v * FPS));\n'
     '    input.value = clip.seconds;\n'
     '    save();\n'
     '  });\n'
     '  return wrap;\n'
     '}\n\n'
     'function placeOnTimeline(clip, start) {\n'),
    # One action to bring the whole cut to 4K: upscale every 2K final on the timeline, then export as rendered.
    ("editor/index.html", "export cut in 4K button",
     '    <button id="cfRenderFinals" class="quiet" hidden>Render all finals</button><!-- CreativeField: reached from the project menu -->\n',
     '    <button id="cfRenderFinals" class="quiet" hidden>Render all finals</button><!-- CreativeField: reached from the project menu -->\n'
     '    <button id="cfCut4k" class="quiet" hidden>Export in 4K</button><!-- CreativeField: upscale every 2K final on the timeline, then export as rendered -->\n'),
    ("editor/index.html", "export cut in 4K menu entry",
     '      item("Render all finals", "Every draft on the timeline as a final that keeps its picture", click("cfRenderFinals")),  // CreativeField: render all finals\n',
     '      item("Render all finals", "Every draft on the timeline as a final that keeps its picture", click("cfRenderFinals")),  // CreativeField: render all finals\n'
     '      item("Export in 4K", "Upscale every 2K final on the timeline to 4K, then export as rendered", click("cfCut4k")),  // CreativeField: export cut in 4K\n'),
    ("editor/editor.js", "cut 4K module import",
     'import * as cfRewrite from "./cf-rewrite.js";  // CreativeField: Rewrite in the panel, with Undo\n',
     'import * as cfRewrite from "./cf-rewrite.js";  // CreativeField: Rewrite in the panel, with Undo\n'
     'import * as cfCut4k from "./cf-cut4k.js";  // CreativeField: one action to bring the whole cut to 4K\n'),
    ("editor/editor.js", "cut 4K bind",
     'cfStudioControls();\n',
     'cfStudioControls();\n'
     'cfCut4k.bind(cfTools, { openExporter, runExport });  // CreativeField: Export in 4K (upscale every 2K final, then export as rendered)\n'),
    # A shot with no take yet has one main button, the draft: the slate above says "Press Render draft" (2026-12-27).
    ("editor/editor.js", "draft is the main button first",
     '    for (const [quality, label, style] of [["draft", "Render draft", "quiet"], ["final", "Render final", "primary"]]) {\n',
     '    const cfMain = clip.takes.length ? "final" : "draft";  // CreativeField: before a draft, the draft is the main button\n'
     '    for (const [quality, label, style] of [["draft", "Render draft", cfMain === "draft" ? "primary" : "quiet"], ["final", "Render final", cfMain === "final" ? "primary" : "quiet"]]) {\n'),
    ("editor/editor.js", "cut 4K dialog sync",
     '  if ($("cfOpenFolder")) $("cfOpenFolder").hidden = true;\n'
     '  $("exporterLink").hidden = true;\n',
     '  if ($("cfOpenFolder")) $("cfOpenFolder").hidden = true;\n'
     '  cfCut4k.syncDialog(cfTools());  // CreativeField: show Export in 4K in the dialog only while 2K finals wait for 4K\n'
     '  $("exporterLink").hidden = true;\n'),
]

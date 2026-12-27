"""Hooks for the Film Studio references panel (user 2026-11-25, Pad); apply.py adds them to its HOOKS.

The cast panel becomes References: one section per kind (People, Places, Props, Look, Outfits), one or many
pictures dropped on it or picked at once, each sorted into its kind by a local text model (editor/cf-refs.js). A clip's
references are grouped the same way and take pictures dropped on them. Kept in its own file so the hooks of other
work in apply.py stay apart.
"""

HOOKS = [
    ("editor/editor.js", "references panel import",
     'import * as writer from "./writer.js";\n',
     'import * as writer from "./writer.js";\n// CreativeField: references panel, packs and quick edits (apply.py stamps each module with its content hash)\n'
     'import * as cfRefs from "./cf-refs.js";\nimport * as cfPacks from "./cf-packs.js";\nimport * as cfQuick from "./cf-quickedit.js";\n'
     'import * as cfDrop from "./cf-drop.js";\nimport * as cfCompare from "./cf-compare.js";\nimport * as cfRange from "./cf-range.js";\nimport * as cfBridge from "./cf-bridge.js";\nimport * as cfFrame from "./cf-frame.js";\nimport * as cfSpan from "./cf-span.js";\nimport * as cfRefgen from "./cf-refgen.js";\nimport * as cfCraft from "./cf-craft.js";\nimport * as cfFlow from "./cf-shotflow.js";\nimport * as cfBoard from "./cf-board.js";\n'),
    ("editor/editor.js", "references panel empty",
     "    list.innerHTML = '<p class=\"empty\">Add a picture of a person or place to keep them the same across clips, or a voice for a narrator.</p>';\n",
     "    list.innerHTML = '<p class=\"empty\">Drop pictures here: people, places, props, a look or an outfit. Each is sorted into its kind and stays the same across clips.</p>';  // CreativeField: references panel\n"),
    ("editor/editor.js", "references panel groups",
     "  list.style.display = \"\";\n  list.replaceChildren(...cast.map((person) => {\n",
     "  list.style.display = \"\";\n  cfRefs.group(list, cast, cast.map((person) => {  // CreativeField: references panel\n"),
    ("editor/editor.js", "references panel add",
     'async function addCastMember() {\n  const file = await pickFile($("castFile"));\n  if (!file) return;\n',
     'function cfTools() {  // CreativeField: references panel and packs\n'
     '  return { project: () => state.project, upload: uploadPicture, save, render: renderAll, renderAll, toast, uid, checkpoint,\n'
     '    clipOf, remove: removePerson, undoAction, state, api, postJson, catalogOps, catalogState, assetUrl,\n'
     '    openPanelDialog, drawPanelDialog, quick: cfQuick, flush, adopt, updateQueue, clientId, activeTake, clipOfNote: clipOf, refs: cfRefs, unsaved, selectClip, selectedBin, here: noteTarget, viewUrl, setRange, seek, writer, neighbours, renderClip, placeOnTimeline, FPS, frame: cfFrame, pack: cfPacks.autoPack, rewrite: openRewrite, itemEnd, rippleMove, sceneEnd, select: (id) => { state.person = id; state.clip = null; state.item = null; } };\n}\n\n'
     'async function addCastMember() {\n  const files = await cfRefs.pickMany($("castFile"));  // CreativeField: references panel, several at once\n'
     '  if (files.length) checkpoint();\n  if (files.length) return cfRefs.addPictures(files, cfTools());\n  const file = null;\n  if (!file) return;\n'),
    ("editor/editor.js", "references panel drop",
     '$("addCast").addEventListener("click", addCastMember);\n',
     '$("addCast").addEventListener("click", addCastMember);\n'
     'cfRefs.dropMany($("cast"), (files) => { checkpoint(); cfRefs.addPictures(files, cfTools()); });  // CreativeField: references panel\n'
     'cfRefs.bind(cfTools);\ncfPacks.bind(cfTools);\ncfDrop.bind(cfTools);\ncfCompare.bind(cfTools);\ncfRange.bind(cfTools);\ncfSpan.bind(cfTools);\ncfFlow.bind(cfTools);\ncfFlow.watchEmpty();\ncfFlow.watchClipboard();\n'
     'setTimeout(() => cfBridge.bestWriter(cfTools()), 0);  // CreativeField: the writer dialogs name the model they will use\n'
     '$("cfRefgen").addEventListener("click", () => { $("castMenu").hidePopover?.(); cfRefgen.open($("castAdd"), cfTools()); });\n'
     '$("cfFrame").addEventListener("click", () => { $("generateMenu").hidePopover?.(); cfFrame.fromTimeline(cfTools(), $("generate")); });\n'
     '$("cfPacks").addEventListener("click", () => { $("castMenu").hidePopover?.(); cfPacks.open(); });\n'),
    ("editor/editor.js", "references in a clip title",
     '  title.textContent = "Cast in this clip";\n',
     '  title.textContent = "In this shot";  // CreativeField: references panel; the project\'s References stay on the left\n'),
    ("editor/editor.js", "references in a clip groups",
     '  const hint = document.createElement("p");\n  hint.className = "hint";\n'
     '  hint.textContent = "Write @" + pictured[0].name + " in What happens to place them in the shot.";\n  return [title, picks, hint];\n',
     '  cfRefs.groupPicks(picks, state.project.cast);  // CreativeField: references panel\n'
     '  cfRefs.dropMany(picks, (files) => { checkpoint(); cfRefs.addPictures(files, cfTools(), clip); });\n'
     '  const hint = document.createElement("p");\n  hint.className = "hint";\n'
     '  hint.textContent = pictured.length ? "The project\'s references, all in by default: click one to leave it out of this shot. Write @" + pictured[0].name + " in What happens to place it."\n'
     '    : "Drop pictures here: people, places, props, a look or an outfit. They are sorted and added to this clip.";\n  return [title, picks, hint];\n'),
    ("editor/editor.js", "references in every clip",
     '    ...(state.project.cast?.some((p) => p.file || p.refmod) ? castPicker(clip) : []),\n',
     '    ...(state.project.cast ||= [], castPicker(clip)),  // CreativeField: references panel, a drop place even before the first reference\n'),
    ("editor/index.html", "references panel title",
     '<div class="panel-head cast-head"><h2>Cast</h2>',
     '<!-- CreativeField: references panel -->\n      <div class="panel-head cast-head"><h2>References</h2>'),
    ("editor/index.html", "references panel menu",
     '<button id="addCast" role="menuitem"><b>Add reference</b><span>A picture of a person, a product or a place to keep the same in every clip</span></button>',
     '<button id="addCast" role="menuitem"><b>Add pictures</b><span>People, places, props, a look or an outfit; pick several, each is sorted into its kind</span></button><!-- CreativeField: references panel -->'),
    ("editor/index.html", "reference packs menu",
     '<button id="addFromCatalog" role="menuitem"><b>From the catalog</b><span>Someone you saved in another project, with their pictures and voice</span></button>',
     '<button id="addFromCatalog" role="menuitem"><b>From the catalog</b><span>Someone you saved in another project, with their pictures and voice</span></button>\n'
     '        <button id="cfPacks" role="menuitem"><b>RefPacks</b><span>Save these references as a pack, or use a pack in this project or clip</span></button><!-- CreativeField: reference packs -->\n'
     '        <button id="cfRefgen" role="menuitem"><b>Generate reference</b><span>Describe a person, place, prop, outfit or look, and a model draws it as a reference</span></button><!-- CreativeField: generate a reference -->'),
    ("editor/editor.js", "replace a reference picture",
     '  card.append(words);\n',
     '  card.append(words);\n  if (person.file) cfRefs.dressPortrait(card, person);  // CreativeField: references panel, picture opens the viewer, Replace\n'),
    ("editor/editor.js", "render notes",
     '  return section("Notes" + (open.length ? ", " + open.length + " open" : ""), [...rows, hint], "note");\n',
     '  return section("Notes" + (open.length ? ", " + open.length + " open" : ""), [...cfRefs.notesActions(notes, cfTools()), ...rows, hint], "note");  // CreativeField: render notes\n'),
    ("editor/editor.js", "notes at their mark",
     '    line.addEventListener("click", () => showNoteInList(note.id));\n    return line;\n  }));\n}\n',
     '    line.addEventListener("click", () => showNoteInList(note.id));\n    return line;\n  }));\n'
     '  cfRefs.placeNotes(tag, box, here, rect, noting.active);  // CreativeField: a note sits at its box\n}\n'),
    ("editor/editor.js", "render from a saved note",
     '  toast("Note saved. Agents see it in the summary and with h3.py notes.");\n',
     '  cfRefs.noteSaved(note, cfTools());  // CreativeField: render from the note just saved\n'),
    ("editor/editor.js", "note over a range right after O",
     '  if (!viewing() && span && target.item && state.playhead >= span.a && state.playhead < span.b) {\n',
     '  if (!viewing() && span && target.item && state.playhead >= span.a && state.playhead <= span.b) {  // CreativeField: I, O, N makes a range note\n'),
    ("editor_api.py", "only H3 LoRAs",
     '    return sorted(folder_paths.get_filename_list("loras"), key=str.lower)\n',
     '    from . import cf_loras  # CreativeField: Wan and Qwen LoRAs in the shared folder do nothing on H3\n'
     '    return cf_loras.h3_only(sorted(folder_paths.get_filename_list("loras"), key=str.lower), lambda n: folder_paths.get_full_path("loras", n))\n'),
    ("editor/editor.js", "only H3 LoRAs hint",
     '"From models/loras. Only LoRAs trained on MiniMax H3 have an effect. Star the ones you use, and they list first."',
     '"From models/loras; LoRAs made for other models are left out. Star the ones you use, and they list first." /* CreativeField: only H3 LoRAs */'),
    ("editor_api.py", "open crushed shadows",
     '                    await lay_track(path, job["track"])\n                info = await probe_file(path)\n',
     '                    await lay_track(path, job["track"])\n'
     '                from . import cf_tone  # CreativeField: a crushed take gets the app\'s shadow curve\n'
     '                tone = await cf_tone.tone_take(path, job)\n'
     '                info = await probe_file(path)\n'
     '                info["cf_tone"] = tone\n'),
    ("project.py", "take records its tone",
     '    if info.get("strip"):\n        take["strip"] = info["strip"]\n    return accept_take(project, job["clip"], take)\n',
     '    if info.get("strip"):\n        take["strip"] = info["strip"]\n'
     '    if info.get("cf_tone"):\n        take["cf_tone"] = info["cf_tone"]  # CreativeField: the shadow pass opened this take\n'
     '    return accept_take(project, job["clip"], take)\n'),
    ("h3lora.py", "LoRA update in row blocks",
     '            dx = F.linear(\n'
     '                F.linear(x, down.to(device=x.device, dtype=x.dtype)),\n'
     '                up.to(device=x.device, dtype=x.dtype),\n'
     '            )\n'
     '            out.add_(dx, alpha=scale)\n',
     '            # CreativeField: added in row blocks. At final size one update for every token was a\n'
     '            # temporary as large as the layer output, on a GPU already full, and the worker aborted.\n'
     '            down_w, up_w = down.to(device=x.device, dtype=x.dtype), up.to(device=x.device, dtype=x.dtype)\n'
     '            if not out.is_contiguous():\n'
     '                out.add_(F.linear(F.linear(x, down_w), up_w), alpha=scale)\n'
     '                continue\n'
     '            rows_in, rows_out = x.reshape(-1, x.shape[-1]), out.view(-1, out.shape[-1])\n'
     '            step = max(1, (1 << 25) // max(rows_in.shape[1], rows_out.shape[1]))\n'
     '            for first in range(0, rows_in.shape[0], step):\n'
     '                rows_out[first:first + step].add_(F.linear(F.linear(rows_in[first:first + step], down_w), up_w), alpha=scale)\n'),
    ("project.py", "linked clips say how they join",
     '                                                      if m["id"] in chosen and m.get("refmod") and not m.get("file")])\n'
     '    voice = clip_voice(project, clip)\n',
     '                                                      if m["id"] in chosen and m.get("refmod") and not m.get("file")])\n'
     '    from . import cf_link  # CreativeField: a bridge or extend frames its text and keeps things apart (no morphing)\n'
     '    action = cf_link.linked_action(project, clip, action)\n'
     '    from . import cf_craft  # CreativeField: scale from the references, exact on-screen words, a still camera\n'
     '    action = cf_craft.render_words(project, clip, action)\n'
     '    voice = clip_voice(project, clip)\n'),
    ("project.py", "LoRA trigger words open the prompt",
     '            "prompt": clip_prompt(project, clip), "width": size["width"], "height": size["height"],\n',
     '            "prompt": cf_craft_lead(project, clip, clip_prompt(project, clip)), "width": size["width"], "height": size["height"],  # CreativeField: LoRA trigger words first\n'),
    ("project.py", "LoRA trigger words: import",
     '    hyperflow = is_hyperflow(unet)\n',
     '    hyperflow = is_hyperflow(unet)\n'
     '    from .cf_craft import lead as cf_craft_lead  # CreativeField: a LoRA\'s trigger words open the prompt\n'),
    ("editor/editor.js", "zoom around the playhead",
     '$("zoom").addEventListener("input", (event) => setZoom(Number(event.target.value)));\n'
     '$("tlScroll").addEventListener("wheel", (event) => {\n'
     '  if (!event.ctrlKey && !event.metaKey) return;\n'
     '  event.preventDefault();\n'
     '  const anchor = event.clientX - $("tlScroll").getBoundingClientRect().left;\n'
     '  setZoom(state.zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15), anchor);\n',
     '// CreativeField: zoom keeps the playhead where it is on screen, or brings it to the middle when it was out of view.\n'
     'function cfZoomAtPlayhead(value) {\n'
     '  const scroller = $("tlScroll"), width = scroller.clientWidth;\n'
     '  const at = state.playhead * state.zoom - scroller.scrollLeft;\n'
     '  const anchor = at >= 0 && at <= width ? at : width / 2;\n'
     '  state.zoom = Math.min(12, Math.max(0.1, value));\n'
     '  $("zoom").value = String(state.zoom);\n'
     '  renderTimeline();\n'
     '  scroller.scrollLeft = Math.max(0, state.playhead * state.zoom - anchor);\n'
     '}\n'
     '$("zoom").addEventListener("input", (event) => cfZoomAtPlayhead(Number(event.target.value)));\n'
     '$("tlScroll").addEventListener("wheel", (event) => {\n'
     '  if (!event.ctrlKey && !event.metaKey) return;\n'
     '  event.preventDefault();\n'
     '  cfZoomAtPlayhead(state.zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15));\n'),
    ("editor/editor.js", "a new bridge writes its middle",
     '  document.querySelector("#inspector textarea.big")?.focus();\n}\n\nconst assetUrl = (asset) => viewUrl(asset.file, asset.subfolder);\n',
     '  document.querySelector("#inspector textarea.big")?.focus();\n'
     '  if (mode === "bridge") cfBridge.write(clip, cfTools(), true);  // CreativeField: the writer fills in how it gets there\n'
     '}\n\nconst assetUrl = (asset) => viewUrl(asset.file, asset.subfolder);\n'),
    # The "Write the middle" button beside Rewrite was removed 2026-12-06: Rewrite on a bridge sees both frames
    # (cf-bridge bridgeContext), one text helper instead of two.
    ("project.py", "short source holds what there is",
     '        if item[which] == frame:\n'
     '            side.update({"file": take["file"], "subfolder": take.get("subfolder")})\n'
     '        else:\n'
     '            join_side(project, link, key, item)\n',
     '        if item[which] == frame:\n'
     '            side.update({"file": take["file"], "subfolder": take.get("subfolder")})\n'
     '        else:\n'
     '            join_side(project, link, key, item)\n'
     '    from . import cf_link  # CreativeField: a source shorter than the hold is held as far as it goes\n'
     '    cf_link.fit_hold(project, clip)\n'),
    ("project.py", "hold alignment follows the hold",
     '            "source_video": ["6", 0], "source_audio": ["6", 1], "source_hold": ["6", 2],\n'
     '        })\n',
     '            "source_video": ["6", 0], "source_audio": ["6", 1], "source_hold": ["6", 2],\n'
     '            "align": __import__(__package__ + ".cf_link", fromlist=["x"]).align_for(hold),  # CreativeField: 22 holds on the picture\n'
     '        })\n'),
    ("editor/editor.js", "generate a frame picture at its slot",
     '  slot.append(picture, text);\n  return slot;\n}\n',
     '  ways.prepend(iconButton("sparkle", "Generate a picture for the " + label.toLowerCase(), () => cfFrame.open(clip, side, slot, cfTools())));  // CreativeField: quick frame\n'
     '  slot.append(picture, text);\n  return slot;\n}\n'),
    ("editor/index.html", "generate a frame picture from the timeline",
     '<button id="merge" role="menuitem"><b>Merge with next</b><span>Replace the join with a generated crossing, keeping the scene\'s length</span></button>\n',
     '<button id="merge" role="menuitem"><b>Merge with next</b><span>Replace the join with a generated crossing, keeping the scene\'s length</span></button>\n'
     '        <button id="cfFrame" role="menuitem"><b>Frame picture</b><span>Generate the first frame of the selected clip</span></button><!-- CreativeField: quick frame -->\n'
     '        <button id="cfBoard" role="menuitem"><b>Storyboard</b><span>Sketch every shot that has words and no sketch yet</span></button>\n'),
    ("editor/editor.js", "a bridge has a middle frame picture",
     '  const slots = [["first", "First frame"], ["last", "Last frame"]].filter(([side]) => frameUsable(clip, side));\n',
     '  const slots = [["first", "First frame"], ["last", "Last frame"]].filter(([side]) => frameUsable(clip, side))\n'
     '    .concat(clip.link?.mode === "bridge" ? [["cf_mid", "Middle frame"]] : []);  // CreativeField: a picture of the bridge\n'),
    ("editor/editor.js", "an unrendered clip shows its picture",
     '    } else if (take) {\n      fillFilm(film, item, take, filmHeight);\n    }\n',
     '    } else if (take) {\n      fillFilm(film, item, take, filmHeight);\n'
     '    } else cfFrame.placeholder(film, clip, assetUrl);  // CreativeField: the placeholder shows its frame picture\n'),
    ("editor/editor.js", "viewer shows the frame picture of a source clip",
     '    slate.textContent = job ? "" : "This clip has not been rendered yet. Press Render draft.";\n',
     '    cfFrame.slate(slate, clip, assetUrl, job ? "" : "This clip has not been rendered yet. Press Render draft.");  // CreativeField: its frame picture\n'),
    ("editor/editor.js", "viewer shows the frame picture in the cut",
     '    if (item) slate.textContent = jobFor(item.clip) ? "" : "This clip has not been rendered yet. Select it and press Render draft.";\n',
     '    if (item) cfFrame.slate(slate, clipOf(item.clip), assetUrl, jobFor(item.clip) ? "" : "This clip has not been rendered yet. Select it and press Render draft.");  // CreativeField: its frame picture\n'),
    ("editor/editor.js", "a placeholder renders from what is around it",
     '    act("Render draft", () => renderClip(clip, "draft"), { off: cfRenderOff(clip, busy) }),  // CreativeField: footage\n'
     '    act("Render final", () => renderClip(clip, "final"), { off: cfRenderOff(clip, busy) }),\n',
     '    act("Render draft", () => cfFrame.renderFrom(item, clip, "draft", cfTools()), { off: cfRenderOff(clip, busy) }),  // CreativeField: footage; a placeholder from its picture\n'
     '    act("Render final", () => cfFrame.renderFrom(item, clip, "final", cfTools()), { off: cfRenderOff(clip, busy) }),\n'
     '    ...cfFrame.menuRow(clip, cfTools(), act),\n'),
    ("editor/editor.js", "clip list menu: placeholder render and its picture",
     '    act("Render draft", () => renderClip(clip, "draft"), { off: cfRenderOff(clip, busy) }),  // CreativeField: footage (clip menu)\n'
     '    act("Render final", () => renderClip(clip, "final"), { off: cfRenderOff(clip, busy) }),\n',
     '    act("Render draft", () => { const at = state.project.timeline.find((i) => i.clip === clip.id); return at ? cfFrame.renderFrom(at, clip, "draft", cfTools()) : renderClip(clip, "draft"); }, { off: cfRenderOff(clip, busy) }),  // CreativeField: footage (clip menu); a placeholder from its picture\n'
     '    act("Render final", () => { const at = state.project.timeline.find((i) => i.clip === clip.id); return at ? cfFrame.renderFrom(at, clip, "final", cfTools()) : renderClip(clip, "final"); }, { off: cfRenderOff(clip, busy) }),\n'
     '    ...cfFrame.menuRow(clip, cfTools(), act),\n'),
    ("editor/editor.js", "an unusual view or a crane gets its pictures before it renders",
     '    return;\n  }\n  try {\n    await flush();\n    const body = { clip: clip.id, quality, client_id: clientId };\n',
     '    return;\n  }\n'
     '  const cfEnd = await cfFrame.viewPictures(clip, quality, cfTools());  // CreativeField: an unusual view or a crane holds with its pictures\n'
     '  if (cfEnd === "busy") return;\n'
     '  if (cfEnd) clip = clipOf(clip.id) || clip;\n'
     '  try {\n    await flush();\n    const body = { clip: clip.id, quality, client_id: clientId };\n'),
    ("editor/editor.js", "render all drafts: view pictures first",
     '        await flush();\n        // One batch, so the server can run the clips that share a model one after another.\n',
     '        for (const c of ready) await cfFrame.viewPictures(c, "draft", cfTools());  // CreativeField: unusual views and cranes get their pictures first\n'
     '        await flush();\n        // One batch, so the server can run the clips that share a model one after another.\n'),
    ("editor/editor.js", "viewer menu: its picture",
     '  rows.push("-", act("Note on this frame", startNote, { key: "N", off: shown ? "" : "The viewer shows no rendered frame" }));\n  return rows;\n',
     '  rows.push("-", act("Note on this frame", startNote, { key: "N", off: shown ? "" : "The viewer shows no rendered frame" }));\n'
     '  const cfPicture = cfFrame.menuRow(clip, cfTools(), act);  // CreativeField: a placeholder makes its picture from here too\n'
     '  if (cfPicture.length) rows.push("-", ...cfPicture);\n  return rows;\n'),
    ("editor/editor.js", "panel: make its picture",
     '  row.append(...slots.map(([side, label]) => frameSlot(clip, side, label)));\n  return [row];\n',
     '  row.append(...slots.map(([side, label]) => frameSlot(clip, side, label)));\n'
     '  const cfHead = document.createElement("h3");  // CreativeField: frames get a heading like In this shot (user 2026-11-26)\n'
     '  cfHead.textContent = slots.length === 1 && slots[0][0] === "cf_mid" ? "Middle frame" : "Frames";\n'
     '  return [cfHead, row, ...cfFrame.panelButton(clip, cfTools())];  // CreativeField: a button you can see, not only the slot icon\n'),
    ("editor/editor.js", "a new clip starts with every reference",
     '  const clip = { id: uid("c"), name: "Clip " + number, action: "", camera: "", speaker: "", dialogue: "", sound: "", music: "", seconds: 5, takes: [], active: null };\n',
     '  const clip = { id: uid("c"), name: "Clip " + number, action: "", camera: "", speaker: "", dialogue: "", sound: "", music: "", seconds: 5, takes: [], active: null,\n'
     '    cast: cfRefs.allRefIds(state.project) };  // CreativeField: every reference starts selected; unselect instead\n'),
    ("editor/editor.js", "a new bridge or extension starts with every reference",
     '  if (source.cast?.length) clip.cast = [...source.cast];\n  if (binOf(source.bin)) clip.bin = source.bin;\n  if (track) clip.track = track;\n'
     '  state.project.clips.push(clip);\n  const [first, last] = linkedRange(link, linkedFrames(link, seconds));\n',
     '  if (source.cast?.length) clip.cast = [...source.cast];\n'
     '  else clip.cast = cfRefs.allRefIds(state.project);  // CreativeField: every reference starts selected\n'
     '  if (binOf(source.bin)) clip.bin = source.bin;\n  if (track) clip.track = track;\n'
     '  state.project.clips.push(clip);\n  const [first, last] = linkedRange(link, linkedFrames(link, seconds));\n'),
    ("editor/editor.js", "written shots are made fit to render",
     '        const cast = castIn(shot.action);\n        if (cast.length) clip.cast = cast;\n',
     '        cfRefs.cleanShot(clip, state.project.cast || [], brief.input.value);  // CreativeField: quoted words stay quoted; no "Empty" lines, no "first image", @names\n'
     '        clip.cast = cfRefs.allRefIds(state.project);  // every reference starts selected, as in a new clip\n'
     '        if (Number(each.input.value) > 0) clip.seconds = Number(each.input.value);  // the length asked for wins over the model\'s\n'),
    ("editor/editor.js", "a rewritten shot is made fit to render",
     '      for (const key of writer.FIELDS) live[key] = made[key];\n',
     '      for (const key of writer.FIELDS) live[key] = made[key];\n'
     '      cfRefs.cleanShot(live, state.project.cast || [], directions.input.value);  // CreativeField: quoted words stay quoted; no "Empty" lines, no "first image", @names\n'),
    ("editor/editor.js", "write shots tries twice",
     '      return writer.writeShots({ project: state.project, brief: brief.input.value, count: count.input.value, seconds: each.input.value, pictures });\n',
     '      return cfBridge.bestWriter(cfTools()).then(() => cfRefs.twice(() => writer.writeShots({ project: state.project, brief: brief.input.value + "\\n\\nDirect it like this: " + cfCraft.WRITING, count: count.input.value, seconds: each.input.value, pictures })));  // CreativeField: the best local writer, one quiet retry; the app\'s cinematography layer\n'),
    ("editor/editor.js", "rewrite tries twice",
     '    run: (pictures) => writer.rewrite({ project: state.project, clip, ...neighbours(clip), directions: directions.input.value, pictures }),\n',
     '    run: (pictures) => cfBridge.bestWriter(cfTools()).then(() => cfRefs.twice(() => writer.rewrite({ project: state.project, clip, ...neighbours(clip), directions: (directions.input.value.trim() || "Make it a stronger H3 shot. Keep what it is about, who is in it and what is said.") + " " + cfCraft.WRITING, pictures }), cfRefs.proseShot)),  // CreativeField: the best local writer, one quiet retry, then plain prose; the app\'s cinematography layer\n'),
    ("editor/index.html", "grade: film detail",
     '      soft: slider("Soft finish", [0, 0.3], 0.1, 0.01),  // denoise, a faint mist, a subtle sharpen; 0 is off (cf_grade.SOFT_DEFAULT)\n',
     '      soft: slider("Soft finish", [0, 0.3], 0.1, 0.01),  // denoise, a faint mist, a subtle sharpen; 0 is off (cf_grade.SOFT_DEFAULT)\n'
     '      film: slider("Film detail", [0, 1], 0, 0.05),  // CreativeField: halation around the brightest parts and a gentle vignette (cf_grade.film_graph)\n'),
    ("editor/editor.js", "note marks name their note",
     '    mark.className = "note-mark" + (note.status === "resolved" ? " done" : "");\n',
     '    mark.className = "note-mark" + (note.status === "resolved" ? " done" : "");\n'
     '    mark.dataset.note = note.id;  // CreativeField: marks can be dragged (cf-range.js)\n'),
    ("editor/editor.js", "render notes in a footage clip",
     '      parts.push(section("Footage", [about, edit]));\n',
     '      parts.push(section("Footage", [...cfRefs.notesActions(notesOf(), cfTools(), clip), about, edit]));  // CreativeField: render notes here\n'),
    ("editor/editor.js", "render notes in a shot",
     '  if (state.tab === "shot") parts.push(section("Shot", [\n    happens,\n',
     '  const cfNotes = state.tab === "shot" ? cfRefs.notesActions(notesOf(), cfTools(), clip) : [];  // CreativeField: render notes here\n'
     '  if (cfNotes.length) parts.push(section("Notes", cfNotes, "note"));\n'
     '  if (state.tab === "shot") parts.push(section("Shot", [\n    happens,\n'),
    ("editor/editor.css", "references panel styles",
     '.person { position: relative; }\n',
     '.person { position: relative; }\n'
     '.cf-ref-head { grid-column: 1 / -1; margin: 0; font-size: 11px; font-weight: 600; color: var(--muted); }  /* CreativeField: references panel */\n'
     '.cast { grid-auto-flow: row dense; }\n'
     '.cf-ref-group { grid-column: span var(--n); display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 6px 8px; align-content: start; }\n'
     '.picks { column-gap: 20px; row-gap: 10px; }\n'
     '.cf-pick-group { display: flex; flex-direction: column; gap: 6px; }\n'
     '.cf-pick-row { display: flex; flex-wrap: wrap; gap: 8px; }\n'
     '.menu button > b + span { display: none; }\n'
     '.menu[role="menu"] { width: max-content; min-width: 150px; max-width: 320px; }\n'
     '.person > .cf-tile-x { position: absolute; top: 4px; right: 4px; width: 22px; height: 22px; padding: 0; font-size: 15px; line-height: 1; }\n'
     '.person.cf-sorting { opacity: 0.45; animation: cf-sorting 1.2s ease-in-out infinite alternate; }\n'
     '@keyframes cf-sorting { to { opacity: 0.8; } }\n'
     '.cast.drop-hot, .picks.drop-hot { outline: 1px dashed var(--tungsten); outline-offset: 2px; }\n'
     '.person.drop-hot { border-color: var(--tungsten); }\n'
     '.person:hover .cf-tile-x, .cf-tile-x:focus-visible { opacity: 1; display: grid; place-items: center; }\n'
     '.cf-ref-head { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n'
     '.cf-pack-card { display: flex; flex-direction: column; gap: 14px; padding: 16px 18px; border: 1px solid var(--line); border-radius: var(--radius); }\n'
     '.cf-pack-text { display: grid; gap: 6px; min-width: 0; }\n'
     '.catalog-grid:has(.cf-pack-card) { gap: 16px; }\n'
     '#panelDialog:has(.cf-pack-card) { width: min(92vw, 820px); }\n'
     '.cf-pack-card .cf-pack-strip { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 12px; margin-top: 6px; }\n'
     '.cf-pack-strip figure { margin: 0; display: grid; gap: 6px; min-width: 0; }\n'
     '.cf-pack-strip figcaption { font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n'
     '.cf-pack-card .cf-pack-strip img { width: 100%; height: auto; aspect-ratio: 1; object-fit: cover; border-radius: 6px; }\n'
     '.cf-pack-tools { display: flex; flex-wrap: wrap; gap: 6px; }\n'
     '.cf-pack-tools button, .cf-pack-new button { white-space: nowrap; }\n'
     '.field.cf-pack-new { display: flex; gap: 8px; align-items: center; margin: 8px 0 12px; }\n'
     '.cf-pack-new input { flex: 1; min-width: 0; }\n'
     '.cf-portrait { cursor: zoom-in; }\n'
     '.cf-portrait-text { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; min-width: 0; }\n'
     '.cf-replace { white-space: nowrap; padding: 6px 14px; }\n'
     '.cf-viewer { width: min(92vw, 1400px); height: min(90vh, 1000px); padding: 0; border: 1px solid var(--line); border-radius: var(--radius); background: var(--room); color: var(--text); overflow: hidden; }\n'
     '.cf-viewer[open] { display: flex; flex-direction: column; }\n'
     '.cf-viewer::backdrop { background: rgba(0, 0, 0, 0.7); }\n'
     '.cf-viewer-stage { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; overflow: hidden; cursor: grab; touch-action: none; }\n'
     '.cf-viewer-stage img { display: block; max-width: 100%; max-height: 100%; min-width: 0; min-height: 0; object-fit: contain; transform-origin: center; user-select: none; }\n'
     '.cf-viewer-bar { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-top: 1px solid var(--line); }\n'
     '.cf-viewer-bar b { flex: 1; font-weight: 600; }\n'
     '.cf-viewer-stage { position: relative; }\n'
     '.cf-viewer-stage.annotating { cursor: crosshair; }\n'
     '.cf-annot-layer { position: absolute; }\n'
     '.cf-annot-box { position: absolute; border: 2px solid var(--tungsten); background: rgba(255, 255, 255, 0.06); border-radius: 2px; }\n'
     '.cf-annot-box[data-n]::before { content: attr(data-n); position: absolute; top: -22px; left: -2px; padding: 1px 6px; font-size: 12px; font-weight: 600; color: var(--room); background: var(--tungsten); border-radius: 4px; }\n'
     '.cf-annot-list { display: grid; gap: 6px; padding: 0 14px; }\n'
     '.cf-annot-list:not(:empty) { padding-top: 10px; }\n'
     '.cf-annot-row { display: flex; align-items: center; gap: 8px; }\n'
     '.cf-annot-row input { flex: 1; min-width: 0; max-width: 640px; padding: 6px 10px; color: var(--text); background: var(--room); border: 1px solid var(--line); border-radius: var(--radius); }\n'
     '.cf-annot-row > b { flex: none; width: 22px; text-align: center; color: var(--tungsten); }\n'
     '.cf-annot-row > button { flex: none; }\n'
     '.cf-notes-render { display: flex; align-items: center; gap: 8px; margin: 0 0 10px; }\n'
     '.block.rendering::after { content: ""; position: absolute; inset: 0; pointer-events: none; z-index: 3;\n'
     '  background: linear-gradient(100deg, transparent 35%, rgba(255, 255, 255, 0.09) 50%, transparent 65%);\n'
     '  background-size: 250% 100%; animation: cf-shimmer 2.4s linear infinite; }\n'
     '@keyframes cf-shimmer { from { background-position: 125% 0; } to { background-position: -125% 0; } }\n'
     '@media (prefers-reduced-motion: reduce) { .block.rendering::after { animation: none; } }\n'
     '.block.drop-hot { border-color: var(--tungsten); }\n'
     '#clips.drop-hot, #tlContent.drop-hot { outline: 1px dashed var(--tungsten); outline-offset: -3px; }\n'
     '.cf-notes-render span { flex: 1; min-width: 0; font-weight: 600; }\n'
     '.cf-annot-layer { overflow: visible; }\n'
     '.cf-annot-note { position: absolute; z-index: 1; display: flex; align-items: center; gap: 6px; width: min(340px, 90%); margin: 8px 0; cursor: auto; }\n'
     '.cf-annot-note input { flex: 1; min-width: 0; padding: 8px 14px; color: var(--text); background: rgba(20, 22, 26, 0.92); border: 1px solid var(--line); border-radius: 999px; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4); }\n'
     '.cf-annot-note input:focus { border-color: var(--tungsten); outline: none; }\n'
     '.cf-annot-remove { flex: none; width: 28px; height: 28px; padding: 0; border-radius: 50%; background: rgba(20, 22, 26, 0.92); }\n'
     '.cf-annot-box[data-n]::before { border-radius: 999px; min-width: 20px; text-align: center; }\n'
     '.cf-annot-box.note-above[data-n]::before { top: auto; bottom: -22px; }\n'
     '.cf-viewer { position: relative; }\n'
     '.cf-viewer-close { position: absolute; top: 10px; right: 10px; width: 34px; height: 34px; padding: 0; font-size: 20px; line-height: 1; border-radius: 50%; background: rgba(0, 0, 0, 0.55); z-index: 2; }\n'
     '.cf-viewer-stage img { max-width: none; max-height: none; }\n'
     '.person:hover .cf-tile-open, .cf-tile-open:focus-visible { opacity: 1; display: grid; place-items: center; }\n'
     '.person > .cf-tile-open { position: absolute; top: 4px; left: 4px; right: auto; width: 22px; height: 22px; padding: 0; font-size: 13px; line-height: 1; }\n'
     '.cf-tile-open:hover { background: var(--tungsten); color: var(--room); }\n'
     '.inspector .cf-notes-render { margin: 4px 0 12px; }\n'
     '.cf-frame-bubble { position: fixed; z-index: 60; display: grid; gap: 10px; padding: 14px; border: 1px solid var(--line); border-radius: 14px; background: var(--panel, #1b1d21); color: var(--text); box-shadow: 0 14px 40px rgba(0, 0, 0, 0.5); transform-origin: 50% 0; animation: cf-bubble-in 0.16s ease-out; }\n'
     '.cf-frame-bubble.above { transform-origin: 50% 100%; }\n'
     '@keyframes cf-bubble-in { from { opacity: 0; transform: scale(0.92); } to { opacity: 1; transform: none; } }\n'
     '.cf-frame-bubble textarea { width: 100%; resize: vertical; min-height: 72px; padding: 8px 10px; color: var(--text); background: var(--room); border: 1px solid var(--line); border-radius: var(--radius); font: inherit; }\n'
     '.cf-frame-row { display: flex; gap: 8px; align-items: center; }\n'
     '.cf-frame-row select { flex: 1; min-width: 0; }\n'
     '.cf-frame-status { display: none; position: relative; height: 22px; border-radius: 999px; overflow: hidden; background: var(--room); }\n'
     '.cf-frame-bubble.working .cf-frame-status { display: block; }\n'
     '.cf-frame-status i { position: absolute; inset: 0 auto 0 0; width: 0; background: color-mix(in srgb, var(--tungsten) 45%, transparent); transition: width 0.3s; }\n'
     '.cf-frame-status i.unknown { width: 35%; animation: cf-frame-wait 1.2s ease-in-out infinite alternate; }\n'
     '@keyframes cf-frame-wait { from { left: 0; } to { left: 65%; } }\n'
     '.cf-frame-status span { position: relative; display: block; padding: 0 10px; font-size: 12px; line-height: 22px; }\n'
     '.slot.cf-plop .picture img { animation: cf-plop 0.45s cubic-bezier(0.2, 1.6, 0.4, 1); }\n'
     '@keyframes cf-plop { 0% { transform: scale(0.4); opacity: 0; } 70% { transform: scale(1.06); opacity: 1; } 100% { transform: scale(1); } }\n'
     '@media (prefers-reduced-motion: reduce) { .cf-frame-bubble, .slot.cf-plop .picture img, .cf-frame-status i.unknown { animation: none; } }\n'
     '.cf-span-ghost { position: absolute; top: 4px; bottom: 4px; z-index: 3; display: grid; place-items: center; border: 1px dashed var(--tungsten); border-radius: 6px; background: color-mix(in srgb, var(--tungsten) 18%, transparent); color: var(--text); font-size: 12px; font-weight: 600; pointer-events: none; }\n'
     '.block.cf-span-new { animation: cf-plop 0.4s cubic-bezier(0.2, 1.6, 0.4, 1); transform-origin: 50% 50%; }\n'
     '#laneV { cursor: crosshair; }\n'
     '.slate .cf-slate-picture { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }\n'
     '.slate .cf-slate-note { position: absolute; left: 50%; bottom: 14px; translate: -50% 0; padding: 4px 12px; font-size: 12px; color: var(--text); background: rgba(0, 0, 0, 0.6); border-radius: 999px; }\n'
     'body.cf-panning, body.cf-panning * { cursor: grabbing !important; user-select: none; }\n'
     '.cf-frame-refs { display: flex; align-items: center; gap: 8px; font-size: 12px; cursor: pointer; }\n'
     '.cf-frame-refs span { display: flex; gap: 4px; margin-left: auto; }\n'
     '.cf-frame-refs img { width: 26px; height: 26px; object-fit: cover; border-radius: 6px; }\n'
     '.cf-make-picture { align-self: flex-start; margin: 2px 0 8px; white-space: nowrap; }\n'
     '.cf-frame-bubble { gap: 14px; padding: 16px; overflow: visible; }\n'
     '.cf-frame-bubble .cf-frame-row { margin-top: 2px; gap: 10px; }\n'
     '.cf-frame-bubble::before { content: ""; position: absolute; left: var(--arrow-x, 50%); top: -7px; width: 12px; height: 12px; margin-left: -6px; transform: rotate(45deg);\n'
     '  background: inherit; border-left: 1px solid var(--line); border-top: 1px solid var(--line); }\n'
     '.cf-frame-bubble.above::before { top: auto; bottom: -7px; border: 0; border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); }\n'
     '.cf-frame-bubble.beside::before { left: auto; right: -7px; top: var(--arrow-y, 50%); margin: -6px 0 0; border: 0; border-top: 1px solid var(--line); border-right: 1px solid var(--line); }  /* CreativeField: the bubble beside its slot */\n'
     '.cf-frame-bubble.beside textarea { min-height: 120px; }\n'
     ':root { --cf-ref: 84px; }  /* one size for reference squares in both side panels (user 2026-11-26) */\n'
     '.cf-ref-group { grid-template-columns: repeat(var(--n), var(--cf-ref)); justify-content: start; }\n'
     '#cast .person { width: var(--cf-ref); }\n'
     '#cast { min-height: calc(var(--cf-ref) + 58px); max-height: 50%; }  /* at least one whole row with its names */\n'
     '#clips { flex: 1 1 0; min-height: 110px; }\n'
     '#cast .person img { width: var(--cf-ref); height: var(--cf-ref); object-fit: cover; }\n'
     '.cf-pick-flat { gap: 8px; }\n'
     '.picks .pick { position: relative; flex-direction: column; align-items: center; gap: 4px; width: var(--cf-ref); padding: 0; border-radius: 6px; background: transparent; }\n'
     '.picks .pick img, .picks .pick .mod-mark { width: var(--cf-ref); height: var(--cf-ref); border-radius: 4px; }\n'
     '.picks .pick span { max-width: var(--cf-ref); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n'
     '.picks .pick:not(.on) { opacity: 0.38; }\n'
     '.picks .pick:not(.on):hover { opacity: 0.7; }\n'
     '.picks .pick.on::after { content: "\\2713"; position: absolute; top: 1px; right: 1px; width: 15px; height: 15px; display: grid; place-items: center; font-size: 10px; font-weight: 700; color: var(--room); background: var(--tungsten); border-radius: 50%; }\n'
     '.cf-frame-models { display: flex; flex-wrap: wrap; gap: 6px; }\n'
     '.cf-refgen-name { width: 100%; padding: 8px 10px; color: var(--text); background: var(--room); border: 1px solid var(--line); border-radius: var(--radius); font: inherit; }\n'
     '.cf-frame-models button { padding: 5px 11px; font-size: 12px; border-radius: 999px; }\n'
     '.cf-frame-models button[aria-pressed="true"] { color: var(--room); background: var(--tungsten); border-color: var(--tungsten); }\n'
     '.cf-frame-row { justify-content: flex-end; }\n'
     '.film.cf-placeholder { background-size: cover; background-position: center; opacity: 0.85; }\n'
     '.cf-range-grip { position: absolute; top: 0; height: var(--cf-ruler, 22px); pointer-events: auto; touch-action: none; }\n'
     '.cf-range-move { left: 6px; right: 6px; cursor: grab; }\n'
     '.cf-range-a, .cf-range-b { width: 12px; cursor: ew-resize; }\n'
     '.cf-range-a { left: -7px; }\n'
     '.cf-range-b { right: -7px; }\n'
     '.cf-range-a::after, .cf-range-b::after { content: ""; position: absolute; top: 3px; bottom: 3px; left: 4px; width: 4px; border-radius: 2px; background: var(--tungsten); }\n'
     '.ruler .note-mark { cursor: grab; touch-action: none; }\n'
     'body.cf-range-dragging, body.cf-range-dragging * { cursor: grabbing !important; user-select: none; }\n'
     '.screen video.cf-before { visibility: visible; z-index: 2; inset: auto; }\n'
     '.cf-before-label { position: absolute; top: 10px; left: 10px; z-index: 3; padding: 3px 10px; font-size: 12px; font-weight: 600; color: var(--room); background: var(--tungsten); border-radius: 999px; pointer-events: none; }\n'
     '#inspector .frames { grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 10px; }  /* CreativeField: frame slots, large and clickable (user 2026-11-26) */\n#inspector .slot { display: grid; gap: 6px; align-items: start; padding: 0; }\n#inspector .slot .picture { width: 100%; height: auto; max-width: none; aspect-ratio: var(--frame, 1.7778); border: 1px dashed var(--line); border-radius: 4px; background: var(--cf-well, var(--room)); cursor: pointer; }\n#inspector .slot:not(.set) .picture:hover { border-color: var(--line-hi); color: var(--text); }\n#inspector .slot .ways { opacity: 0; transition: opacity 0.12s; }\n#inspector .slot:hover .ways, #inspector .slot .ways:focus-within { opacity: 1; }\n#inspector .slot.set .picture { border: 1px solid var(--line); }\n#inspector .slot.set .picture:hover { border-color: var(--line-hi); }\n#inspector .slot .picture img { object-fit: cover; cursor: zoom-in; }\n#inspector .slot .picture .ic { width: 20px; height: 20px; opacity: 0.5; }\n#inspector .slot-text { display: flex; align-items: center; justify-content: space-between; gap: 4px; min-width: 0; }\n#inspector .slot-name { font-size: 11px; color: var(--muted); }\n#writer .exporter-foot { justify-content: flex-end; gap: 8px; }  /* CreativeField: writer dialog, one leading action */\n#writer .exporter-foot .spacer { display: none; }\n#writer .exporter-foot #writerUse[hidden] { display: none; }\n#writer label, #writer .writer-pictures-head { font-size: 11px; color: var(--muted); font-weight: 400; }\n#writer .writer-pictures { padding: 0; margin: 14px 0 10px; }\n#writer .writer-pictures .hint { display: none; }\n#writer .writer-thumbs { gap: 10px; }\n#writer .writer-thumb { width: 72px; }\n#writer .writer-thumb img { width: 72px; height: 72px; border-radius: 10px; }\n#writer .writer-thumb-add { width: 72px; height: 72px; padding: 6px; border: 1px dashed var(--line); border-radius: 10px; background: transparent; color: var(--muted); font-size: 11px; }\n#writer .writer-thumb-add:hover { border-color: var(--line-hi); color: var(--text); background: var(--raised); }\n#writer .writer-using { margin: 6px 0 0; font-size: 11px; color: var(--muted); }\n#writer .writer-using button { padding: 2px 8px; font-size: 11px; }\n'),
    ('editor/editor.js', "edge scroll: a drag follows the timeline's scroll",
     '    const origin = { x: event.clientX, start: item.start, in: item.in, out: item.out };\n',
     '    const origin = { x: event.clientX, start: item.start, in: item.in, out: item.out };\n    const cfScroll = cfFlow.follow($("tlScroll"), (ev) => move(ev));  // CreativeField: the timeline scrolls at its edges while dragging\n'),
    ('editor/editor.js', 'edge scroll: the scroll counts as movement',
     '    const move = (ev) => {\n      const delta = Math.round((ev.clientX - origin.x) / state.zoom);\n',
     '    const move = (ev) => {\n      const delta = Math.round((ev.clientX - origin.x + cfScroll.scrolled()) / state.zoom);  // CreativeField: edge scroll\n'),
    ('editor/editor.js', 'edge scroll: stops on release',
     '    const up = () => {\n      window.removeEventListener("pointermove", move);\n      window.removeEventListener("pointerup", up);\n      showClipDrop(null);\n',
     '    const up = () => {\n      cfScroll.stop();  // CreativeField: edge scroll\n      window.removeEventListener("pointermove", move);\n      window.removeEventListener("pointerup", up);\n      showClipDrop(null);\n'),
    ('editor/editor.js', 'gap: a shot where no bridge can be made',
     '    if (space < 40 || !bridgeable(before, after)) continue;\n',
     '    const cfBridgeable = bridgeable(before, after);  // CreativeField: a gap next to an unrendered clip offers a new shot\n    if (space < 40) continue;\n'),
    ('editor/editor.js', 'gap: what the button does',
     '    const what = "Generate a bridge: a clip that connects " + clipOf(before.clip).name + " to " + clipOf(after.clip).name;\n',
     '    const what = cfBridgeable ? "Generate a bridge: a clip that connects " + clipOf(before.clip).name + " to " + clipOf(after.clip).name\n      : "Add a shot between " + clipOf(before.clip).name + " and " + clipOf(after.clip).name + ", and write what it is";  // CreativeField: the gap says what it adds\n'),
    ('editor/editor.js', 'gap: its label',
     '      label.textContent = "Generate a bridge";\n',
     '      label.textContent = cfFlow.gapLabel(cfBridgeable);  // CreativeField: bridge or new shot\n'),
    ('editor/editor.js', 'gap: a new shot fills it',
     '    go.addEventListener("click", () => {\n      state.clip = before.clip;\n      state.item = before.id;\n      state.gap = null;\n      addLinked("bridge");\n',
     '    go.addEventListener("click", () => {\n      if (!cfBridgeable) return cfFlow.addShot(before, after, cfTools());  // CreativeField: a new shot, then Write\n      state.clip = before.clip;\n      state.item = before.id;\n      state.gap = null;\n      addLinked("bridge");\n'),
    ('editor/editor.js', 'writer: Write leads until there is something to use',
     '  $("writerUse").textContent = job.use(null);\n  $("writerUse").disabled = true;\n',
     '  $("writerUse").textContent = job.use(null);\n  $("writerUse").disabled = true;\n  $("writerUse").hidden = true;  // CreativeField: a disabled primary looked like the next step and did nothing (user 2026-11-26)\n  $("writerGo").className = "primary";\n'),
    ('editor/editor.js', 'writer: then Use it leads',
     '      $("writerUse").disabled = false;\n      $("writerGo").textContent = "Write again";\n',
     '      $("writerUse").disabled = false;\n      $("writerGo").textContent = "Write again";\n      $("writerUse").hidden = false;  // CreativeField: the result is there, so Use it is the next step\n      $("writerGo").className = "quiet";\n'),
    ('editor/editor.js', 'writer: Ctrl+Enter writes or uses',
     '  $("writer").showModal();\n  $("writerAsk").querySelector("textarea")?.focus();\n',
     '  $("writer").showModal();\n  $("writerAsk").querySelector("textarea")?.focus();\n  $("writerAsk").onkeydown = (event) => {  // CreativeField: Ctrl+Enter writes, and uses what is written\n    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); (writing.made ? $("writerUse") : $("writerGo")).click(); }\n  };\n'),
    ('editor/editor.js', 'writer: the model in one quiet line',
     '  named.textContent = "Uses " + given.model + (writer.provider(given.type).local ? ", run by this ComfyUI." : " on " + writer.provider(given.type).title + ".");\n',
     '  named.textContent = String(given.model).replace(/\\.safetensors$/, "").replace(/_/g, " ") + (writer.provider(given.type).local ? " \\u00b7 local" : " \\u00b7 " + writer.provider(given.type).title);  // CreativeField: one quiet line\n'),
    ('editor/editor.js', 'frame slot: the picture opens like a reference',
     '    picture.append(image);\n    slot.title = "Drop a picture here to replace the " + label.toLowerCase();\n',
     '    picture.append(image);\n    slot.title = "Drop a picture here to replace the " + label.toLowerCase();\n    image.title = "Open the " + label.toLowerCase() + ": zoom, upscale, annotate or replace";  // CreativeField: edits like every reference\n    image.addEventListener("click", () => cfRefs.view({ id: clip.id + ":" + side, name: label }, cfRefs.frameHolder(clip, side, label)));\n'),
    ('editor/editor.js', 'frame slot: an empty one generates its picture',
     '    picture.append(icon("picture"));\n    slot.title = "Drop a picture here to start or end the shot on it";\n',
     '    picture.append(icon("picture"));\n    slot.title = "Drop a picture here to start or end the shot on it";\n    picture.title = "Generate the " + label.toLowerCase();  // CreativeField: the empty frame is the button for its picture\n    picture.addEventListener("click", () => cfFrame.open(clip, side, slot, cfTools()));\n'),
    ('editor/writer.js', 'writer: the frame pictures ask it for a shot sheet',
     'async function ask(given, system, user, pictures = []) {\n',
     'export async function ask(given, system, user, pictures = []) {  // CreativeField: the frame pictures ask it for a shot sheet (cf-sheet.js)\n'),
    ('editor/editor.js', 'alt-drag duplicates a clip',
     '    const slipping = event.altKey && !edge;\n',
     '    const cfCopy = event.altKey && !event.shiftKey && !edge;  // CreativeField: Alt-drag leaves the clip and drops a copy (Premiere); Alt+Shift slips\n    const slipping = event.altKey && event.shiftKey && !edge;\n'),
    ('editor/editor.js', 'alt-drag: no swap while copying',
     '        drop = clipDropTarget(item, ev, slipping || ev.altKey);\n',
     '        drop = clipDropTarget(item, ev, (slipping || ev.altKey) && !cfCopy);  // CreativeField: a copy inserts, it does not swap\n'),
    ('editor/editor.js', 'alt-drag: the copy lands where the drag ends',
     '      showClipDrop(null);\n      if (changed && drop) {\n',
     '      showClipDrop(null);\n      if (cfCopy && changed) {  // CreativeField: the original goes back, a copy goes where the drag ended\n        const at = drop && !drop.swap ? drop.at : item.start;\n        item.start = origin.start; item.in = origin.in; item.out = origin.out;\n        cfFlow.duplicate(item, at, cfTools());\n        return;\n      }\n      if (changed && drop) {\n'),
    ('editor/index.html', 'shortcuts: Alt-drag copies, Alt+Shift slips, Ctrl+C/V',
     '    <dt>Alt+drag</dt><dd>Slip a clip on the timeline</dd>\n',
     '    <dt>Alt+drag</dt><dd>Copy a clip to where the drag ends</dd><!-- CreativeField: Alt-drag copies, as in Premiere -->\n    <dt>Alt+Shift+drag</dt><dd>Slip a clip on the timeline</dd>\n    <dt>Ctrl+C, Ctrl+V</dt><dd>Copy the selected clip, paste it at the playhead</dd>\n'),
    ('editor/editor.js', 'slip hint names Alt+Shift',
     '        + "Drag the window, Alt-drag the clip, or press , and . to show another part. The clip keeps its place and length.";\n',
     '        + "Drag the window, Alt+Shift-drag the clip, or press , and . to show another part. The clip keeps its place and length.";  // CreativeField: Alt-drag copies now\n'),
    ('project.py', 'one seed for every clip of a film',
     '    if seed in (None, ""):\n        seed = clip.get("seed")\n    if seed in (None, ""):\n        seed = random.randrange(2 ** 31)\n',
     '    if seed in (None, ""):\n        seed = clip.get("seed")\n    if seed in (None, ""):\n        seed = project.get("cf_seed")  # CreativeField: one seed for every clip of a film, kept from its first render (user 2026-11-27)\n    if seed in (None, ""):\n        seed = random.randrange(2 ** 31)\n        project["cf_seed"] = int(seed)\n'),
    ('editor/editor.js', 'storyboard: the menu entry sketches every shot',
     '$("cfFrame").addEventListener("click", () => { $("generateMenu").hidePopover?.(); cfFrame.fromTimeline(cfTools(), $("generate")); });\n',
     '$("cfFrame").addEventListener("click", () => { $("generateMenu").hidePopover?.(); cfFrame.fromTimeline(cfTools(), $("generate")); });\n$("cfBoard").addEventListener("click", () => { $("generateMenu").hidePopover?.(); cfBoard.storyboard(cfTools()); });  // CreativeField: storyboard sketches\n'),
    ('editor/editor.js', 'the URL names the open project',
     '  try { localStorage.setItem("h3take.project", folder); } catch (_) {}\n',
     '  try { localStorage.setItem("h3take.project", folder); } catch (_) {}\n  try { const here = new URL(location.href); here.searchParams.set("project", folder); history.replaceState(history.state, "", here); } catch (_) {}  // CreativeField: the URL names the open project (Grade and Finish read it; a reload keeps it)\n'),
    # Undo and redo arrows beside the timeline tools (user 2026-11-27): the editor's own undo stack, which until now
    # only Ctrl+Z / Ctrl+Shift+Z and the Undo in a toast reached. Each arrow is off while its stack is empty.
    ('editor/index.html', 'undo and redo arrows',
     '      <div class="group" role="group" aria-label="Edit">\n',
     '      <div class="group" role="group" aria-label="History"><!-- CreativeField: undo and redo arrows -->\n'
     '        <button id="cfUndo" class="tool" aria-label="Undo" data-tip="Undo (Ctrl+Z)" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7.5L5 11.5l4 4"/><path d="M5.5 11.5H14a5 5 0 0 1 0 10h-2"/></svg></button>\n'
     '        <button id="cfRedo" class="tool" aria-label="Redo" data-tip="Redo (Ctrl+Shift+Z)" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 7.5l4 4-4 4"/><path d="M18.5 11.5H10a5 5 0 0 0 0 10h2"/></svg></button>\n'
     '      </div>\n'
     '      <div class="group" role="group" aria-label="Edit">\n'),
    ('editor/editor.js', 'undo and redo arrows state',
     '  redo = [];\n}\n\nfunction restore(from, to) {\n',
     '  redo = [];\n  cfHistory();\n}\n\n'
     'function cfHistory() {  // CreativeField: undo and redo arrows, off while their stack is empty\n'
     '  const back = document.getElementById("cfUndo"), forward = document.getElementById("cfRedo");\n'
     '  if (back) back.disabled = !undo.length;\n  if (forward) forward.disabled = !redo.length;\n}\n\n'
     'function restore(from, to) {\n'),
    ('editor/editor.js', 'undo and redo arrows refresh',
     '  $("closeGap").disabled = !state.gap;\n}\n',
     '  $("closeGap").disabled = !state.gap;\n  cfHistory();  // CreativeField: undo and redo arrows\n}\n'),
    ('editor/editor.js', 'undo and redo arrows click',
     '$("split").addEventListener("click", splitAtPlayhead);\n',
     '$("split").addEventListener("click", splitAtPlayhead);\n'
     '$("cfUndo").addEventListener("click", () => { restore(undo, redo); cfHistory(); });  // CreativeField: undo and redo arrows\n'
     '$("cfRedo").addEventListener("click", () => { restore(redo, undo); cfHistory(); });\n'),
    # Upscale an approved draft (user 2026-11-27: "so many drafts were already great, only sharper with more pixels"):
    # a standard draft is already the finished picture at 1472x832, and a fresh final re-rolls it. The upscaler
    # enlarges the take as it is, so drafts may be upscaled like finals; the result is a final-quality take.
    ('project.py', 'upscale an approved draft',
     '    if source.get("quality") == "draft" and clip.get("kind") != "footage":\n        raise ValueError("%s is a draft. Render a final first, then upscale it" % clip["name"])\n',
     '    # CreativeField: an approved draft is upscaled as it is (user 2026-11-27); a final would re-roll its picture\n'),
    ('editor/editor.js', 'upscale an approved draft (button)',
     '    if (shown && shown.quality === "final" && !shown.upscaled && upscalers.length) {\n',
     '    if (shown && (shown.quality === "final" || shown.quality === "draft") && !shown.upscaled && upscalers.length) {  // CreativeField: approved drafts upscale too\n'),
    # A final keeps the approved draft (cf_fromdraft.py, user 2026-11-27): the draft's own latents redrawn larger.
    ('nodes.py', 'final from draft: hold latent node',
     "# The editor's graphs name each node's twin, an id no other pack registers (see twins.py).\n",
     'from . import cf_fromdraft  # CreativeField: final from an approved draft, its saved latents as the first pass\n'
     'NODE_CLASS_MAPPINGS["H3HoldLatent"] = cf_fromdraft.node()\n'
     'NODE_DISPLAY_NAME_MAPPINGS["H3HoldLatent"] = "H3 Hold Latent"\n'
     "# The editor's graphs name each node's twin, an id no other pack registers (see twins.py).\n"),
    ('project.py', 'final from draft: import',
     '    from . import cf_studio  # CreativeField: sound fades\n',
     '    from . import cf_studio  # CreativeField: sound fades\n    from . import cf_fromdraft  # CreativeField: final from an approved draft\n'),
    ('project.py', 'final from draft: import (flat)',
     '    import cf_studio  # CreativeField: sound fades\n',
     '    import cf_studio  # CreativeField: sound fades\n    import cf_fromdraft  # CreativeField: final from an approved draft\n'),
    ('project.py', 'final from draft: route',
     '    graph = render_graph(project, folder, clip, take, quality, int(seed), available, patches)\n',
     '    graph = render_graph(project, folder, clip, take, quality, int(seed), available, patches)\n'
     '    cf_draft = cf_fromdraft.source_take(project, clip, quality, active_take)  # CreativeField: a final keeps the approved draft\n'
     '    if cf_draft:\n        graph = cf_fromdraft.route(graph, cf_draft)\n'),
    # @references in What happens (user 2026-11-27, editor/cf-mentions.js): a reference card adds or takes out its
    # @Name as it goes in or out of the shot, @ opens the references to pick one, mentions show in the accent colour.
    ('editor/editor.js', '@references: import',
     'import * as cfBoard from "./cf-board.js";\n',
     'import * as cfBoard from "./cf-board.js";\nimport * as cfMentions from "./cf-mentions.js";  // CreativeField: @references in What happens\n'),
    ('editor/editor.js', '@references: a card adds or takes out its mention',
     '      checkpoint();\n      clip.cast = on ? clip.cast.filter((id) => id !== person.id) : [...(clip.cast || []), person.id];\n      save();\n',
     '      checkpoint();\n      const now = (clip.cast || []).includes(person.id);  // CreativeField: read at the click; the @Name in What happens follows the card\n'
     '      clip.cast = now ? clip.cast.filter((id) => id !== person.id) : [...(clip.cast || []), person.id];\n'
     '      clip.action = cfMentions.toggled(clip.action, person.name, !now);\n      save();\n'),
    ('editor/editor.js', '@references: the text field',
     '  happensLabel.append(rewriteButton(clip));\n',
     '  happensLabel.append(rewriteButton(clip));\n'
     '  cfMentions.attach(happens.querySelector("textarea"), {  // CreativeField: @references in What happens\n'
     '    cast: () => (state.project.cast || []).filter((p) => p.file || p.refmod), picture: (m) => (m.file ? assetUrl(m) : ""),\n'
     '    chosen: (m) => { if (!(clip.cast || []).includes(m.id)) { clip.cast = [...(clip.cast || []), m.id]; save(); } cfMentions.markPick(document, m, true); },\n'
     '  });\n'),
    ('editor/editor.css', '@references styles',
     '.field textarea.big { min-height: 132px; line-height: 1.5; }\n',
     '.field textarea.big { min-height: 132px; line-height: 1.5; }\n'
     '.cf-mention-box { position: relative; background: var(--room); border-radius: var(--radius); }  /* CreativeField: @references */\n'
     '.cf-mention-back { position: absolute; top: 0; left: 0; box-sizing: border-box; overflow: hidden; white-space: pre-wrap; overflow-wrap: break-word; color: var(--text); border-style: solid; border-color: transparent; pointer-events: none; }\n'
     '.field textarea.cf-mention-area { position: relative; display: block; background: transparent; color: transparent; caret-color: var(--text); }\n'
     '.cf-mention-back mark.cf-mention { background: none; color: var(--tungsten); }\n'
     '.cf-mention-menu { position: absolute; z-index: 30; display: grid; gap: 2px; min-width: 180px; max-width: 260px; max-height: 240px; overflow: auto; padding: 4px; background: var(--raised); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4); }\n'
     '.cf-mention-menu[hidden] { display: none; }\n'
     '.cf-mention-row { display: flex; align-items: center; gap: 8px; padding: 4px 6px; background: none; border: 0; border-radius: 4px; color: var(--text); text-align: left; }\n'
     '.cf-mention-row.on, .cf-mention-row:hover { background: var(--hover); }\n'
     '.cf-mention-row img { width: 28px; height: 28px; object-fit: cover; border-radius: 4px; }\n'),
    # One click to the finished film (user 2026-11-27: every project gets this quality out of the box): Render all
    # finals turns every draft into a final that keeps its picture (cf_fromdraft), and Export finishes first when the
    # project was never finished or its matches no longer fit its takes (cf_api.auto_finish).
    ('editor_api.py', 'export finishes first',
     '    if body.get("plan"):\n        return web.json_response({"plan": plan, "name": name})\n    paths = {}\n',
     '    if body.get("plan"):\n        return web.json_response({"plan": plan, "name": name})\n'
     '    data = await cf_api.auto_finish(name) or data  # CreativeField: an export is a finished film (house Finish, fresh matches)\n'
     '    paths = {}\n'),
    ('editor/index.html', 'render all finals button',
     '    <button id="renderAll" class="quiet">Render all drafts</button>\n',
     '    <button id="renderAll" class="quiet">Render all drafts</button>\n'
     '    <button id="cfRenderFinals" class="quiet" hidden>Render all finals</button><!-- CreativeField: reached from the project menu -->\n'),
    ('editor/index.html', 'render all finals menu entry',
     '      item("Render all drafts", "Render every clip that is still a draft", click("renderAll")),\n',
     '      item("Render all drafts", "Render every clip that is still a draft", click("renderAll")),\n'
     '      item("Render all finals", "Every draft on the timeline as a final that keeps its picture", click("cfRenderFinals")),  // CreativeField: render all finals\n'),
    ('editor/editor.js', 'render all finals',
     '// Export joins the timeline into one video file. The dialog says what will be in it first.\n',
     '$("cfRenderFinals").addEventListener("click", async () => {  // CreativeField: every draft as a final that keeps its picture (cf_fromdraft)\n'
     '  const drafts = sorted().map((i) => clipOf(i.clip)).filter((c, i, all) => c && all.indexOf(c) === i && activeTake(c)?.quality === "draft" && !jobFor(c.id));\n'
     '  if (!drafts.length) return toast("Every clip on the timeline is already a final.");\n'
     '  const folder = state.folder;\n'
     '  try {\n'
     '    await flush();\n'
     '    await postJson("/project/" + state.folder + "/ops", { ops: drafts.map((c) => ({ op: "render", clip: c.id, quality: "final", client_id: clientId })) });\n'
     '    adopt(await api("/project/" + state.folder));\n'
     '    updateQueue();\n'
     '    renderAll();\n'
     '    toast("Rendering " + drafts.length + (drafts.length === 1 ? " final" : " finals") + " from the drafts. Export finishes the film once they are in.");\n'
     '  } catch (error) {\n'
     '    // The answer may be lost while the finals did start: read the project before offering them again.\n'
     '    const again = async () => { await refreshProject(false).catch(() => {}); $("cfRenderFinals").click(); };\n'
     '    await refreshProject(false).catch(() => {});\n'
     '    if (folder !== state.folder || drafts.every((c) => jobFor(c.id) || activeTake(clipOf(c.id))?.quality !== "draft")) return;\n'
     '    cfProblem.failed("The finals were not started", error, { retry: again });\n'
     '  }\n'
     '});\n'
     '// Export joins the timeline into one video file. The dialog says what will be in it first.\n'),
    # One references box for First frame and Generate reference (user 2026-11-27, editor/cf-imagebox.js).
    ('editor/editor.css', 'image box references styles',
     '.cf-mention-row img { width: 28px; height: 28px; object-fit: cover; border-radius: 4px; }\n',
     '.cf-mention-row img { width: 28px; height: 28px; object-fit: cover; border-radius: 4px; }\n'
     '.cf-refpick { display: grid; gap: 8px; }  /* CreativeField: image box references */\n'
     '.cf-refpick-tiles { display: flex; flex-wrap: wrap; gap: 6px; }\n'
     '.cf-refpick-tile { position: relative; display: grid; gap: 3px; width: 52px; padding: 0; background: none; border: 0; color: var(--muted); font-size: 10px; text-align: center; opacity: 0.4; }\n'
     '.cf-refpick-tile[aria-pressed="true"] { opacity: 1; color: var(--text); }\n'
     '.cf-refpick-tile img { width: 52px; height: 52px; object-fit: cover; border-radius: 6px; border: 2px solid transparent; }\n'
     '.cf-refpick-tile[aria-pressed="true"] img { border-color: var(--tungsten); }\n'
     '.cf-refpick-tile span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }\n'
     '.cf-refpick-x { position: absolute; top: 2px; right: 2px; width: 16px; height: 16px; display: grid; place-items: center; border-radius: 50%; background: rgba(0, 0, 0, 0.6); color: var(--text); font-style: normal; font-size: 12px; line-height: 1; }\n'
     '.cf-refpick-meta { margin: 0; color: var(--muted); font-size: 11px; }\n'
     '.cf-frame-bubble.cf-refpick-drop { outline: 2px dashed var(--tungsten); outline-offset: -6px; }\n'),
    # The image boxes' progress (user 2026-11-27: "no weird bar"): the words centred with a shimmer and three dots
    # lighting up in turn, more room above and below. The bar element stays (the code still sets its width) as the dots.
    ('editor/editor.css', 'image box progress: shimmer words and dots',
     '.cf-frame-bubble.cf-refpick-drop { outline: 2px dashed var(--tungsten); outline-offset: -6px; }\n',
     '.cf-frame-bubble.cf-refpick-drop { outline: 2px dashed var(--tungsten); outline-offset: -6px; }\n'
     '.cf-frame-bubble.working .cf-frame-status { display: flex; }  /* CreativeField: shimmer words and dots, no bar */\n'
     '.cf-frame-status { height: auto; padding: 14px 0 12px; align-items: center; justify-content: center; gap: 12px; background: none; border-radius: 0; overflow: visible; }\n'
     '.cf-frame-status span { padding: 0; line-height: 1.4; font-size: 12px; text-align: center; color: transparent; background: linear-gradient(90deg, var(--muted) 0%, var(--muted) 35%, var(--text) 50%, var(--muted) 65%, var(--muted) 100%); background-size: 250% 100%; -webkit-background-clip: text; background-clip: text; animation: cf-shimmer 2s linear infinite; }\n'
     '.cf-frame-status i, .cf-frame-status i.unknown { order: 2; position: static; flex: none; width: 6px !important; height: 6px; margin-right: 22px; border-radius: 50%; background: var(--muted); box-shadow: 11px 0 0 var(--muted), 22px 0 0 var(--muted); transition: none; animation: cf-dots 1.2s infinite; }\n'
     '@keyframes cf-dots { 0%, 100% { background: var(--tungsten); box-shadow: 11px 0 0 var(--muted), 22px 0 0 var(--muted); } 33% { background: var(--muted); box-shadow: 11px 0 0 var(--tungsten), 22px 0 0 var(--muted); } 66% { background: var(--muted); box-shadow: 11px 0 0 var(--muted), 22px 0 0 var(--tungsten); } }\n'
     '@media (prefers-reduced-motion: reduce) { .cf-frame-status span, .cf-frame-status i { animation: none; } }\n'),
    # The colour card (user 2026-11-27, cf_colour.py, editor/cf-colour.js): five dials and one way of using colour,
    # written into every shot's and still's look; Finish takes its values from the same card. New projects start with
    # the soft natural card.
    ('project.py', 'colour card: import',
     '    from . import cf_fromdraft  # CreativeField: final from an approved draft\n',
     '    from . import cf_fromdraft  # CreativeField: final from an approved draft\n    from . import cf_colour  # CreativeField: the colour card\n'),
    ('project.py', 'colour card: import (flat)',
     '    import cf_fromdraft  # CreativeField: final from an approved draft\n',
     '    import cf_fromdraft  # CreativeField: final from an approved draft\n    import cf_colour  # CreativeField: the colour card\n'),
    ('project.py', 'colour card: shots with references',
     '            project.get("style", ""), action, subjects=cast,\n',
     '            cf_colour.style(project, clip), action, subjects=cast,  # CreativeField: the style with the colour card\n'),
    ('project.py', 'colour card: shots from words',
     '    return compose_prompt(project.get("style", ""), action, **fields)\n',
     '    return compose_prompt(cf_colour.style(project, clip), action, **fields)  # CreativeField: the style with the colour card\n'),
    ('project.py', 'colour card: new projects',
     '        "timeline": [],\n    }\n\n\ndef snap_frames',
     '        "timeline": [],\n        "cf_colour": dict(cf_colour.DEFAULT),  # CreativeField: the soft natural colour card\n    }\n\n\ndef snap_frames'),
    ('editor/editor.js', 'colour card: import',
     'import * as cfMentions from "./cf-mentions.js";  // CreativeField: @references in What happens\n',
     'import * as cfMentions from "./cf-mentions.js";  // CreativeField: @references in What happens\nimport * as cfColour from "./cf-colour.js";  // CreativeField: the colour card\n'),
    ('editor/editor.js', 'colour card: the Look section',
     '    section("Look", [field("Style for every clip", state.project.style, (v) => (state.project.style = v), { area: true })], "look"),\n',
     '    section("Look", [field("Style for every clip", state.project.style, (v) => (state.project.style = v), { area: true }), ...cfColour.section(cfTools())], "look"),  // CreativeField: the colour card\n'),
    ('editor/editor.js', 'colour card: the colour of a shot',
     '    happens,\n    timing,\n',
     '    happens,\n    timing,\n    ...cfColour.beatField(clip, cfTools()),  // CreativeField: the colour script, this shot\'s colour\n'),
    ('editor/editor.css', 'colour card styles',
     '.cf-mention-row img { width: 28px; height: 28px; object-fit: cover; border-radius: 4px; }\n',
     '.cf-mention-row img { width: 28px; height: 28px; object-fit: cover; border-radius: 4px; }\n'
     '.cf-colour-title { display: block; margin: 14px 0 8px; color: var(--text); font-size: 12px; font-weight: 600; }  /* CreativeField: colour card */\n'
     '.cf-colour-label { display: block; margin: 8px 0 5px; color: var(--muted); font-size: 12px; }\n'
     '.cf-colour-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }\n'
     '.cf-colour-preview { margin: 10px 0 0; color: var(--muted); font-size: 11px; line-height: 1.5; }\n'),
    # Every generation keeps its data (cf_genrecord.py, user 2026-11-27): the graph, every text, every file, seed,
    # models, style and colour card go into <clip>_<take>.gen.json beside the video, and the take keeps the name and text.
    ('editor_api.py', 'generation record: write it when the render is queued',
     '    job["id"] = await queue_prompt(graph, client_id)\n    store.add_pending(data, job)\n',
     '    job["id"] = await queue_prompt(graph, client_id)\n'
     '    try:  # CreativeField: every generation keeps its data (cf_genrecord.py), written only for a render that is queued\n'
     '        from . import cf_genrecord\n'
     '    except ImportError:\n'
     '        import cf_genrecord\n'
     '    job["gen"] = cf_genrecord.record(data, os.path.join(root(), folder), job, graph, store.find_clip(data, job["clip"]))\n'
     '    store.add_pending(data, job)\n'),
    # The prompt interpreter (, cf_interpret.py): before a render is planned, the shot's text is read by the
    # local writer when nothing fresh is stored and the queue is empty, so every render path passes it on.
    ('editor_api.py', 'interpreter: read the shot before planning its render',
     '    """Queue one render. patches is the installed patch nodes, for a batch that has read them already."""\n    job, graph = store.plan_render(',
     '    """Queue one render. patches is the installed patch nodes, for a batch that has read them already."""\n'
     '    try:  # CreativeField: the prompt interpreter reads the shot first (cf_interpret.py)\n'
     '        from . import cf_interpret\n'
     '    except ImportError:\n'
     '        import cf_interpret\n'
     '    cf_shot = store.find_clip(data, clip_id)\n'
     '    if cf_shot is not None:\n'
     '        try:\n'
     '            cf_queue, cf_history = cf_interpret.comfy_calls(sys.modules[__name__])\n'
     '            await cf_interpret.ensure(cf_shot, comfy_queue, cf_queue, cf_history, cf_interpret.installed_models(), quality or "draft")\n'
     '        except Exception as error:  # noqa: BLE001 - the render goes ahead with the keyword rules\n'
     '            logging.warning("CreativeField prompt interpreter: %s", error)\n'
     '    job, graph = store.plan_render('),
    # Other programs on the GPU (user 2026-11-28,, cf_gpu.py): Ollama's models are paused before the render is
    # queued and loaded again once the queue is empty (on by default); the job says which (the editor shows it).
    ('editor_api.py', 'gpu: free Ollama before a render',
     '    job["id"] = await queue_prompt(graph, client_id)\n    try:  # CreativeField: every generation keeps its data',
     '    try:  # CreativeField: other programs on the GPU (cf_gpu.py): Ollama paused, loaded again when the queue is empty\n'
     '        from . import cf_gpu\n'
     '    except ImportError:\n'
     '        import cf_gpu\n'
     '    job["gpu"] = await cf_gpu.before_render(root(), comfy_queue)\n'
     '    job["id"] = await queue_prompt(graph, client_id)\n    try:  # CreativeField: every generation keeps its data'),
    ('editor/editor.js', 'gpu: import',
     'import * as cfColour from "./cf-colour.js";  // CreativeField: the colour card\n',
     'import * as cfColour from "./cf-colour.js";  // CreativeField: the colour card\nimport * as cfGpu from "./cf-gpu.js";  // CreativeField: other programs on the GPU\n'),
    ('editor/editor.js', 'gpu: say who else holds the GPU after a render is queued',
     '    const result = await postJson("/project/" + state.folder + "/render", body);\n    state.jobs.set(result.job.id, { ...result.job, step: 0, max: 0, progress: 0 });\n',
     '    const result = await postJson("/project/" + state.folder + "/render", body);\n    state.jobs.set(result.job.id, { ...result.job, step: 0, max: 0, progress: 0 });\n'
     '    cfGpu.afterRender(result.job, cfTools());  // CreativeField: Ollama or other programs on the GPU\n'),
    ('editor/editor.js', 'interpreter: import',
     'import * as cfGpu from "./cf-gpu.js";  // CreativeField: other programs on the GPU\n',
     'import * as cfGpu from "./cf-gpu.js";  // CreativeField: other programs on the GPU\nimport * as cfInterpret from "./cf-interpret.js";  // CreativeField: the prompt interpreter\n'),
    ('editor/editor.js', 'interpreter: read a shot on leaving its text',
     'cfFlow.watchClipboard();\n',
     'cfFlow.watchClipboard();\ncfInterpret.bind(cfTools);  // CreativeField: the prompt interpreter reads a shot on leaving What happens or Camera\n'),
    ('editor/editor.js', 'interpreter: what the model is told, under the text',
     '    happens,\n    timing,\n    ...cfColour.beatField(clip, cfTools()),',
     '    happens,\n    ...cfInterpret.line(clip),  // CreativeField: what the model is told besides the words\n    timing,\n    ...cfColour.beatField(clip, cfTools()),'),
    ('project.py', 'generation record: the take keeps it',
     '    for key in ("models", "upscale", "size", "upscaled", "upscaler", "detail"):\n',
     '    for key in ("models", "upscale", "size", "upscaled", "upscaler", "detail", "gen"):  # CreativeField: gen = the generation record\n'),
    # The Detail pass is NOT in Film Studio finals (user 2026-11-28, after v9: the pasted faces and logos show, the
    # DLSS Enhance over the whole frame made 1920 look less fine than two days before, and it cost 1-3 min a shot).
    # cf_detail.py stays for when it is invisible; it was hooked here in b295c7ba.
    # While a shot's start picture is drawn before its render (cf-frame viewPictures), the buttons say so and a second
    # click explains instead of doing nothing (user 2026-11-30: "clicked on render final but it doesnt allow me").
    ("editor/editor.js", "render buttons show the start picture being drawn",
     '      button.addEventListener("click", () => renderClip(clip, quality));\n      actions.append(button);\n',
     '      button.addEventListener("click", () => renderClip(clip, quality));\n'
     '      if (cfFrame.drawing(clip.id)) {  // CreativeField: the start picture is being drawn, the render follows on its own\n'
     '        button.disabled = true;\n'
     '        if (quality === "final") button.textContent = "Drawing start picture";\n'
     '        button.title = "The start picture of " + clip.name + " is being drawn. The render starts on its own when it is ready.";\n'
     '      }\n'
     '      actions.append(button);\n'),
    ("editor/editor.js", "a second render click says why it waits",
     '  if (cfEnd === "busy") return;\n',
     '  if (cfEnd === "busy") return toast(clip.name + " is still drawing its start picture. The render starts on its own when it is ready.");  // CreativeField: say why\n'),
    # A queued clip that already has pictures showed nothing: the queued stripes sit under its filmstrip (user 2026-11-30).
    ("editor/editor.css", "a queued clip says so over its pictures",
     '.block.queued { background: repeating-linear-gradient(135deg, var(--raised) 0 10px, var(--panel) 10px 20px); }\n',
     '.block.queued { background: repeating-linear-gradient(135deg, var(--raised) 0 10px, var(--panel) 10px 20px); }\n'
     '.block.queued .film { opacity: 0.45; }  /* CreativeField: a queued clip shows it over its pictures */\n'
     '.block.queued::before { content: "Queued"; position: absolute; right: 6px; bottom: 5px; z-index: 3; padding: 0 6px; border-radius: 4px; background: rgba(20, 24, 28, 0.78); color: var(--tungsten); font-size: 11px; line-height: 17px; pointer-events: none; }\n'),
    # Paste a picture into What happens: it becomes a reference of the shot, its @Name at the caret (user 2026-11-30).
    ("editor/editor.js", "paste a picture into What happens",
     '    chosen: (m) => { if (!(clip.cast || []).includes(m.id)) { clip.cast = [...(clip.cast || []), m.id]; save(); } cfMentions.markPick(document, m, true); },\n  });\n',
     '    chosen: (m) => { if (!(clip.cast || []).includes(m.id)) { clip.cast = [...(clip.cast || []), m.id]; save(); } cfMentions.markPick(document, m, true); },\n'
     '    paste: (file, rename) => cfRefs.pasteReference(file, cfTools(), clip, rename), toast, redraw: renderAll,  // CreativeField: paste a picture, it is referenced\n'
     '  });\n'),
]

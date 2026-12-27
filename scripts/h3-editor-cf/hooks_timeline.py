"""Hooks for Premiere-style timeline editing (user 2026-11-30); apply.py adds them to its HOOKS.

editor/cf-timeline.js holds the selection (Shift-click, marquee, Ctrl+A), group moves, overwrite on drop, ripple mode,
close every gap (G) and the cut at the playhead (C). The editor keeps its own item model: a clip on the timeline is a
window (in, out) into its take, so trims and covered parts stay restorable. Kept in its own file, like hooks_effects.py.
"""

MARK = "  // CreativeField: timeline editing"

HOOKS = [
    ("editor/editor.js", "timeline editing import",
     'import * as cfEffects from "./cf-effects.js";  // CreativeField: effects panel\n',
     'import * as cfEffects from "./cf-effects.js";  // CreativeField: effects panel\n'
     'import * as cfTimeline from "./cf-timeline.js";' + MARK + '\n'),
    ("editor/editor.js", "timeline editing bind",
     'cfEffects.bind(cfTools, { setTransition, renderTimeline, showFrame, previousItem, itemLength, front: () => front });  // CreativeField: effects panel\n',
     'cfEffects.bind(cfTools, { setTransition, renderTimeline, showFrame, previousItem, itemLength, front: () => front });  // CreativeField: effects panel\n'
     'cfTimeline.bind(cfTools, { renderTimeline, showFrame, itemLength });' + MARK + '\n'),
    ("editor/editor.js", "timeline selection follows selectClip",
     '  state.clip = clipId;\n  state.item = itemId;\n',
     '  state.clip = clipId;\n  state.item = itemId;\n  cfTimeline.selected(itemId);' + MARK + ', a plain selection ends a group\n'),
    ("editor/editor.js", "timeline shift-click",
     '    event.preventDefault();\n    selectClip(clip.id, item.id);\n    const live = ',
     '    event.preventDefault();\n    if (cfTimeline.press(event, item)) return;' + MARK + ', Shift-click adds a clip\n'
     '    selectClip(clip.id, item.id);\n    const live = '),
    ("editor/editor.js", "timeline group snap points",
     '    const points = snapPoints(item);\n',
     '    const points = cfTimeline.begin(item, edge);' + MARK + ', the group does not snap to itself\n'),
    ("editor/editor.js", "timeline group move",
     '        item.start = Math.max(0, startSnap !== wanted ? startSnap : endSnap);\n      }\n      live.style.left = px(item.start) + "px";\n',
     '        item.start = Math.max(0, startSnap !== wanted ? startSnap : endSnap);\n      }\n'
     '      cfTimeline.during(item, edge, origin);' + MARK + ', the group follows; ripple trims move what comes after\n'
     '      live.style.left = px(item.start) + "px";\n'),
    ("editor/editor.js", "timeline overwrite on release",
     '        if (!slipping) settle(item);\n',
     '        if (!slipping) cfTimeline.land(item, edge);' + MARK + ', a drop covers the clip under it (overwrite)\n'),
    ("editor/editor.js", "timeline selected look",
     '    block.className = ("block " + status + (item.id === state.item ? " on" : "")).trim();\n',
     '    block.className = ("block " + status + (item.id === state.item || cfTimeline.picked(item) ? " on" : "")).trim();' + MARK + '\n'),
    ("editor/editor.js", "timeline drop targets",
     'function clipDropTarget(item, event, alt) {\n',
     'function clipDropTarget(item, event, alt) {\n'
     '  if (!cfTimeline.dropAllowed(item, event, alt)) return null;' + MARK + ': Ctrl-drag inserts, a plain drag overwrites\n'),
    ("editor/editor.js", "timeline drop target from the clip's own place",
     '  if (!over || (frame >= item.start && frame < itemEnd(item))) return null;\n'
     '  if (alt) return { swap: over };\n'
     '  const at = frame < (over.start + itemEnd(over)) / 2 ? over.start : itemEnd(over);\n'
     '  return at === item.start || at === itemEnd(item) ? null : { at };\n',
     '  const cfHome = cfTimeline.home(item);' + MARK + ': the place before the drag, not the one under the pointer\n'
     '  if (!over || (frame >= cfHome && frame < cfHome + itemLength(item))) return null;\n'
     '  if (alt) return { swap: over };\n'
     '  const at = frame < (over.start + itemEnd(over)) / 2 ? over.start : itemEnd(over);\n'
     '  return at === cfHome || at === cfHome + itemLength(item) ? null : { at };\n'),
    ("editor/editor.js", "timeline close gap button",
     '  $("closeGap").disabled = !state.gap;\n',
     '  $("closeGap").disabled = !state.gap && !cfTimeline.anyGaps();' + MARK + ', with no gap selected it closes them all\n'),
    ("editor/editor.js", "timeline close every gap",
     'function closeGap() {\n  if (!state.gap) return;\n',
     'function closeGap() {\n  if (!state.gap) return cfTimeline.closeAll();' + MARK + '\n'),
    ("editor/editor.js", "timeline ripple delete selection",
     'function rippleDelete() {\n',
     'function rippleDelete() {\n  if (cfTimeline.remove(true)) return;' + MARK + ', the whole selection\n'),
    ("editor/editor.js", "timeline delete selection",
     '  checkpoint();\n  state.project.timeline = state.project.timeline.filter((i) => i.id !== state.item);\n',
     '  if (cfTimeline.remove()) return;' + MARK + ', the whole selection; ripple closes the space\n'
     '  checkpoint();\n  state.project.timeline = state.project.timeline.filter((i) => i.id !== state.item);\n'),
    ("editor/editor.js", "timeline keys",
     '  else if (event.key.toLowerCase() === "s" && !event.ctrlKey && !event.metaKey) splitAtPlayhead();\n',
     '  else if (cfTimeline.key(event)) event.preventDefault();' + MARK + ': C cuts, G closes gaps, Ctrl+A selects all\n'
     '  else if (event.key.toLowerCase() === "s" && !event.ctrlKey && !event.metaKey) splitAtPlayhead();\n'),
    ("editor/editor.js", "timeline marquee",
     '  if (event.target !== lane && !event.target.classList.contains("gapmark")) return;\n'
     '  const frame = (event.clientX - lane.getBoundingClientRect().left) / state.zoom;\n'
     '  selectClip(null);\n  state.gap = gapAt(frame);\n  renderTimeline();\n',
     '  if (event.target !== lane && !event.target.classList.contains("gapmark")) return;\n'
     '  cfTimeline.lanePress(event, () => {' + MARK + ': a drag draws a marquee, a click selects the gap\n'
     '    const frame = (event.clientX - lane.getBoundingClientRect().left) / state.zoom;\n'
     '    selectClip(null);\n    state.gap = gapAt(frame);\n    renderTimeline();\n  });\n'),
    # Nested clips (editor/cf-nest.js, reached as cfTimeline.nest so there is one copy of it).
    ("editor/editor.js", "nest bind",
     'cfTimeline.bind(cfTools, { renderTimeline, showFrame, itemLength });' + MARK + '\n',
     'cfTimeline.bind(cfTools, { renderTimeline, showFrame, itemLength });' + MARK + '\n'
     'cfTimeline.nest.bind(cfTools, { renderTimeline, showFrame, itemLength, seek, renderAll }, cfTimeline);  // CreativeField: nested clips\n'),
    ("editor/editor.js", "nest saves the stored form",
     '      const result = await postJson("/project/" + folder + "?client=" + clientId, state.project, "PUT");\n',
     '      const result = await postJson("/project/" + folder + "?client=" + clientId, cfTimeline.nest.outgoing(state.project, itemLength), "PUT");'
     '  // CreativeField: nested clips, an open nest tab is saved as the stored form\n'),
    ("editor/editor.js", "nest keeps its tab open",
     'function adopt(project, { external = false } = {}) {\n',
     'function adopt(project, { external = false } = {}) {\n'
     '  project = cfTimeline.nest.incoming(project, state.project, itemLength);  // CreativeField: nested clips, the open tab stays open\n'),
    ("editor/editor.js", "nest look on the clips",
     '    cfEffects.decorate(block, item);  // CreativeField: effects panel, handles and edge fades\n',
     '    cfEffects.decorate(block, item);  // CreativeField: effects panel, handles and edge fades\n'
     '    cfTimeline.nest.decorate(block, item);  // CreativeField: nested clips, band, name, double-click opens\n'),
    ("editor/editor.js", "nest tabs",
     '  updateTools();\n  renderChecks();\n}\n',
     '  updateTools();\n  renderChecks();\n  cfTimeline.nest.tabs();  // CreativeField: nested clips, Sequence and nest tabs\n}\n'),
    ("editor/editor.js", "nest in the clip menu",
     '    act("Split at the playhead", splitAtPlayhead',
     '    ...cfTimeline.nest.menu(item, act),  // CreativeField: nested clips, Nest / Open / Unnest\n'
     '    act("Split at the playhead", splitAtPlayhead'),
    ("editor/editor.js", "nest right-click keeps the selection",
     '    if (!item) return null;\n    selectClip(item.clip, item.id);\n    return { title: clipOf(item.clip).name, rows: itemActions(item) };\n',
     '    if (!item) return null;\n    cfTimeline.hold(item);  // CreativeField: nested clips, a right-click on the selection keeps it\n'
     '    selectClip(item.clip, item.id);\n    return { title: clipOf(item.clip).name, rows: itemActions(item) };\n'),
    ("editor/editor.js", "split is the cut at the playhead",
     'function splitAtPlayhead() {\n',
     'function splitAtPlayhead() {\n  return cfTimeline.razor();' + MARK + ': S and the Split button cut like C (nests, sound off, edge fades)\n'),
    ("editor/editor.css", "nest styles",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n'
     '.block.cf-nested::after { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 3px; background: color-mix(in srgb, var(--tungsten) 55%, transparent); pointer-events: none; }  /* CreativeField: nested clips */\n'
     '.block.cf-nested:not(.cf-first) .edge.l, .block.cf-nested:not(.cf-last) .edge.r { pointer-events: none; }\n'
     '.cf-nest-tag { position: absolute; right: 6px; top: 5px; padding: 1px 6px; border-radius: 4px; background: rgba(20, 24, 28, 0.78); color: var(--tungsten); font-size: 11px; font-weight: 600; white-space: nowrap; pointer-events: none; }\n'
     '.cf-nest-tabs { display: flex; gap: 2px; }\n'
     '.cf-nest-tab { padding: 4px 10px; border-radius: var(--radius); background: transparent; color: var(--muted); font-size: 12px; }\n'
     '.cf-nest-tab:hover { background: var(--raised); color: var(--text); }\n'
     '.cf-nest-tab[aria-selected="true"] { background: var(--raised); color: var(--text); box-shadow: inset 0 -2px 0 var(--tungsten); }\n'
     '.cf-nest-name { width: 120px; font-size: 12px; }\n'),
    # The sound lock (editor/cf-soundlock.js, reached as cfTimeline.sound).
    ("editor/editor.js", "sound lock bind",
     'cfTimeline.nest.bind(cfTools, { renderTimeline, showFrame, itemLength, seek, renderAll }, cfTimeline);  // CreativeField: nested clips\n',
     'cfTimeline.nest.bind(cfTools, { renderTimeline, showFrame, itemLength, seek, renderAll }, cfTimeline);  // CreativeField: nested clips\n'
     'cfTimeline.sound.bind(cfTools, { itemLength, renderAll }, cfTimeline.nest);  // CreativeField: sound lock\n'),
    ("editor/editor.js", "sound lock button",
     '  cfTimeline.nest.tabs();  // CreativeField: nested clips, Sequence and nest tabs\n',
     '  cfTimeline.nest.tabs();  // CreativeField: nested clips, Sequence and nest tabs\n'
     '  cfTimeline.sound.button();  // CreativeField: sound lock, the button follows the project\n'),
    ("editor/editor.js", "sound lock keeps locked sounds off the extra lanes",
     '  const sounds = (state.project.sounds || []).filter((s) => s && typeof s.file === "string");\n',
     '  const sounds = (state.project.sounds || []).filter((s) => s && typeof s.file === "string" && !s.cf_locked);  // CreativeField: sound lock, drawn in the Sound row\n'),
    ("editor/editor.js", "sound lock draws the locked line",
     '  $("laneA").replaceChildren(...waves);\n',
     '  $("laneA").replaceChildren(...cfTimeline.sound.waves(waves, drawWave, waveHeight));  // CreativeField: sound lock, the locked line stands still\n'),
    ("editor/editor.css", "sound lock styles",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n'
     '.wave.cf-sound-locked { pointer-events: none; background-image: repeating-linear-gradient(135deg, rgba(255, 255, 255, 0.05) 0 4px, transparent 4px 8px); }  /* CreativeField: sound lock */\n'
     '.tool.cf-sound-lock[aria-pressed="true"] { color: var(--tungsten); }\n'),
    # The picture lock (cf-soundlock.js guard): the editor's own paths that change the picture line.
    ("editor/editor.js", "picture lock: close a selected gap",
     'function closeGap() {\n',
     'function closeGap() {\n  if (cfTimeline.sound.guard()) return;  // CreativeField: picture lock, no gap closes\n'),
    ("editor/editor.js", "picture lock: slip",
     'function slipSelected(frames) {\n',
     'function slipSelected(frames) {\n  if (cfTimeline.sound.guard()) return;  // CreativeField: picture lock, no slip\n'),
    ("editor/editor.js", "picture lock: drop from the clips panel",
     '  const clip = clipOf(event.dataTransfer.getData("text/h3clip"));\n  if (!clip) return;\n',
     '  const clip = clipOf(event.dataTransfer.getData("text/h3clip"));\n  if (!clip || cfTimeline.sound.guard()) return;  // CreativeField: picture lock\n'),
    ("editor/editor.css", "track lock styles",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n'
     '.tl-head.cf-track { justify-content: space-between; gap: 6px; cursor: pointer; }  /* CreativeField: track locks */\n'
     '.tl-head.cf-track:hover { color: var(--text); }\n'
     '.cf-track-lock { display: grid; place-items: center; opacity: 0; transition: opacity 0.12s; }\n'
     '.cf-track-lock svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }\n'
     '.tl-head.cf-track:hover .cf-track-lock, .tl-head.cf-track:focus-visible .cf-track-lock { opacity: 0.5; }\n'
     '.tl-head.cf-track[aria-checked="true"] { color: var(--tungsten); }\n'
     '.tl-head.cf-track[aria-checked="true"] .cf-track-lock { opacity: 1; }\n'
     '.lane.cf-locked { background-image: repeating-linear-gradient(135deg, rgba(255, 255, 255, 0.035) 0 6px, transparent 6px 12px); }\n'
     '.lane.v.cf-locked .block { cursor: default; }\n'),
    # A nest reads as one clip (one frame, its name on its first piece) and grouped clips are marked.
    ("editor/editor.css", "nest look and group mark",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n'
     '/* CreativeField: a nest reads as one clip, groups are marked (user 2026-11-30) */\n'
     '.lane.v .block.cf-nested { border-radius: 0; border-color: color-mix(in srgb, var(--tungsten) 45%, transparent); border-left-width: 0; border-right-width: 0; }\n'
     '.lane.v .block.cf-nested.cf-first { border-left-width: 2px; border-top-left-radius: 5px; border-bottom-left-radius: 5px; }\n'
     '.lane.v .block.cf-nested.cf-last { border-right-width: 2px; border-top-right-radius: 5px; border-bottom-right-radius: 5px; }\n'
     '.lane.v .block.cf-nested:not(.cf-first) { box-shadow: inset 1px 0 0 rgba(255, 255, 255, 0.22); }\n'
     '.lane.v .block.cf-nested.on { border-color: var(--tungsten); }\n'
     '.lane.v .block.cf-nested .film { filter: saturate(0.7) brightness(0.8); }\n'
     '.lane.v .block.cf-nested:not(.cf-first) .name { display: none; }\n'
     '.lane.v .block .name.cf-nest-name-tag { color: var(--tungsten); font-weight: 600; }\n'
     '.lane.v .block .name.cf-nest-name-tag::before { content: ""; display: inline-block; width: 9px; height: 7px; margin-right: 6px; border: 1.5px solid currentColor; border-radius: 2px; box-shadow: 2px -2px 0 -0.5px currentColor; vertical-align: 0; }\n'
     '.lane.v .block.cf-grouped { box-shadow: inset 0 -3px 0 color-mix(in srgb, var(--tungsten) 55%, transparent); }\n'
     '.lane.v .block.cf-grouped.cf-nested:not(.cf-first) { box-shadow: inset 1px 0 0 rgba(255, 255, 255, 0.22), inset 0 -3px 0 color-mix(in srgb, var(--tungsten) 55%, transparent); }\n'),
    # Picture 2 (editor/cf-v2.js, reached as cfTimeline.v2): a second picture line over Picture (user 2026-11-30).
    ("editor/editor.js", "V2 lane and grid",
     'function renderTimeline() {\n',
     'function renderTimeline() {\n  cfTimeline.v2.layout();  // CreativeField: picture 2, its lane and the grid rows\n'),
    ("editor/editor.js", "V2 clips are built like V1",
     '  const waveHeight = Math.max(16, $("laneA").clientHeight - 12);\n  for (const item of state.project.timeline) {\n',
     '  const waveHeight = Math.max(16, $("laneA").clientHeight - 12);\n  for (const item of cfTimeline.v2.all(state.project)) {  // CreativeField: picture 2, its clips are built here too\n'),
    ("editor/editor.js", "V2 clips go to their lane",
     '$("laneV").replaceChildren(...blocks);\n',
     '$("laneV").replaceChildren(...cfTimeline.v2.split(blocks));  // CreativeField: picture 2, its clips go to their own lane\n'),
    ("editor/editor.js", "V2 row with the sound lanes",
     '    const rows = count ? "28px 34px minmax(56px, 2fr) minmax(36px, 1fr)" + " 42px".repeat(count) : "";\n',
     '    const rows = cfTimeline.v2.rows(count);  // CreativeField: picture 2 has a row above Picture\n'),
    ("editor/editor.js", "V2 height with the sound lanes",
     '    document.documentElement.style.setProperty("--tl-extra", count * 42 + "px");\n',
     '    document.documentElement.style.setProperty("--tl-extra", cfTimeline.v2.extraHeight(count));  // CreativeField: picture 2 makes the timeline taller too\n'),
    ("editor/editor.js", "V2 plays with the sounds",
     'function syncSounds() {\n',
     'function syncSounds() {\n  cfTimeline.v2.preview();  // CreativeField: picture 2, its clip over the viewer while playing\n'),
    ("editor/editor.js", "V2 shows on a still frame",
     'function showFrame() {\n  showPicture();\n  previewEffect();\n}\n',
     'function showFrame() {\n  showPicture();\n  previewEffect();\n  cfTimeline.v2.preview();  // CreativeField: picture 2, its clip over the viewer on a still frame\n}\n'),
    ("editor/editor.js", "V2 clips have a menu",
     '    const item = state.project.timeline.find((i) => i.id === block.dataset.item);\n    if (!item) return null;\n    cfTimeline.hold(item);',
     '    const item = cfTimeline.v2.find(state.project, block.dataset.item);  // CreativeField: picture 2 clips have the same menu\n    if (!item) return null;\n    cfTimeline.hold(item);'),
    ("editor/editor.css", "V2 styles",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n.screen #cfV2 { z-index: 2; }  /* CreativeField: picture 2 over the viewer */\n.screen.cut #cfV2 { inset: auto; left: 50%; top: 50%; translate: -50% -50%; width: min(100cqw, calc(100cqh * var(--frame, 1.7778))); height: auto; aspect-ratio: var(--frame, 1.7778); object-fit: cover; }\n.lane.cf-lane-target { background: color-mix(in srgb, var(--tungsten) 10%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tungsten) 50%, transparent); }\n.tl-head.cf-v2-head { color: var(--muted); }\n'),
    ("editor/editor.css", "V2 lane labels",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n'
     '.lane.cf-v2 .block .grade { display: none; }  /* CreativeField: picture 2 is short, its clips show only their name */\n'
     '.lane.cf-v2 .block .name { top: 3px; font-size: 11px; }\n'),
    # Ready-made VFX (editor/cf-vfx.js, cf-vfx-presets.js): effects with sliders, dropped on the VFX row (user 2026-11-30).
    ("editor/editor.js", "ready-made VFX import",
     'import * as cfTimeline from "./cf-timeline.js";  // CreativeField: timeline editing\n',
     'import * as cfTimeline from "./cf-timeline.js";  // CreativeField: timeline editing\nimport * as cfVfx from "./cf-vfx.js";  // CreativeField: ready-made VFX and the VFX row\n'),
    ("editor/editor.js", "ready-made VFX bind",
     'cfTimeline.sound.bind(cfTools, { itemLength, renderAll }, cfTimeline.nest);  // CreativeField: sound lock\n',
     'cfTimeline.sound.bind(cfTools, { itemLength, renderAll }, cfTimeline.nest);  // CreativeField: sound lock\ncfVfx.bind(cfTools, { effectRoom, effectState, selectEffect, touchEffect });  // CreativeField: ready-made VFX and the VFX row\n'),
    ("editor/editor.css", "ready-made VFX styles",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n.cf-fx-thumb[data-vfx] i { display: grid; place-items: center; opacity: 0.85; color: #111; font-size: 10px; font-weight: 700; }  /* CreativeField: ready-made VFX */\n.fx.drop-hot { outline: 2px solid var(--tungsten); outline-offset: -2px; }\n.lane.x .cf-span-ghost { top: 4px; bottom: 4px; }\n'),
    ("editor/editor.js", "VFX drawn over V2",
     'async function exactBelow(frame, w, h, work) {\n  const item = leading(frame);\n',
     'async function exactBelow(frame, w, h, work) {\n  const item = cfTimeline.v2.at(frame) || (cfTimeline.v2.v1Hidden() ? null : leading(frame));  // CreativeField: picture 2 lies under a VFX clip where it covers V1; a hidden Picture is black\n'),
    ("editor/editor.js", "VFX stamp sees V2",
     '  return { rev: effect.rev || 0, start: effect.start, below };\n',
     '  return { rev: effect.rev || 0, start: effect.start, below: below.concat(cfTimeline.v2.below(effect)) };  // CreativeField: picture 2 under it too\n'),
    ("editor/editor.js", "ready-made VFX hide their code",
     '    section("Code", [code, error]),\n    actions,\n  );\n',
     '    ...(effect.cf_preset ? [error] : [section("Code", [code, error])]),  // CreativeField: a ready-made VFX shows only its sliders\n    actions,\n  );\n'),
    ("editor/editor.js", "VFX preview over V2",
     'async function belowNow(w, h) {\n  if (!front.classList.contains("show")) return null;\n',
     'async function belowNow(w, h) {\n  const cfCover = await cfTimeline.v2.coverAt(state.playhead);  // CreativeField: picture 2 lies under a VFX clip in the live preview too, placed on the frame first\n  if (cfCover) return createImageBitmap(cfCover, { resizeWidth: w, resizeHeight: h, resizeQuality: "medium" }).catch(() => null);\n  if (!front.classList.contains("show")) return null;\n'),
    ("editor/editor.css", "effects panel fold and search",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n.cf-fx-fold-group { display: flex; align-items: center; gap: 6px; cursor: pointer; user-select: none; }  /* CreativeField: effects panel groups fold */\n.cf-fx-fold-group::before { content: ""; width: 5px; height: 5px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(45deg); transition: transform 0.15s; }\n.cf-fx-fold-group[aria-expanded="false"]::before { transform: rotate(-45deg); }\n.cf-fx-fold-group:hover, .cf-fx-fold-group:focus-visible { color: var(--text); }\n.cf-fx-tile[hidden], .cf-fx-group[hidden] { display: none; }\n.cf-fx-search { position: relative; display: flex; align-items: center; justify-content: flex-end; width: 26px; height: 26px; margin-left: auto; transition: width 0.18s; cursor: pointer; }\n.cf-fx-search:hover, .cf-fx-search:focus-within, .cf-fx-search.on { width: 160px; }\n.cf-fx-search input { width: 100%; height: 26px; padding: 0 26px 0 8px; border: 1px solid transparent; border-radius: var(--radius); background: transparent; color: var(--text); font-size: 12px; opacity: 0; transition: opacity 0.12s; }\n.cf-fx-search:hover input, .cf-fx-search:focus-within input, .cf-fx-search.on input { opacity: 1; background: var(--raised); border-color: var(--line); }\n.cf-fx-search input::placeholder { color: rgba(255, 255, 255, 0.3); }\n.cf-fx-search-icon { position: absolute; right: 4px; top: 4px; width: 18px; height: 18px; color: var(--muted); pointer-events: none; }\n.cf-fx-search:hover .cf-fx-search-icon, .cf-fx-search.on .cf-fx-search-icon { color: var(--text); }\n.cf-fx-search-icon svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; }\n'),
    # Viewer zoom and preview quality (editor/cf-view.js, user 2026-11-30).
    ("editor/editor.js", "viewer zoom import",
     'import * as cfVfx from "./cf-vfx.js";  // CreativeField: ready-made VFX and the VFX row\n',
     'import * as cfVfx from "./cf-vfx.js";  // CreativeField: ready-made VFX and the VFX row\nimport * as cfView from "./cf-view.js";  // CreativeField: viewer zoom and preview quality\n'),
    ("editor/editor.js", "viewer zoom bind",
     'cfVfx.bind(cfTools, { effectRoom, effectState, selectEffect, touchEffect });  // CreativeField: ready-made VFX and the VFX row\n',
     'cfVfx.bind(cfTools, { effectRoom, effectState, selectEffect, touchEffect });  // CreativeField: ready-made VFX and the VFX row\ncfView.bind(() => ({ redraw: showFrame }));  // CreativeField: viewer zoom and preview quality\n'),
    ("editor/editor.js", "viewer wheel zooms",
     '      screen.classList.toggle("cf-fill", event.deltaY < 0);\n',
     '      cfView.wheel(event);  // CreativeField: the wheel zooms the whole viewer around the pointer (was a fill toggle on the cut only)\n'),
    ("editor/editor.js", "VFX preview at the chosen quality",
     '  const w = Math.min(960, shape[0]);\n',
     '  const w = cfView.previewWidth(shape[0], state.playing);  // CreativeField: full size paused, the chosen size playing (was 960)\n'),
    ("editor/editor.css", "viewer zoom styles",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n.screen.cf-zoomed .cf-view-layer { transform: translate(var(--cf-px), var(--cf-py)) scale(var(--cf-z)); }  /* CreativeField: viewer zoom */\n.screen.cf-zoomed { cursor: grab; }\n.screen.cf-panning { cursor: grabbing; }\n.cf-view-chip { position: absolute; right: 10px; bottom: 10px; z-index: 6; padding: 0 8px; border-radius: 4px; background: rgba(20, 24, 28, 0.78); color: var(--muted); font-size: 11px; line-height: 20px; }\n.cf-view-chip:hover, .cf-view-chip:focus-visible { color: var(--text); }\n.cf-view-menu { position: absolute; right: 10px; bottom: 36px; z-index: 7; display: grid; gap: 8px; min-width: 190px; padding: 10px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel); }\n.cf-view-menu[hidden] { display: none; }\n.cf-view-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; color: var(--muted); font-size: 12px; }\n'),
    # The viewer full screen (user 2026-12-06): a small icon right of the Fit chip, cf-view.js.
    ("editor/editor.css", "viewer full screen",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n#cfViewChip { right: 36px; }  /* CreativeField: viewer full screen, the icon sits right of the Fit chip */\n'
     '.cf-full-chip { display: grid; place-items: center; width: 20px; height: 20px; padding: 0; }\n'
     '.cf-full-chip svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }\n'
     '.screen:fullscreen, .screen.cf-fullwin { margin: 0; border: 0; border-radius: 0; }\n'
     '.screen.cf-fullwin { position: fixed; inset: 0; z-index: 900; }\n'),
    # Eyes on the picture lines, and clip tags that never overlap (user 2026-11-30).
    ("editor/editor.js", "VFX preview over a hidden Picture",
     '  if (cfCover) return createImageBitmap(cfCover, { resizeWidth: w, resizeHeight: h, resizeQuality: "medium" }).catch(() => null);\n',
     '  if (cfCover) return createImageBitmap(cfCover, { resizeWidth: w, resizeHeight: h, resizeQuality: "medium" }).catch(() => null);\n  if (cfTimeline.v2.v1Hidden()) return null;  // CreativeField: a hidden Picture (its eye) is black under a VFX clip\n'),
    ("editor/editor.css", "picture line eyes",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n.screen.cf-hide-v1 #videoA, .screen.cf-hide-v1 #videoB, .screen.cf-hide-v2 #cfV2 { visibility: hidden !important; }  /* CreativeField: a hidden picture line */\n.cf-track-eye { display: grid; place-items: center; width: 22px; height: 22px; margin-left: auto; padding: 0; border-radius: 4px; background: transparent; color: var(--muted); opacity: 0.55; }\n.cf-track-eye:hover, .cf-track-eye:focus-visible { opacity: 1; color: var(--text); }\n.cf-track-eye.off { opacity: 1; color: var(--tungsten); }\n.cf-track-eye svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }\n.lane.cf-hidden-line .block { opacity: 0.4; }\n'),
    ("editor/editor.css", "clip tags never overlap",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n.lane.v { container: cf-lane / size; }  /* CreativeField: clip tags never overlap */\n.lane.v .block { container-type: inline-size; }\n@container cf-lane (max-height: 78px) { .lane.v .block .grade { top: 5px; bottom: auto; left: auto; right: 6px; } .lane.v .block .name { max-width: calc(100% - 62px); } }\n@container (max-width: 120px) { .lane.v .block .grade { display: none; } .lane.v .block .name { max-width: calc(100% - 12px); } }\n'),
    ("editor/editor.css", "marks above and below the clips",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n.lane.v .cut-score { top: -8px; height: 14px; min-width: 20px; padding: 0 4px; font-size: 10px; line-height: 14px; }  /* CreativeField: marks sit above and below the clips, never on their tags */\n.lane.v .soft-mark { bottom: -8px; height: 14px; padding: 0 5px; font-size: 10px; line-height: 14px; }\n'),
    ("editor/editor.css", "rows resize by their lines",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n.tl-heads .tl-head { position: relative; }  /* CreativeField: the lines between rows can be dragged */\n.tl-content { position: relative; }\n.cf-row-grip { position: absolute; left: 0; right: 0; bottom: -3px; z-index: 5; height: 6px; cursor: row-resize; }\n.tl-content > .cf-row-grip { bottom: auto; }\n.cf-row-grip:hover, .cf-row-grip.on { background: color-mix(in srgb, var(--tungsten) 55%, transparent); }\n'),
    # Side sections as boxes, movable between the left and right panels (editor/cf-dock.js, user 2026-11-30).
    ("editor/editor.js", "side boxes import",
     'import * as cfView from "./cf-view.js";  // CreativeField: viewer zoom and preview quality\n',
     'import * as cfView from "./cf-view.js";  // CreativeField: viewer zoom and preview quality\nimport * as cfDock from "./cf-dock.js";  // CreativeField: side sections as boxes, movable between the panels\n'),
    ("editor/editor.js", "side boxes bind",
     'cfView.bind(() => ({ redraw: showFrame }));  // CreativeField: viewer zoom and preview quality\n',
     'cfView.bind(() => ({ redraw: showFrame }));  // CreativeField: viewer zoom and preview quality\ncfDock.bind();  // CreativeField: side sections as boxes, movable between the panels\n'),
    ("editor/editor.css", "side boxes styles",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\naside.bin.cf-carded { gap: var(--cf-gap, 10px); padding: 0; border-right: 0; background: transparent; box-shadow: none; overflow: hidden; }  /* CreativeField: each section its own box */\n.cf-card { display: flex; flex-direction: column; min-height: 0; padding: 12px 8px 12px 12px; border-radius: var(--cf-box-radius, 14px); background: var(--cf-box, var(--panel)); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.07); }\n.cf-card[data-card="clips"] { flex: 1 1 auto; }\n.cf-card[data-card="refs"], .cf-card[data-card="effects"] { flex: 0 1 auto; max-height: 48%; }\n.cf-card .clips { flex: 1 1 auto; }\n.cf-card .cast { max-height: none; }\n.cf-card .cast-head, .cf-card .cf-fx-head { margin-top: 0; padding-top: 0; border-top: 0; }\n.cf-card #cfEffects { min-height: 0; overflow-y: auto; }\n.cf-card-head { cursor: grab; }\n.cf-card-moving { opacity: 0.45; }\n.cf-card-mark { position: fixed; z-index: 1000; height: 3px; border-radius: 2px; background: var(--tungsten); pointer-events: none; }\n.inspector.cf-docked { overflow: hidden; }\n.inspector.cf-docked .insp-body { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow-y: auto; }\n.cf-dock { display: flex; flex-direction: column; gap: var(--cf-gap, 10px); flex: 0 1 auto; max-height: 60%; min-height: 0; padding: 10px 8px 8px; overflow-y: auto; }\n.cf-dock:empty { display: none; }\n.cf-dock .cf-card { background: var(--raised); }\n'),
    # The ruler's In and Out set the export range (user 2026-11-30); cf_api.export_range cuts the project to it.
    ("editor_api.py", "export range in the plan",
     '    data = read_project(name)\n    try:\n        body = await request.json()\n    except ValueError:\n        body = {}\n    body = body if isinstance(body, dict) else {}\n    scale = body.get("scale", 1.0)\n',
     '    data = cf_api.export_range(read_project(name), store)  # CreativeField: the ruler\'s In and Out set what is exported\n    try:\n        body = await request.json()\n    except ValueError:\n        body = {}\n    body = body if isinstance(body, dict) else {}\n    scale = body.get("scale", 1.0)\n'),
    ("editor_api.py", "export range after Finish",
     '    data = await cf_api.auto_finish(name) or data  # CreativeField: an export is a finished film (house Finish, fresh matches)\n',
     '    data = await cf_api.auto_finish(name) or data  # CreativeField: an export is a finished film (house Finish, fresh matches)\n    data = cf_api.export_range(data, store)  # CreativeField: the In and Out again, after Finish read the project anew\n'),
    ("editor/editor.css", "export In and Out styles",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n.cf-io-shade { position: absolute; top: 0; z-index: 2; height: 28px; background: rgba(0, 0, 0, 0.5); pointer-events: none; }  /* CreativeField: export In and Out on the ruler */\n.cf-io-line { position: absolute; top: 28px; bottom: 0; z-index: 2; width: 0; border-left: 1px dashed color-mix(in srgb, var(--tungsten) 55%, transparent); pointer-events: none; }\n.cf-io { position: absolute; top: 0; z-index: 4; width: 12px; height: 28px; margin-left: -6px; cursor: ew-resize; }\n.cf-io::before { content: ""; position: absolute; top: 3px; bottom: 3px; width: 5px; border: 2px solid var(--tungsten); }\n.cf-io.in::before { left: 5px; border-right: 0; border-radius: 3px 0 0 3px; }\n.cf-io.out::before { right: 5px; border-left: 0; border-radius: 0 3px 3px 0; }\n.cf-io.auto::before { opacity: 0.45; }\n.cf-io[hidden], .cf-io-shade[hidden], .cf-io-line[hidden] { display: none; }\n'),
    ("editor/editor.css", "side boxes tabs heights and inspector boxes",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n.cf-card { position: relative; }  /* CreativeField: side boxes with tabs and a height grip */\n.cf-group-tabs { display: flex; flex-wrap: wrap; gap: 2px; margin: -2px 0 10px; }\n.cf-group-tab { padding: 4px 10px; border-radius: var(--radius); background: transparent; color: var(--muted); font-size: 12px; font-weight: 600; cursor: grab; }\n.cf-group-tab:hover { background: var(--raised); color: var(--text); }\n.cf-group-tab[aria-selected="true"] { background: var(--raised); color: var(--text); box-shadow: inset 0 -2px 0 var(--tungsten); }\n.cf-group > .cf-card { flex: 1 1 auto; min-height: 0; max-height: none; padding: 0; border-radius: 0; background: none; box-shadow: none; }\n.cf-group > .cf-card[hidden] { display: none; }\n.cf-group > .cf-card > .cf-card-grip { display: none; }\n.cf-card-grip { position: absolute; left: 18px; right: 18px; bottom: -2px; z-index: 3; height: 6px; border-radius: 3px; cursor: row-resize; }\n.cf-card-grip:hover, .cf-card-grip.on { background: color-mix(in srgb, var(--tungsten) 55%, transparent); }\n.cf-card.cf-card-stack { box-shadow: inset 0 0 0 2px var(--tungsten); }\n.inspector .insp-body > .section { margin: 0 10px 10px; padding: 12px 14px 6px; border: 0; border-radius: var(--cf-box-radius, 14px); background: color-mix(in srgb, var(--text) 3%, transparent); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.06); }  /* the inspector sections as boxes */\n'),
    # Start from: references only, a first frame, or first and last (user 2026-11-30).
    ("editor/editor.js", "start from choice",
     '  return [cfHead, row, ...cfFrame.panelButton(clip, cfTools())];  // CreativeField: a button you can see, not only the slot icon\n',
     '  return [cfHead, cfFrame.startChoice(clip, cfTools()), row, ...cfFrame.panelButton(clip, cfTools())];  // CreativeField: the Start from choice above the frames; a button you can see, not only the slot icon\n'),
    ("project.py", "start from: frames the shot uses",
     '    if link and (link["mode"] == "bridge" or (side == "first") == (link["mode"] == "extend_after")):\n        return None\n    return clip.get(side)\n',
     '    if link and (link["mode"] == "bridge" or (side == "first") == (link["mode"] == "extend_after")):\n        return None\n    if not cf_studio.frame_wanted(clip, side):  # CreativeField: Start from, references only or a first frame only\n        return None\n    return clip.get(side)\n'),
    ("editor/editor.css", "start from styles",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n.cf-start[data-mode="refs"] + .frames { opacity: 0.4; }  /* CreativeField: frames the shot does not use */\n.cf-start[data-mode="first"] + .frames > :nth-child(2) { opacity: 0.4; }\n'),
    ("editor/editor.css", "stepped slider styles",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n.cf-steps { display: grid; gap: 2px; margin: 2px 0 12px; }  /* CreativeField: stepped sliders (colour card) */\n.cf-steps input[type="range"] { width: 100%; margin: 0; accent-color: var(--tungsten); }\n.cf-steps-names { display: flex; justify-content: space-between; gap: 4px; }\n.cf-steps-names button { padding: 0; background: transparent; color: var(--muted); font-size: 11px; }\n.cf-steps-names button:hover, .cf-steps-names button:focus-visible { color: var(--text); }\n.cf-steps-names button.on { color: var(--text); font-weight: 600; }\n'),
    ("editor/editor.js", "cancel clears a ghost job",
     '    toast("Render cancelled.");\n  } catch (error) {\n    toast(error.message, true);\n',
     '    toast("Render cancelled.");\n  } catch (error) {\n    if (cfTimeline.jobs.gone(job, error)) return;  // CreativeField: a job the server no longer has is cleared, not an error\n    cfProblem.failed("The render was not stopped", error, { retry: () => cancelJob(job) });\n'),
    # The Takes tab is gone (user 2026-11-30: "Der Takes-Reiter kann weg").
    ("editor/editor.js", "no Takes tab",
     '  else if (clip) tabs.push(["shot", "Shot"], ["takes", "Takes", clip.takes.length]);\n',
     '  else if (clip) tabs.push(["shot", "Shot"]);  // CreativeField: no Takes tab (user 2026-11-30); [ and ] and the clip menu change the take\n'),
    ("editor/editor.js", "no menu row for the Takes tab",
     '    act("Show its takes", () => { state.tab = "takes"; renderAll(); }, { off: clip.takes.length ? "" : "Not rendered yet" }),\n',
     '    // CreativeField: no Takes tab any more (user 2026-11-30), so no menu row that opens it\n'),
    ("editor/editor.js", "picture boxes take a pasted picture",
     'function dropTarget(element, take, what = "a picture") {\n',
     'function dropTarget(element, take, what = "a picture") {\n  cfTimeline.hoverPaste(element, take);  // CreativeField: point at the box and press Ctrl+V, as good as a drop\n'),
    ("editor/editor.css", "timeline editing styles",
     '.block.on { border-color: var(--tungsten); }\n',
     '.block.on { border-color: var(--tungsten); }\n'
     '.cf-marquee { position: absolute; z-index: 6; border: 1px solid var(--tungsten); border-radius: 3px; background: color-mix(in srgb, var(--tungsten) 14%, transparent); pointer-events: none; }  /* CreativeField: timeline editing */\n'
     '.tool.cf-ripple-mode[aria-pressed="true"] { color: var(--tungsten); }\n'),
]

# Hooks whose marked line changed: apply.py swaps the older line for the current one in an installed editor.
HOOKS.append(("editor/editor.css", "insert line styles", '.tl-head.cf-v2-head { color: var(--muted); }\n',
               '.tl-head.cf-v2-head { color: var(--muted); }\n'
               '.cf-insert-line { position: absolute; top: -2px; bottom: -2px; width: 2px; margin-left: -1px; z-index: 5;'
               ' pointer-events: none; background: var(--tungsten); box-shadow: 0 0 6px var(--tungsten); border-radius: 1px; }'
               '  /* CreativeField: where a dragged clip goes in */\n'))

# The + on a cut between two touching clips (cf-cutplus.js, user 2026-11-30).
HOOKS.append(("editor/editor.js", "a shot between touching clips",
              '    if (space < 40) continue;\n    const hint = document.createElement("div");\n',
              '    if (space < 40) {\n'
              '      blocks.push(...cfTimeline.cutPlus.mark(before, after, px));  // CreativeField: a + on the cut puts a shot in between\n'
              '      continue;\n    }\n    const hint = document.createElement("div");\n'))
HOOKS.append(("editor/editor.js", "cut plus tools",
              'cfTimeline.bind(cfTools, { renderTimeline, showFrame, itemLength });',
              'cfTimeline.cutPlus.bind(cfTools, { openContextMenu, act, addLinked, bridgeable, addShot: cfFlow.addShot });  // CreativeField: the + on a cut\n'
              'cfTimeline.bind(cfTools, { renderTimeline, showFrame, itemLength });'))
HOOKS.append(("editor/editor.css", "cut plus styles", '.cf-insert-line {',
              '.cf-cut-plus { position: absolute; top: 0; bottom: 0; width: 0; z-index: 4; pointer-events: none; }'
              '  /* CreativeField: the + on a cut between touching clips */\n'
              '.cf-cut-plus::before { content: ""; position: absolute; top: 4px; bottom: 4px; left: -1px; width: 2px; border-radius: 1px;'
              ' background: color-mix(in srgb, black 75%, transparent); opacity: 0; transition: opacity .12s; }\n'
              '.cf-cut-plus button { position: absolute; top: 10px; left: 0; translate: -50% 0; width: 18px; height: 18px; padding: 0;'
              ' display: grid; place-items: center; border-radius: 50%; border: 1px solid var(--line-hi); background: var(--raised);'
              ' color: var(--text); cursor: pointer; opacity: 0; pointer-events: none; transition: opacity .12s; }\n'
              '.cf-cut-plus button svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }\n'
              '.cf-cut-plus.near::before, .cf-cut-plus.near button, .cf-cut-plus button:focus-visible { opacity: 1; pointer-events: auto; }\n'
              '.cf-cut-plus button:hover, .cf-cut-plus button:focus-visible { border-color: var(--tungsten); color: var(--tungsten); }\n'
              '.cf-insert-line {'))

# A clip that is rendering stands out from a selected one (user 2026-11-30: "a more dominant hint, the outline a few
# pixels thicker"): 3 px more blue inside its frame, over its pictures.
HOOKS.append(("editor/editor.css", "rendering clip outline", '.block.rendering { border-color: var(--live); }\n',
              '.block.rendering { border-color: var(--live); }\n'
              '.block.rendering::after { box-shadow: inset 0 0 0 3px var(--live); border-radius: 3px; }'
              '  /* CreativeField: a rendering clip, 5 px of blue */\n'))

# Side panels (user 2026-11-30): References fills its box, the right panel is boxes like the left, a dragged box shows
# where it lands.
HOOKS.append(("editor/editor.css", "boxed right panel and drop hints", ".cf-card-mark {",
              '/* CreativeField: the References grid fills its box (the 50% cap of #cast kept it at one row) */\n.cf-card #cast { flex: 1 1 auto; max-height: none; }\n#inspector { gap: var(--cf-gap, 10px); background: transparent; box-shadow: none; border-left: 0; border-radius: 0; }  /* CreativeField: the right panel as boxes, as the left */\n#inspector.cf-docked .insp-body { gap: var(--cf-gap, 10px); }\n#inspector > .insp-tabs { padding: 6px; border-bottom: 0; border-radius: var(--cf-box-radius, 14px); background: var(--cf-box, var(--panel)); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.07); }\n#inspector .inspector-head, #inspector .insp-body > .section, #inspector .inspector-foot { margin: 0; border: 0; border-radius: var(--cf-box-radius, 14px); background: var(--cf-box, var(--panel)); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.07); }\n#inspector .insp-body > .section { padding: 12px 14px 6px; }\n#cfDockRight.cf-dock { padding: 0; overflow: visible; }\n#cfDockRight .cf-card { background: var(--cf-box, var(--panel)); }\n.cf-card-mark { height: 4px; box-shadow: 0 0 8px var(--tungsten); }  /* CreativeField: where a dragged box lands */\n.cf-card-ghost { position: fixed; z-index: 1001; padding: 4px 10px; border-radius: var(--radius); border: 1px solid var(--tungsten); background: var(--raised); color: var(--text); font-size: 12px; font-weight: 600; pointer-events: none; }\n.cf-drop-side { outline: 1px dashed color-mix(in srgb, var(--tungsten) 60%, transparent); outline-offset: 3px; }\n.cf-card.cf-card-stack::after { content: attr(data-stack); position: absolute; inset: 0; z-index: 4; display: grid; place-items: center; border-radius: inherit; background: color-mix(in srgb, var(--tungsten) 14%, transparent); color: var(--text); font-size: 12px; font-weight: 600; pointer-events: none; }\n' + ".cf-card-mark {"))

HOOKS.append(("editor/editor.css", "docked boxes keep their height", ".cf-card-ghost {",
              "#cfDockRight.cf-dock { flex: 0 0 auto; }  /* CreativeField: boxes docked on the right keep their height, up to 60% */\n"
              ".cf-card-ghost {"))

# A placed clip's frame (user 2026-11-30, editor/cf-reframe.js): the control in the Timeline tab, the viewer, and the
# export's crop of each clip before its output size (cf_studio.item_crop); V2 crops in cf_v2.lay.
HOOKS.append(("editor/editor.js", "frame control",
              '  const use = takeUse(item);\n  if (use) box.append(use);\n  return [box];\n',
              '  const use = takeUse(item);\n  if (use) box.append(use);\n'
              '  box.append(cfTimeline.reframe.controls(item));  // CreativeField: the frame of a placed clip, another part of its picture\n'
              '  return [box];\n'))
HOOKS.append(("editor/editor.js", "frame viewer",
              'cfTimeline.bind(cfTools, { renderTimeline, showFrame, itemLength });  // CreativeField: timeline editing\n',
              'cfTimeline.bind(cfTools, { renderTimeline, showFrame, itemLength });  // CreativeField: timeline editing\n'
              'cfTimeline.reframe.bind(cfTools);  // CreativeField: the viewer shows the frame of each placed clip\n'))
HOOKS.append(("project.py", "frame in the export",
              '    for index, item in enumerate(items):\n        args += ["-i", paths[item["clip"]]]\n        speed = clean_speed(item.get("speed"))\n',
              '    cf_finish = finish  # CreativeField: each clip shows its frame (cf_frame), cropped before the output size\n'
              '    for index, item in enumerate(items):\n        args += ["-i", paths[item["clip"]]]\n'
              '        finish = cf_studio.item_crop(item, cf_finish, project) + cf_finish  # CreativeField: the frame of this clip in the shape of the cut\n'
              '        speed = clean_speed(item.get("speed"))\n'))
HOOKS.append(("project.py", "frame in the export ends with the clips",
              '    extra = []\n    for row in project.get("sounds") or []:\n',
              '    finish = cf_finish  # CreativeField: what follows the clips (V2, VFX) starts from the whole picture\n'
              '    extra = []\n    for row in project.get("sounds") or []:\n'))

# The cut in another shape (user 2026-11-30): the export takes the shape's size, the viewer shows it.
HOOKS.append(("editor_api.py", "the cut in another shape",
              '        args = store.export_command(data, paths, target, scale=scale, quality=quality, sound_paths=sound_paths,\n'
              '                                    effect_paths=effect_paths)\n',
              '        args = store.export_command(data, paths, target, scale=scale, quality=quality, sound_paths=sound_paths,\n'
              '                                    effect_paths=effect_paths, **cf_api.shape_size(data))  # CreativeField: the cut in its shape\n'))
HOOKS.append(("editor/editor.js", "the viewer in the shape of the cut",
              '  if (shape) $("screen").style.setProperty("--frame", String(shape[0] / shape[1]));\n',
              '  if (shape) $("screen").style.setProperty("--frame", String(shape[0] / shape[1]));\n'
              '  cfTimeline.reframe.screenShape(shape);  // CreativeField: the viewer shows the shape of the cut\n'))

HOOKS.append(("project.py", "frame in the shape of the cut",
              '        finish = cf_studio.item_crop(item) + cf_finish  # CreativeField: the frame of this clip\n',
              '        finish = cf_studio.item_crop(item, cf_finish, project) + cf_finish  # CreativeField: the frame of this clip in the shape of the cut\n'))

UPGRADES = {
    "frame in the shape of the cut": ['        finish = cf_studio.item_crop(item, cf_finish) + cf_finish  # CreativeField: the frame of this clip, in the shape of the cut\n'],
    "VFX drawn over V2": ['  const item = cfTimeline.v2.at(frame) || leading(frame);  // CreativeField: picture 2 lies under a VFX clip where it covers V1\n'],
    "VFX preview over V2": ['  const cfCover = cfTimeline.v2.cover();  // CreativeField: picture 2 lies under a VFX clip in the live preview too\n'],
}

# Retake I to O from a clip's menu (editor/cf-retake.js, user 2026-11-30): the range note, where people look for it.
HOOKS.append(("editor/editor.js", "retake menu import",
              'import * as cfEffects from "./cf-effects.js";  // CreativeField: effects panel\n',
              'import * as cfEffects from "./cf-effects.js";  // CreativeField: effects panel\n'
              'import * as cfRetake from "./cf-retake.js";  // CreativeField: Retake I to O in the clip menu\n'))
HOOKS.append(("editor/editor.js", "retake in the item menu",
              '    act("Render final", () => cfFrame.renderFrom(item, clip, "final", cfTools()), { off: cfRenderOff(clip, busy) }),\n'
              '    ...cfFrame.menuRow(clip, cfTools(), act),\n',
              '    act("Render final", () => cfFrame.renderFrom(item, clip, "final", cfTools()), { off: cfRenderOff(clip, busy) }),\n'
              '    ...cfFrame.menuRow(clip, cfTools(), act),\n'
              '    ...cfRetake.menuRow(item, cfTools(), act, startNote, rendered),  // CreativeField: Retake I to O\n'))

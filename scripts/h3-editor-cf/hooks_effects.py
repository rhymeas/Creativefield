"""Hooks for the Film Studio effects panel (user 2026-11-29); apply.py adds them to its HOOKS.

editor/cf-effects.js draws the panel, takes drops on the timeline, draws the length handles and previews the effects;
cf_effects.py holds the effect list for the export and renders edge fades. Kept in its own file, like hooks_refs.py.
"""

HOOKS = [
    ("editor/editor.js", "effects panel import",
     'import * as cfBoard from "./cf-board.js";\n',
     'import * as cfBoard from "./cf-board.js";\n'
     'import * as cfEffects from "./cf-effects.js";  // CreativeField: effects panel\n'),
    ("editor/editor.js", "effects panel bind",
     'cfSpan.bind(cfTools);\n',
     'cfSpan.bind(cfTools);\n'
     'cfEffects.bind(cfTools, { setTransition, renderTimeline, showFrame, previousItem, itemLength, front: () => front });  // CreativeField: effects panel\n'),
    ("editor/editor.js", "effects in the transition list",
     '  for (const [value, text] of [["none", "None"], ["dissolve", "Dissolve"], ["black", "Dip to black"], ["wipe", "Wipe"]]) {\n',
     '  for (const [value, text] of cfEffects.choices()) {  // CreativeField: effects panel\n'),
    ("editor/editor.js", "effects preview",
     '  if (kind === "wipe") {\n    back.style.opacity = "";\n',
     '  if (cfEffects.mix(kind, progress, front, back)) return;  // CreativeField: effects panel\n'
     '  if (kind === "wipe") {\n    back.style.opacity = "";\n'),
    ("editor/editor.js", "effects preview reset",
     '    video.style.clipPath = "";\n    video.volume = cfLevel;  // CreativeField: preview volume\n',
     '    video.style.clipPath = "";\n    cfEffects.reset(video);  // CreativeField: effects panel\n'
     '    video.volume = cfLevel;  // CreativeField: preview volume\n'),
    ("editor/editor.js", "effects on the clips",
     '      block.append(mark);\n    }\n    if (job && state.running === job) {\n',
     '      block.append(mark);\n    }\n    cfEffects.decorate(block, item);  // CreativeField: effects panel, handles and edge fades\n'
     '    if (job && state.running === job) {\n'),
    ("editor/editor.css", "effects panel styles",
     '.block .tr { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(90deg, rgba(224, 162, 74, 0.08), rgba(224, 162, 74, 0.5)); border-right: 1px solid var(--tungsten); pointer-events: none; }\n',
     '.block .tr { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(90deg, rgba(224, 162, 74, 0.08), rgba(224, 162, 74, 0.5)); border-right: 1px solid var(--tungsten); pointer-events: none; }\n'
     '.cf-fx-head h2 { margin: 0; }  /* CreativeField: effects panel */\n'
     '.cf-fx-fold { display: flex; align-items: center; gap: 8px; padding: 0; background: transparent; font: inherit; font-weight: 600; color: inherit; }\n'
     '.cf-fx-fold::before { content: ""; width: 6px; height: 6px; border-right: 1.6px solid var(--muted); border-bottom: 1.6px solid var(--muted); transform: rotate(-45deg); transition: transform 0.15s; }\n'
     '.cf-fx-fold[aria-expanded="true"]::before { transform: rotate(45deg); }\n'
     '.cf-fx { flex: none; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; padding: 2px 4px 2px 0; }\n'
     '.cf-fx-group { grid-column: 1 / -1; margin: 6px 0 0; font-size: 11px; font-weight: 600; color: var(--muted); }\n'
     '.cf-fx-tile { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 5px 6px; border: 1px solid transparent; border-radius: var(--radius); background: transparent; color: var(--muted); font-size: 12px; text-align: left; cursor: grab; }\n'
     '.cf-fx-tile:hover { background: var(--raised); color: var(--text); }\n'
     '.cf-fx-tile:active { cursor: grabbing; border-color: var(--tungsten); }\n'
     '.cf-fx-tile > span:last-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n'
     '.cf-fx-thumb { position: relative; flex: none; width: 30px; height: 18px; overflow: hidden; border-radius: 3px; background: #3a3f46; }\n'
     '.cf-fx-thumb i { position: absolute; inset: 0; background: color-mix(in srgb, var(--tungsten) 70%, #2a2d33); opacity: 0.55; }\n'
     '.cf-fx-thumb[data-fx="black"] i { background: #000; opacity: 0.8; clip-path: inset(0 35%); }\n'
     '.cf-fx-thumb[data-fx="white"] i { background: #f4f1ea; opacity: 0.85; clip-path: inset(0 35%); }\n'
     '.cf-fx-thumb[data-fx="wipe"] i { opacity: 1; clip-path: inset(0 50% 0 0); }\n'
     '.cf-fx-thumb[data-fx="slide"] i { opacity: 1; transform: translateX(45%); }\n'
     '.cf-fx-thumb[data-fx="zoom"] i { opacity: 0.7; transform: scale(0.45); border-radius: 2px; }\n'
     '.cf-fx-thumb[data-fx="blur"] i { opacity: 0.8; filter: blur(3px); }\n'
     '.cf-fx-thumb[data-fx="iris"] i { opacity: 1; clip-path: circle(32% at 50% 50%); }\n'
     '.cf-fx-tile:hover .cf-fx-thumb i { animation: cf-fx-play 1.4s ease-in-out infinite alternate; }\n'
     '@keyframes cf-fx-play { from { opacity: 0; } to { opacity: 1; } }\n'
     '.cf-fx-tile:hover .cf-fx-thumb[data-fx="wipe"] i { animation-name: cf-fx-wipe; }\n'
     '@keyframes cf-fx-wipe { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0 0 0 0); } }\n'
     '.cf-fx-tile:hover .cf-fx-thumb[data-fx="slide"] i { animation-name: cf-fx-slide; }\n'
     '@keyframes cf-fx-slide { from { transform: translateX(100%); } to { transform: translateX(0); } }\n'
     '.cf-fx-tile:hover .cf-fx-thumb[data-fx="zoom"] i { animation-name: cf-fx-zoom; }\n'
     '@keyframes cf-fx-zoom { from { transform: scale(0.1); opacity: 0; } to { transform: scale(1); opacity: 1; } }\n'
     '.cf-fx-tile:hover .cf-fx-thumb[data-fx="iris"] i { animation-name: cf-fx-iris; }\n'
     '@keyframes cf-fx-iris { from { clip-path: circle(0% at 50% 50%); } to { clip-path: circle(75% at 50% 50%); } }\n'
     '@media (prefers-reduced-motion: reduce) { .cf-fx-tile:hover .cf-fx-thumb i { animation: none; } }\n'
     '.cf-fx-ghost { position: absolute; top: 2px; bottom: 2px; z-index: 4; width: 0; border-left: 2px solid var(--tungsten); pointer-events: none; }\n'
     '.cf-fx-ghost::after { content: attr(data-kind); position: absolute; top: -2px; left: 4px; padding: 1px 5px; border-radius: 3px; background: var(--tungsten); color: #111; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }\n'
     '.cf-fx-edge { position: absolute; top: 0; bottom: 0; pointer-events: none; }\n'
     '.cf-fx-edge.in { left: 0; background: linear-gradient(90deg, rgba(0, 0, 0, 0.85), rgba(0, 0, 0, 0)); border-right: 1px solid var(--tungsten); }\n'
     '.cf-fx-edge.out { right: 0; background: linear-gradient(270deg, rgba(0, 0, 0, 0.85), rgba(0, 0, 0, 0)); border-left: 1px solid var(--tungsten); }\n'
     '.cf-fx-edge.in.white { background: linear-gradient(90deg, rgba(255, 255, 255, 0.7), rgba(255, 255, 255, 0)); }\n'
     '.cf-fx-edge.out.white { background: linear-gradient(270deg, rgba(255, 255, 255, 0.7), rgba(255, 255, 255, 0)); }\n'
     '.cf-fx-handle { position: absolute; top: 0; bottom: 0; z-index: 3; width: 8px; cursor: ew-resize; }\n'
     '.cf-fx-handle::after { content: ""; position: absolute; top: 25%; bottom: 25%; left: 3px; width: 2px; border-radius: 1px; background: var(--tungsten); opacity: 0; transition: opacity 0.12s; }\n'
     '.block:hover .cf-fx-handle::after, .cf-fx-handle:active::after { opacity: 1; }\n'
     '.cf-fx-x { position: absolute; top: 2px; z-index: 4; display: none; width: 14px; height: 14px; padding: 0; border-radius: 3px; background: rgba(0, 0, 0, 0.6); color: var(--text); font-size: 11px; line-height: 14px; }\n'
     '.block:hover .cf-fx-x { display: block; }\n'
     '.cf-fx-x:hover { background: var(--tungsten); color: #111; }\n'
     '.cf-fx-tip { position: fixed; z-index: 1000; padding: 2px 6px; border-radius: 4px; background: var(--raised); color: var(--text); font-size: 11px; pointer-events: none; }\n'
     '.cf-fx-overlay { position: absolute; inset: 0; z-index: 5; opacity: 0; pointer-events: none; background: black; }\n'),
    ("project.py", "effects import",
     '    from . import cf_refpacks  # CreativeField: RefPacks\n',
     '    from . import cf_refpacks  # CreativeField: RefPacks\n    from . import cf_effects  # CreativeField: effects panel\n'),
    ("project.py", "effects import plain",
     '    import cf_refpacks  # CreativeField: RefPacks\n',
     '    import cf_refpacks  # CreativeField: RefPacks\n    import cf_effects  # CreativeField: effects panel\n'),
    ("project.py", "effects transitions",
     'TRANSITIONS = {"dissolve": "fade", "black": "fadeblack", "wipe": "wipeleft"}\n',
     'TRANSITIONS = dict(cf_effects.TRANSITIONS)  # CreativeField: effects panel, one list for preview and export\n'),
    ("project.py", "effects edge fades video",
     '        chains.append("[%s:v]trim=start_frame=%s:end_frame=%s,setpts=(PTS-STARTPTS)/%.5f,%s%s[v%s]" % (index, first, last, speed, finish, cf_grade.item_chain(project, clips[item["clip"]]), index))  # CreativeField: grading after the frame rate\n',
     '        chains.append("[%s:v]trim=start_frame=%s:end_frame=%s,setpts=(PTS-STARTPTS)/%.5f,%s%s%s[v%s]" % (index, first, last, speed, finish, cf_grade.item_chain(project, clips[item["clip"]]),\n'
     '                                                                                                       cf_effects.edge_chain(item, item_length(item), FPS), index))  # CreativeField: grading after the frame rate, then edge fades\n'),
    ("project.py", "effects edge fades sound",
     '            index, first / float(FPS), last / float(FPS), tempo + "," if tempo else "", "volume=0," if item.get("muted") else "", sound, index))\n',
     '            index, first / float(FPS), last / float(FPS), tempo + "," if tempo else "",\n'
     '            ("volume=0," if item.get("muted") else "") + cf_effects.edge_audio(item, item_length(item), FPS), sound, index))  # CreativeField: edge fades\n'),
    ("project.py", "effects in the summary",
     '        if item.get("transition"):\n            entry["transition"] = item["transition"]\n',
     '        if item.get("transition"):\n            entry["transition"] = item["transition"]\n'
     '        if item.get("cf_edge"):  # CreativeField: effects panel, edge fades\n            entry["edge"] = item["cf_edge"]\n'),
]

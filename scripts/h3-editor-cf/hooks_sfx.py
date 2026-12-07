"""Hooks for generating synchronized SFX directly from a Film Studio clip (cf_sfx.py, editor/cf-sfx.js)."""

HOOKS = [
    ("editor/editor.js", "sfx module import",
     'import * as cfRetake from "./cf-retake.js";  // CreativeField: Retake I to O in the clip menu\n',
     'import * as cfRetake from "./cf-retake.js";  // CreativeField: Retake I to O in the clip menu\n'
     'import * as cfSfx from "./cf-sfx.js";  // CreativeField: Generate SFX in the clip menu\n'),
    ("editor/editor.js", "sfx in the item menu",
     '    ...cfRetake.menuRow(item, cfTools(), act, startNote, rendered),  // CreativeField: Retake I to O\n',
     '    ...cfRetake.menuRow(item, cfTools(), act, startNote, rendered),  // CreativeField: Retake I to O\n'
     '    ...cfSfx.menuRow(item, clip, cfTools(), act, rendered),  // CreativeField: Generate SFX\n'),
]

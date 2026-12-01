"""Hooks for the Film Studio's second picture track, V2 (user 2026-11-30); apply.py adds them to its HOOKS.

cf_v2.py builds V2's export filters; these hooks call it from project.py's export, plan and range slice. The export
already gets every clip's active take file in `paths` (editor_api.export and the rating range build it for all clips,
not only V1's), so editor_api.py needs no hook. Kept in its own file, like hooks_effects.py.
"""

HOOKS = [
    ("project.py", "V2 import",
     '    from . import cf_effects  # CreativeField: effects panel\n',
     '    from . import cf_effects  # CreativeField: effects panel\n    from . import cf_v2  # CreativeField: V2 picture track\n'),
    ("project.py", "V2 import plain",
     '    import cf_effects  # CreativeField: effects panel\n',
     '    import cf_effects  # CreativeField: effects panel\n    import cf_v2  # CreativeField: V2 picture track\n'),
    # V2 goes over the joined V1 cut before the VFX clips are laid and before cf_grade.finish_video, so VFX draws over
    # it and the whole-cut look covers it. Its sound joins the extra sounds' mix. With no V2 items lay() adds nothing
    # and the mix line reads exactly as before.
    ("project.py", "V2 laid over the cut",
     '    if extra:\n        # The cut sets the length: a sound that runs past its end is cut there.\n'
     '        chains.append("[%s]%samix=inputs=%s:duration=first:dropout_transition=0:normalize=0[mix]" % (\n'
     '            audio, "".join("[%s]" % label for label in extra), len(extra) + 1))\n',
     '    video, cf_v2_sounds, cf_v2_inputs = cf_v2.lay(project, sys.modules[__name__], args, chains, paths, video, cursor, finish,\n'
     '                                                  len(items) + len(extra))  # CreativeField: V2 over the cut, under the VFX clips\n'
     '    if extra or cf_v2_sounds:\n        # The cut sets the length: a sound that runs past its end is cut there.\n'
     '        chains.append("[%s]%samix=inputs=%s:duration=first:dropout_transition=0:normalize=0[mix]" % (\n'
     '            audio, "".join("[%s]" % label for label in extra + cf_v2_sounds), len(extra + cf_v2_sounds) + 1))\n'),
    ("project.py", "VFX inputs follow V2",
     '        number = len(items) + len(extra) + laid\n',
     '        number = len(items) + len(extra) + cf_v2_inputs + laid  # CreativeField: VFX inputs follow the V2 ones\n'),
    ("project.py", "V2 in the export plan",
     '            "effects_stale": sum(1 for e in effects if effect_stale(project, e))}\n',
     '            "effects_stale": sum(1 for e in effects if effect_stale(project, e)),\n'
     '            **cf_v2.plan(project, sys.modules[__name__], end)}  # CreativeField: V2 clips, drafts and missing takes\n'),
    ("project.py", "V2 in a range",
     '    out["timeline"] = items\n    sounds = []\n',
     '    out["timeline"] = items\n'
     '    if project.get("cf_v2"):\n'
     '        out["cf_v2"] = cf_v2.slice_items(project, sys.modules[__name__], first, last)  # CreativeField: V2 in a rated range\n'
     '    sounds = []\n'),
    # A VFX clip's stamp names the V2 clips under it too (user 2026-11-30: a VFX clip over Picture 2 had baked in V1).
    ("project.py", "VFX stamp sees V2",
     '                         clean_speed(item.get("speed")), transition.get("type"), transition.get("frames")])\n    return rows\n',
     '                         clean_speed(item.get("speed")), transition.get("type"), transition.get("frames")])\n    rows += cf_v2.below_rows(project, effect, active_take, item_length, clean_speed)  # CreativeField: a VFX take is drawn over V2 too\n    return rows\n'),
]

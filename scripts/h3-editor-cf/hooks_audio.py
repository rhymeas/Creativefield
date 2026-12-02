"""Hook: every H3 clip's sound in a Film Studio export gets the app's clean-up plus its whine notches (cf_audio.py,
native-workflows/h3-audio-polish.json, user 2026-12-02 "still high pitch noise"). Imported footage is left as it is.
apply.py adds it to its HOOKS after the effects hooks, whose sound line it extends; kept in its own file like
hooks_effects.py. project.py is part of a package, so the import is relative first, with the plain import for the
editor's own tests."""

HOOKS = [
    ("project.py", "audio import relative",
     '    from . import cf_effects  # CreativeField: effects panel\n',
     '    from . import cf_effects  # CreativeField: effects panel\n    from . import cf_audio  # CreativeField: H3 sound clean-up\n'),
    ("project.py", "audio import plain",
     '    import cf_effects  # CreativeField: effects panel\n',
     '    import cf_effects  # CreativeField: effects panel\n    import cf_audio  # CreativeField: H3 sound clean-up\n'),
    ("project.py", "audio clean-up per clip",
     '            ("volume=0," if item.get("muted") else "") + cf_effects.edge_audio(item, item_length(item), FPS), sound, index))  # CreativeField: edge fades\n',
     '            ("volume=0," if item.get("muted") else "") + cf_audio.clean(paths[item["clip"]], clips[item["clip"]])\n'
     '            + cf_effects.edge_audio(item, item_length(item), FPS), sound, index))  # CreativeField: H3 sound clean-up, then edge fades\n'),
]

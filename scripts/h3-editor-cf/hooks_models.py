"""Missing film models and ComfyUI refusals in plain words (cf_models.py)."""

HOOKS = [
    ("project.py", "no film models, no render",
     '    length = linked_length(link, clip.get("seconds", 5)) if link else snap_frames(clip.get("seconds", 5))\n',
     '    length = linked_length(link, clip.get("seconds", 5)) if link else snap_frames(clip.get("seconds", 5))\n'
     '    from . import cf_models  # CreativeField: a computer without the film models says so plainly\n'
     '    cf_models.require_film_models((unet, models["clip"], models["vae"], models["audio_vae"]), available, profile_status, encoder_status)\n'),
    ("editor_api.py", "a refusal in plain words",
     '        raise Refused(message.strip())\n',
     '        from . import cf_models  # CreativeField: one plain sentence, ComfyUI\'s own words go to its log\n'
     '        raise Refused(cf_models.plain_refusal(message.strip()))\n'),
    # The app installs models while the editor is open (FilmModels.tsx): read the list again, no reload.
    ("editor/editor.js", "models that arrived",
     'async function refreshProjects(selected) {\n',
     '// CreativeField: the app installed models while this page was open.\n'
     'addEventListener("message", async (event) => {\n'
     '  if (event.origin !== location.origin || event.data?.type !== "creativefield:models") return;\n'
     '  await refreshProjects(state.folder);\n'
     '  renderAll();\n'
     '});\n\n'
     'async function refreshProjects(selected) {\n'),
]

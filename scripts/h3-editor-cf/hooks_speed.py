"""Hooks for a fast Film Studio (user 2026-12-03: "make the film editor performance and feature latency as fast as
possible"); apply.py adds them to its HOOKS.

Tiles show thumbnails (cf_thumb.py, GET /h3take/api/thumb): the References panel, a clip's cast picks and frame slots,
person cards, a person's other pictures and the catalog drew every reference at full size (six 7-10 MB PNGs, 48 MB,
to open The_Last_Crossing). Only display-only <img> tiles change; anything that reads a picture's pixels (cf-refs.js's
viewer, quick edits, crops, uploads) still loads the picture itself through assetUrl.

The four score tables of editor_api are kept on disk (cf_scorecache.py), so a restarted worker does not score
every cut again while it serves the film.
"""

HOOKS = [
    ("editor/editor.js", "thumbnail url",
     'const assetUrl = (asset) => viewUrl(asset.file, asset.subfolder);\n',
     'const assetUrl = (asset) => viewUrl(asset.file, asset.subfolder);\n'
     '// CreativeField: a tile-sized copy for display-only pictures (cf_thumb.py); pixel tools keep assetUrl\n'
     'const thumbUrl = (asset, w = 256) => h3base + "/h3take/api/thumb?filename=" + encodeURIComponent(asset.file) + "&subfolder=" + encodeURIComponent(asset.subfolder || "") + "&w=" + w;\n'),
    ("editor/editor.js", "thumbnail frame slot",
     '    image.alt = label;\n    image.src = assetUrl(clip[side]);\n',
     '    image.alt = label;\n    image.src = thumbUrl(clip[side], 512);  // CreativeField: thumbnail (frame slot)\n'),
    ("editor/editor.js", "thumbnail cast pick",
     '    if (person.file) {\n      image.alt = "";\n      image.src = assetUrl(person);\n    } else {\n',
     '    if (person.file) {\n      image.alt = "";\n      image.src = thumbUrl(person);  // CreativeField: thumbnail (cast pick)\n    } else {\n'),
    ("editor/editor.js", "thumbnail references tile",
     '      image = document.createElement("img");\n      image.alt = "";\n      image.src = assetUrl(person);\n',
     '      image = document.createElement("img");\n      image.alt = "";\n      image.src = thumbUrl(person);  // CreativeField: thumbnail (references tile)\n'),
    ("editor/editor.js", "thumbnail other pictures",
     '    const image = document.createElement("img");\n    image.src = assetUrl(asset);\n    image.alt = "Another picture of " + person.name;\n',
     '    const image = document.createElement("img");\n    image.src = thumbUrl(asset);  // CreativeField: thumbnail (other pictures)\n    image.alt = "Another picture of " + person.name;\n'),
    ("editor/editor.js", "thumbnail person card",
     '    image.alt = person.name;\n    image.src = assetUrl(person);\n    card.append(image);\n',
     '    image.alt = person.name;\n    image.src = thumbUrl(person, 512);  // CreativeField: thumbnail (person card)\n    card.append(image);\n'),
    ("editor/editor.js", "thumbnail portrait",
     '      image.className = "portrait";\n      image.alt = person.name;\n      image.src = assetUrl(person);\n',
     '      image.className = "portrait";\n      image.alt = person.name;\n      image.src = thumbUrl(person, 1024);  // CreativeField: thumbnail (portrait in the dialog)\n'),
    ("editor/editor.js", "thumbnail catalog card",
     '        picture.alt = "";\n        picture.src = assetUrl(entry);\n',
     '        picture.alt = "";\n        picture.src = thumbUrl(entry);  // CreativeField: thumbnail (catalog card)\n'),
] + [
    ("editor_api.py", "scores kept: " + name,
     table + " = {}\n",
     "from . import cf_scorecache  # CreativeField: scores kept across restarts (" + name + ")\n" + table + " = cf_scorecache.Store(\"" + name + "\")\n")
    for name, table in (("cut", "CUT_SCORES"), ("sound", "SOUND_SCORES"), ("inside", "INSIDE_SCORES"), ("fine", "FINE_SCORES"))
]

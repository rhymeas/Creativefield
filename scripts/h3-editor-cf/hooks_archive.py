"""Hooks for a project as one zip (archive.py and editor_api.py); apply.py adds them to its HOOKS.

A "cut" zip also keeps the takes of clips that are only on Picture 2 (cf_v2) or inside a nest the cut uses
(cf_nests placed by cf_nest_uses, or open in cf_view, whose main track then waits there); upstream counts the main
timeline alone and drops them. A nest nothing uses keeps none. VFX clips draw the picture below them and name no take.

POST /h3take/api/projects/open?name=<folder> opens a zip under that folder name, so the caller knows the address in
advance. A name the folder rule would change is refused, and so is one already in use: nothing is overwritten and no
number is added. The project's title stays the zip's own.

GET /h3take/api/projects/open says that this editor can do that (an editor without these hooks answers no such GET),
and with ?name=<folder> where that open stands: opening (still unpacking, also after its sender went away), ready,
partial (a folder an open never finished) or absent. DELETE removes a partial cf- folder, which has no project to trash.
"""

HOOKS = [
    ("archive.py", "second-track and nested takes count as placed",
     '    placed = {item.get("clip") for item in out.get("timeline", [])}\n',
     '    view = out.get("cf_view") or {}  # CreativeField: V2 and used nests are on the cut too; an open nest keeps the main track in cf_view\n'
     '    used = {use.get("nest") for use in out.get("cf_nest_uses") or []} | {view.get("nest")}\n'
     '    nested = [item for nest in out.get("cf_nests") or [] if nest.get("id") in used for item in nest.get("items") or []]\n'
     '    placed = {item.get("clip") for item in out.get("timeline", []) + (view.get("main") or []) + (out.get("cf_v2") or []) + nested}\n'),
    ("editor_api.py", "open a zip under a given folder name",
     '            title = archive.free_name(store.clean_title(manifest.get("name") or "Opened project"), project_folders(), store.slug)\n'
     '            made = store.slug(title)\n'
     '            manifest, data = await asyncio.to_thread(archive.unpack, upload, os.path.join(root(), made))\n'
     '        except (archive.ArchiveError, ValueError) as error:\n'
     '            return refused(plain(error))\n',
     '            made = request.query.get("name")  # CreativeField: open under a given folder name\n'
     '            if made is None:\n'
     '                title = archive.free_name(store.clean_title(manifest.get("name") or "Opened project"), project_folders(), store.slug)\n'
     '                made = store.slug(title)\n'
     '            else:\n'
     '                if store.slug(made) != made or not archive._plain(made):\n'
     '                    return refused("%r cannot be a project folder: use letters, numbers, - and _, up to 64" % made[:80])\n'
     '                if made.lower() in {name.lower() for name in os.listdir(root())}:\n'
     '                    return refused("a project folder %s already exists, so nothing was opened" % made, 409)\n'
     '                title = store.clean_title(manifest.get("name") or made)\n'
     '            manifest, data = await asyncio.to_thread(archive.unpack, upload, os.path.join(root(), made))\n'
     '        except FileExistsError:  # CreativeField: two opens of one name at once; the first has it\n'
     '            return refused("a project folder of that name already exists, so nothing was opened", 409)\n'
     '        except (archive.ArchiveError, ValueError) as error:\n'
     '            return refused(plain(error))\n'),
    ("editor_api.py", "a named open is known while it runs",
     'async def open_project(request):\n'
     '    """Open a zip made by Download as zip as a new project.',
     'OPENING = []  # CreativeField: folder names being opened right now\n\n\n'
     'async def open_project(request):  # CreativeField: a named open is known while it runs\n'
     '    name = request.query.get("name")\n'
     '    OPENING.append(name)\n'
     '    try:\n'
     '        return await open_zip(request)\n'
     '    finally:\n'
     '        OPENING.remove(name)\n\n\n'
     'async def open_state(request):\n'
     '    name = request.query.get("name")\n'
     '    if not name:\n'
     '        return web.json_response({"open_by_name": 1})\n'
     '    if store.slug(name) != name or not archive._plain(name):\n'
     '        return refused("that cannot be a project folder")\n'
     '    state = ("opening" if name in OPENING else "ready" if os.path.exists(project_file(name))\n'
     '             else "partial" if os.path.isdir(os.path.join(root(), name)) else "absent")\n'
     '    return web.json_response({"open_by_name": 1, "state": state})\n\n\n'
     'async def open_zip(request):\n'
     '    """Open a zip made by Download as zip as a new project.'),
    ("editor_api.py", "the route that says where a named open stands",
     '    ("POST", "/h3take/api/projects/open", "open_project"),\n',
     '    ("POST", "/h3take/api/projects/open", "open_project"),\n'
     '    ("GET", "/h3take/api/projects/open", "open_state"),  # CreativeField: where a named open stands\n'),
    ("editor_api.py", "a folder an open never finished can be removed",
     '    folder = store.slug(request.match_info["name"])\n'
     '    async with lock(folder):\n'
     '        data = read_project(folder)\n'
     '        if data.get("pending"):\n'
     '            return refused("%s is rendering. Cancel its renders, then delete it"',
     '    folder = store.slug(request.match_info["name"])\n'
     '    async with lock(folder):\n'
     '        half = os.path.join(root(), folder)  # CreativeField: a folder an open never finished has no project to read\n'
     '        if folder.startswith("cf-") and folder not in OPENING and os.path.isdir(half) and not os.path.exists(project_file(folder)):\n'
     '            shutil.rmtree(half)\n'
     '            return web.json_response({"deleted": folder})\n'
     '        data = read_project(folder)\n'
     '        if data.get("pending"):\n'
     '            return refused("%s is rendering. Cancel its renders, then delete it"'),
]

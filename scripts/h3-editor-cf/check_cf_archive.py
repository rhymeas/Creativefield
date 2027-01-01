"""The patched editor's zip: what a "cut" keeps, and opening it under a given folder name.
python check_cf_archive.py <patched editor folder> <empty data folder>   (run by test_apply_source.py)"""
import asyncio
import io
import json
import os
import sys
import threading
import types
import zipfile

EDITOR, DATA = sys.argv[1], sys.argv[2]
os.makedirs(DATA)
folder_paths = types.ModuleType("folder_paths")
folder_paths.get_output_directory = folder_paths.get_input_directory = folder_paths.get_user_directory = lambda: DATA
folder_paths.get_filename_list = lambda kind: []
sys.modules["folder_paths"] = folder_paths
package = types.ModuleType("h3ed")
package.__path__ = [EDITOR]
sys.modules["h3ed"] = package
server = types.ModuleType("server")
server.PromptServer = types.SimpleNamespace(instance=types.SimpleNamespace(send_sync=lambda *a: None))
sys.modules["server"] = server

import h3ed.editor_api as api  # noqa: E402


def request(body, **query):
    async def chunks(size):
        yield body
    return types.SimpleNamespace(content_length=len(body), content=types.SimpleNamespace(iter_chunked=chunks), query=query)


async def opened(body, **query):
    answer = await api.open_project(request(body, **query))
    return answer.status, json.loads(answer.body)


async def main():
    store = api.store
    base = os.path.join(api.root(), "film")
    data = store.new_project("Film")
    names = ("main", "second", "nested", "shelved", "unused")
    data["clips"] = [{"id": name, "name": name, "active": name + "_t", "takes": [
        {"id": name + "_t", "file": name + ".mp4", "subfolder": "%s/film/takes" % store.ROOT}]} for name in names]
    data["timeline"] = [{"id": "i1", "clip": "main", "start": 0, "in": 0, "out": 24}]
    data["cf_v2"] = [{"id": "i2", "clip": "second", "start": 0, "in": 0, "out": 24}]
    data["cf_nests"] = [{"id": "n1", "name": "Nest 1", "items": [{"id": "i3", "clip": "nested", "start": 0, "in": 0, "out": 24}]},
                        {"id": "n2", "name": "Nest 2", "items": [{"id": "i4", "clip": "shelved", "start": 0, "in": 0, "out": 24}]}]
    data["cf_nest_uses"] = [{"id": "u1", "nest": "n1", "start": 24, "in": 0, "out": 24}]
    api.commit("film", data, "create")
    os.makedirs(os.path.join(base, "takes"))
    for name in names:
        with open(os.path.join(base, "takes", name + ".mp4"), "wb") as file:
            file.write(name.encode())

    target = os.path.join(DATA, "film.zip")
    api.archive.pack(base, store.ROOT, "film", api.read_project("film"), "cut", target)
    with open(target, "rb") as file:
        body = file.read()
    with zipfile.ZipFile(io.BytesIO(body)) as zipped:
        files = sorted(n for n in zipped.namelist() if n.startswith("files/takes/"))
        clips = {c["id"]: c["active"] for c in json.loads(zipped.read("project.json"))["clips"]}
    assert files == ["files/takes/main.mp4", "files/takes/nested.mp4", "files/takes/second.mp4"], files
    assert clips == {"main": "main_t", "second": "second_t", "nested": "nested_t", "shelved": None, "unused": None}, clips
    # A nest open in its tab: the timeline shows the nest, the main track waits in cf_view and still counts.
    shown = dict(api.read_project("film"), cf_view={"nest": "n2", "main": data["timeline"]})
    shown["timeline"] = data["cf_nests"][1]["items"]
    kept = {c["id"]: c["active"] for c in api.archive.trimmed(shown, "cut")["clips"]}
    assert kept == {"main": "main_t", "second": "second_t", "nested": "nested_t", "shelved": "shelved_t", "unused": None}, kept

    status, answer = await opened(body, name="cf-x")
    assert (status, answer["folder"], answer["name"]) == (200, "cf-x", "Film"), answer
    paths = {t["subfolder"] for c in api.read_project("cf-x")["clips"] for t in c["takes"]}
    assert paths == {"%s/cf-x/takes" % store.ROOT}, paths

    before = api.read_project("cf-x")
    for taken in ("cf-x", "CF-X"):
        status, answer = await opened(body, name=taken)
        assert status == 409 and "already exists" in answer["error"], answer
    assert api.read_project("cf-x") == before
    for bad in ("", "../out", "a b", "con", "x" * 65):
        status, answer = await opened(body, name=bad)
        assert status == 400, (bad, status, answer)
    assert api.project_folders() == ["cf-x", "film"], api.project_folders()

    status, answer = await opened(body)  # without a name: the title, numbered when its folder is taken
    assert (status, answer["folder"], answer["name"]) == (200, "Film_2", "Film 2"), answer

    await where_an_open_stands(api, body)


async def state(name=None):
    query = {} if name is None else {"name": name}
    answer = await api.open_state(types.SimpleNamespace(query=query))
    return json.loads(answer.body)


async def removed(name):
    try:
        answer = await api.remove(types.SimpleNamespace(match_info={"name": name}, query={}))
    except Exception as error:  # the editor has no project to read
        return getattr(error, "status", 404)
    return answer.status


async def where_an_open_stands(api, body):
    assert ("GET", "/h3take/api/projects/open", "open_state") in api.ROUTES
    assert await state() == {"open_by_name": 1}
    assert await state("cf-y") == {"open_by_name": 1, "state": "absent"}
    assert (await state("cf-x"))["state"] == "ready"

    # An open goes on after its sender is gone: until it ends it is "opening" and there is nothing to remove.
    unpack, go = api.archive.unpack, threading.Event()

    def slow(source, target):
        os.makedirs(target)
        go.wait(20)
        os.rmdir(target)
        return unpack(source, target)

    api.archive.unpack = slow
    running = asyncio.ensure_future(opened(body, name="cf-y"))
    while not os.path.isdir(os.path.join(api.root(), "cf-y")):
        await asyncio.sleep(0.01)
    assert (await state("cf-y"))["state"] == "opening"
    assert await removed("cf-y") != 200 and os.path.isdir(os.path.join(api.root(), "cf-y"))
    go.set()
    assert (await running)[0] == 200
    api.archive.unpack = unpack
    assert (await state("cf-y"))["state"] == "ready"
    assert await removed("cf-y") == 200 and (await state("cf-y"))["state"] == "absent"

    # A folder an open never finished (ComfyUI closed while unpacking) can be removed; others are not touched.
    os.makedirs(os.path.join(api.root(), "cf-half", "takes"))
    os.makedirs(os.path.join(api.root(), "mine"))
    assert (await state("cf-half"))["state"] == "partial"
    assert await removed("cf-half") == 200 and (await state("cf-half"))["state"] == "absent"
    assert await removed("mine") != 200 and os.path.isdir(os.path.join(api.root(), "mine"))


asyncio.run(main())

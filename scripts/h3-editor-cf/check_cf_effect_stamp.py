"""The patched server's own effect handlers: a VFX take is stamped with what stood under it when its render began.
python check_cf_effect_stamp.py <patched editor folder> <empty data folder>   (run by test_apply_source.py)"""
import asyncio
import os
import subprocess
import sys
import types

EDITOR, DATA = sys.argv[1], sys.argv[2]
os.makedirs(DATA)
folder_paths = types.ModuleType("folder_paths")
folder_paths.get_output_directory = folder_paths.get_input_directory = folder_paths.get_user_directory = lambda: DATA
sys.modules["folder_paths"] = folder_paths
package = types.ModuleType("h3ed")
package.__path__ = [EDITOR]
sys.modules["h3ed"] = package
server = types.ModuleType("server")
server.PromptServer = types.SimpleNamespace(instance=types.SimpleNamespace(send_sync=lambda *a: None))
sys.modules["server"] = server

import h3ed.editor_api as api  # noqa: E402


def request(body=b"", json=None):
    async def read():
        return body

    async def parsed():
        return json
    return types.SimpleNamespace(match_info={"name": "film", "effect": effect}, query={"job": "j1"}, read=read, json=parsed)


async def main():
    global effect
    store = api.store
    data = store.new_project("film")
    data["clips"] = [{"id": "c1", "name": "Shot", "takes": [{"id": "red", "frames": 24}, {"id": "blue", "frames": 24}], "active": "red"}]
    data["timeline"] = [{"id": "i1", "clip": "c1", "start": 0, "in": 0, "out": 24}]
    effect = store.add_effect(data, {"frames": 2})["id"]
    api.commit("film", data, "create")
    picture = os.path.join(DATA, "f.jpg")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=red:s=64x64", "-frames:v", "1", picture], check=True)
    with open(picture, "rb") as file:
        jpeg = file.read()
    await api.effect_frames(request())  # the render begins over the red take
    data = api.read_project("film")
    data["clips"][0]["active"] = "blue"
    api.commit("film", data, "edit")
    await api.effect_frames(request((len(jpeg).to_bytes(4, "big") + jpeg) * 2))
    await api.effect_take(request(json={"job": "j1"}))
    data = api.read_project("film")
    assert data["effects"][0]["takes"], "the take was made"
    assert store.effect_stale(data, data["effects"][0]), "a take drawn over the red footage is out of date over the blue one"


asyncio.run(main())

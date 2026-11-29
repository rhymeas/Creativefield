"""Every generation keeps its data (cf_genrecord). Run with any Python 3: python scripts/h3-editor-cf/test_cf_genrecord.py"""
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cf_genrecord  # noqa: E402

GRAPH = {
    "5": {"class_type": "TextEncode", "inputs": {"prompt": "@Ingrid stands at the wheel in the wheelhouse, " * 3}},
    "6": {"class_type": "TextEncode", "inputs": {"negative": "blurry"}},
    "10": {"class_type": "LoadImage", "inputs": {"image": "cf/first.png"}},
    "11": {"class_type": "Loader", "inputs": {"unet_name": "h3.safetensors", "strength": 1.0}},
    "12": {"class_type": "Sampler", "inputs": {"seed": 4242, "model": ["11", 0]}},
}


def test_writes_record_beside_the_video():
    folder = tempfile.mkdtemp()
    project = {"name": "P", "style": "Live-action, cinematic", "cf_colour": {"main": "cold slate blue"}}
    clip = {"id": "c1", "action": "@Ingrid steers", "takes": [{"id": "t0"}]}
    job = {"clip": "c1", "take": "t1", "quality": "draft", "seed": 4242}
    kept = cf_genrecord.record(project, folder, job, GRAPH, clip)
    assert kept["file"] == "c1_t1.gen.json"
    assert kept["prompt"].startswith("@Ingrid stands")
    data = json.load(open(os.path.join(folder, "clips", kept["file"]), encoding="utf-8"))
    assert data["graph"] == GRAPH
    assert data["colour_card"] == {"main": "cold slate blue"} and data["style"] == "Live-action, cinematic"
    assert data["clip"]["action"] == "@Ingrid steers" and "takes" not in data["clip"]
    assert data["job"]["seed"] == 4242
    assert {f["value"] for f in data["files"]} == {"cf/first.png", "h3.safetensors"}
    assert [t["input"] for t in data["texts"]] == ["prompt", "negative"]


def test_unwritable_folder_still_keeps_the_text():
    blocker = tempfile.mktemp()
    open(blocker, "w").close()   # a file where the folder should be
    kept = cf_genrecord.record({}, blocker, {"clip": "c", "take": "t"}, GRAPH)
    assert kept["file"] is None and kept["prompt"].startswith("@Ingrid")


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)

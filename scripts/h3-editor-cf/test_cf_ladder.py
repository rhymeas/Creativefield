"""The Film Studio reads the one video ladder: the same numbers as Create Video, from one file."""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cf_ladder  # noqa: E402

REPO = json.load(open(os.path.join(HERE, "..", "..", "native-workflows", "video-tiers.json"), encoding="utf-8"))


def test_reads_the_one_file():
    assert cf_ladder.LADDER == REPO or os.path.exists(cf_ladder.PLACES[0])
    assert cf_ladder.REDRAW_SIGMAS == REPO["redraw"]["sigmas"]
    assert list(cf_ladder.TIERS) == ["draft", "1080", "2k", "4k"]
    # The Film Studio draws with engines that have no proven native 2K: its 2K is the ladder's fallback, the redraw
    assert "pi-h3" in REPO["native"]["engines"] and cf_ladder.TIERS["2k"]["fallback"]["finish"] == "hd-upscale"


def test_sizes_match_create_video():
    # The same numbers test/video-ladder.test.ts expects from src/capabilities/finish-size.ts.
    assert cf_ladder.draft_size(1024, 576) == (832, 480)
    assert cf_ladder.draft_size(576, 1024) == (480, 832)
    assert cf_ladder.draft_size(768, 768) == (640, 640)
    assert cf_ladder.draft_size(1024, 768) == (736, 544)
    assert cf_ladder.redraw_size(832, 480) == (2048, 1184)
    assert cf_ladder.redraw_size(480, 832) == (1184, 2048)
    assert cf_ladder.shape_final("16:9") == (2048, 1184)


def test_adopt_puts_the_ladder_into_the_editor_tables():
    formats = {"16:9": {"draft": (640, 352), "final": (1344, 768), "refine": (1920, 1088)}}
    choices = {"draft": ("standard", "small"), "final": ("full", "sharp")}
    profiles = {"hyperflow": {"refine_from": 3, "steps": {"draft": 4, "final": 6}, "sampler": "euler"},
                "other": {"refine_sigmas": "0.675, 0.0", "steps": {"draft": 10, "final": 20}, "sampler": "res_multistep"}}
    qualities = {"draft": {}, "final": {"refine": True, "lora": 1.2, "lora_start_sigma": 0.93}}
    cf_ladder.adopt(formats, choices, profiles, qualities, "standard")
    assert formats["16:9"]["refine"] == (2048, 1184)
    assert formats["16:9"]["final"] == (1344, 768)          # old takes without a recorded size still measure right
    assert choices == {"draft": ("standard",), "final": ("full",)}
    assert all(p["refine_sigmas"] == cf_ladder.REDRAW_SIGMAS for p in profiles.values())
    assert qualities["final"]["lora_start_sigma"] == cf_ladder.first_sigma()
    #: HyperFlow samples the ladder's draft steps and sampler, as the app's templates do; other models keep theirs
    assert profiles["hyperflow"]["steps"]["final"] == cf_ladder.DRAFT_STEPS == 6 and profiles["hyperflow"]["sampler"] == "euler"
    assert profiles["other"]["steps"] == {"draft": 10, "final": 20} and profiles["other"]["sampler"] == "res_multistep"


def test_clips_draw_with_the_ladders_text_encoder():
    #: the one H3 text model (the 32B the app uses everywhere) goes first; the rest of the order stays behind it
    # as fallback, and the projection order is the editor's own (it only serves a small encoder a project names).
    assert cf_ladder.TEXT_ENCODER["clip_name"] == "qwen3vl_32b_minimax_h3_int4hybrid_convrot.safetensors"
    assert "projection" not in cf_ladder.TEXT_ENCODER
    choices = {"clip": ["qwen3vl_32b_minimax_h3_int8_convrot.safetensors", "qwen3vl_32b_minimax_h3_int4hybrid_convrot.safetensors"],
               "vae": ["v.safetensors"]}
    order = ["mmh3-{size}-ClipProj-v3.1.safetensors", "mmh3-{size}-*"]
    cf_ladder.adopt_encoder(choices, order)
    assert choices["clip"] == ["qwen3vl_32b_minimax_h3_int4hybrid_convrot.safetensors", "qwen3vl_32b_minimax_h3_int8_convrot.safetensors"]
    assert order == ["mmh3-{size}-ClipProj-v3.1.safetensors", "mmh3-{size}-*"]
    assert choices["vae"] == ["v.safetensors"]


def test_no_film_studio_module_keeps_a_ladder_number():
    for name in ("cf_studio.py", "cf_fromdraft.py"):
        code = "\n".join(line.split("#")[0] for line in open(os.path.join(HERE, name), encoding="utf-8"))
        for number in ('"0.42, 0.0"', '"0.6, 0.3, 0.0"', "1472, 832", "(1024, 576)"):
            assert number not in code, (name, number)


def test_4k_is_the_apps_upscale_step():
    # The same pack and settings Create Video's 4K adds (video-tiers.ts tierUpscaleStep): the best ranked "fast" upscale
    # pack, at 2x. Which pack that is follows the manifests' ranks (RelayVSR since 4aab5175), never a name kept here.
    step = cf_ladder.upscale_step()
    fast = [m for m, _ in cf_ladder.upscale_packs() if m["role"].get("option") == "fast"]
    assert step["pack"] == min(fast, key=lambda m: m["role"].get("rank", 99))["id"]
    assert step["controls"]["scale"] == 2.0
    assert cf_ladder.upscale_step(classes=set()) is None                    # nothing runs on a worker without the nodes
    graph = cf_ladder.upscale_graph(step, "h3take_projects/p/clips/c_t1_00001_.mp4", "h3take_projects/p/clips/c_t2", 24)
    assert graph["cf_load"] == {"class_type": "H3LoadClip", "inputs": {"file": "h3take_projects/p/clips/c_t1_00001_.mp4", "first": 0, "last": 0}}
    assert graph["1"] == {"class_type": "CreateVideo", "inputs": {"images": ["cf_load", 0], "audio": ["cf_load", 1], "fps": 24.0}}
    assert any(["1", 0] in node["inputs"].values() for node in graph.values())     # the pack reads the take's video
    for control in step["manifest"]["controls"]:                                   # and runs at the step's settings
        binding = control.get("binding") or {}
        if binding.get("node") in graph and control["id"] in step["controls"]:
            assert graph[binding["node"]]["inputs"][binding["field"]] == step["controls"][control["id"]]
    assert [k for k, n in graph.items() if n["class_type"] == "SaveVideo"] == ["19"]   # the editor reads node 19
    assert graph["19"]["inputs"]["filename_prefix"] == "h3take_projects/p/clips/c_t2"

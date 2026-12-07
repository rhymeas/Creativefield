"""Unit tests for Film Studio Clip-to-SFX graph patching and sound lane placement."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cf_sfx  # noqa: E402


def test_build_graph_patches_shared_template():
    graph = cf_sfx.build_graph("cf-sfx-test.mp4", prompt="footsteps on gravel", steps=20, cfg_scale=5.0, seed=99)
    assert graph["1"]["class_type"] == "LoadVideo"
    assert graph["1"]["inputs"]["file"] == "cf-sfx-test.mp4"
    assert graph["7"]["class_type"] == "HunyuanFoleySampler"
    assert graph["7"]["inputs"]["prompt"] == "footsteps on gravel"
    assert graph["7"]["inputs"]["steps"] == 20
    assert graph["7"]["inputs"]["cfg_scale"] == 5.0
    assert graph["7"]["inputs"]["seed"] == 99
    assert graph["8"]["class_type"] == "SaveAudio"


def test_free_lane_picks_non_overlapping_lane():
    sounds = [
        {"start": 0, "frames": 72, "lane": 0},
        {"start": 48, "frames": 48, "lane": 1},
    ]
    assert cf_sfx.free_lane(sounds, 48, 48) == 2
    assert cf_sfx.free_lane(sounds, 96, 24) == 0


def test_first_audio_output_extracts_save_audio_file():
    entry = {"outputs": {"8": {"audio": [{"filename": "sfx_0001.flac", "subfolder": "audio", "type": "output"}]}}}
    assert cf_sfx.first_audio_output(entry) == {"filename": "sfx_0001.flac", "subfolder": "audio", "type": "output"}

"""Property-based tests for remaining Python modules (BUG-7.6, 8.4-8.5, 8.8, 8.12-8.13, 9.1-9.2, 9.6, 11.3-11.4, 13.1)."""
import json
import os
import struct
import tempfile
import types
import apply as cf_apply
import cf_craft
import cf_detail
import cf_gpu
import cf_interpret
import cf_ladder
import cf_loras
import cf_refpacks
import cf_scorecache
import cf_thumb
from _prop import bools, given, ints, sampled_from, text


@given(text(min_len=0, max_len=24), bools())
def test_prop_interpret_handheld_bug_9_1(body, is_handheld):
    """BUG-9.1: handheld camera descriptions NEVER retain 'must not'; non-empty output names camera & ends with punctuation."""
    raw = ("handheld " if is_handheld else "") + body + (", and must not shake" if is_handheld else "")
    out = cf_interpret.camera_line(raw)
    if is_handheld:
        assert "must not" not in out.lower()
    if out:
        assert "camera" in out.lower()
        assert out[0].isupper()
        assert out[-1] in ".!?"


@given(sampled_from(["", "slow dolly in", "locked off"]), sampled_from([
    "The camera stays in place and is static.",
    "The door is locked shut while she runs.",
    "Hero walks across the alley.",
]))
def test_prop_craft_static_in_text_bug_9_2(cam, action):
    """BUG-9.2: static camera phrasing in text appends STILL_LINE; 'door is locked' does not falsely trigger."""
    clip = {"action": action, "camera": cam, "cast": []}
    project = {"cast": [], "loras": []}
    out = cf_craft.render_words(project, clip, action)
    if cam == "" and "static" in action:
        assert cf_craft.STILL_LINE in out
    if cam == "" and "door is locked" in action:
        assert cf_craft.STILL_LINE not in out


@given(sampled_from(["natural", "high", "low", "landscape", "16:9", "9:16", "1:1"]), ints(256, 2048), ints(256, 2048))
def test_prop_ladder_grid_bug_8_13(_shape_unused, w, h):
    """BUG-8.13: draft_size and redraw_size always align strictly to GRID (32px)."""
    dw, dh = cf_ladder.draft_size(w, h)
    rw, rh = cf_ladder.redraw_size(dw, dh)
    assert dw % cf_ladder.GRID == 0 and dh % cf_ladder.GRID == 0
    assert rw % cf_ladder.GRID == 0 and rh % cf_ladder.GRID == 0
    assert rw >= dw or rh >= dh


def test_prop_detail_and_scorecache_and_thumb_bug_8_12_11_3_11_4():
    """BUG-8.12: detail skips non-final; BUG-11.4: Store survives restart & corrupt lines; BUG-11.3: width_for monotonic."""
    # Detail apply leaves drafts unchanged
    g = {"18": {"inputs": {"images": ["10", 0]}}}
    assert cf_detail.apply(g, "draft") == g
    # Scorecache persistence + corrupt line tolerance
    with tempfile.TemporaryDirectory() as tmp:
        s = cf_scorecache.Store("test", folder=tmp)
        s[("clipA", 123, (0, 24))] = [0.5, 0.9]
        with open(s.path, "a", encoding="utf-8") as f:
            f.write("{truncated_json\n")
        s2 = cf_scorecache.Store("test", folder=tmp)
        assert s2[("clipA", 123, (0, 24))] == [0.5, 0.9]
    # Thumb widths
    for ask in (10, 256, 300, 512, 700, 1024, 4096):
        w = cf_thumb.width_for(ask)
        assert w in cf_thumb.WIDTHS
        assert w >= min(ask, cf_thumb.WIDTHS[-1])


def test_prop_gpu_status_and_apply_idempotency_bug_13_1():
    """BUG-13.1: apply.stamp_modules hashes ./cf-*.js idempotently across multiple passes; gpu _windows_processes safe."""
    procs = cf_gpu._windows_processes()
    assert isinstance(procs, list)
    with tempfile.TemporaryDirectory() as tmp:
        ed_sub = os.path.join(tmp, "editor")
        os.makedirs(ed_sub, exist_ok=True)
        mod = os.path.join(ed_sub, "cf-foo.js")
        caller = os.path.join(ed_sub, "cf-bar.js")
        with open(os.path.join(ed_sub, "editor.js"), "w", encoding="utf-8") as f:
            f.write('import "./cf-foo.js?v=deadbeef";\n')
        with open(os.path.join(ed_sub, "editor.css"), "w", encoding="utf-8") as f:
            f.write("body{}\n")
        with open(os.path.join(ed_sub, "index.html"), "w", encoding="utf-8") as f:
            f.write('<script src="editor.js"></script><link href="editor.css">')
        with open(mod, "w", encoding="utf-8") as f:
            f.write("export const x = 1;\n")
        with open(caller, "w", encoding="utf-8") as f:
            f.write('import "./cf-foo.js?v=deadbeef";\n')
        cf_apply.stamp_modules(tmp)
        once = open(caller, encoding="utf-8").read()
        cf_apply.stamp_modules(tmp)
        twice = open(caller, encoding="utf-8").read()
        assert "?v=" in once and "deadbeef" not in once
        assert once == twice


def test_prop_loras_and_refpacks_bug_8_4_8_5_8_8_9_6():
    """BUG-8.5: filters Wan/Qwen LoRAs out of H3 list; BUG-8.8/9.6: RefPacks longest-@name wins and excludes descriptions."""
    with tempfile.TemporaryDirectory() as tmp:
        h3_p = os.path.join(tmp, "h3.safetensors")
        wan_p = os.path.join(tmp, "wan.safetensors")
        for p, hdr in (
            (h3_p, {"blocks.0.attn.qkv_proj.weight": {"dtype": "BF16"}}),
            (wan_p, {"diffusion_model.blocks.0.self_attn.q.weight": {"dtype": "BF16"}}),
        ):
            hb = json.dumps(hdr).encode("utf-8")
            with open(p, "wb") as f:
                f.write(struct.pack("<Q", len(hb)) + hb)
        kept = cf_loras.h3_only(["h3.safetensors", "wan.safetensors"], lambda n: os.path.join(tmp, n))
        assert kept == ["h3.safetensors"]
    rows = cf_refpacks.roles([
        ({"id": "c1", "name": "Old", "kind": "person", "description": "long beard"}, ["p1"]),
        ({"id": "c2", "name": "Old Tom", "kind": "person", "description": "secret scarf"}, ["p2"]),
    ])
    tag_out = cf_refpacks.tagged("@Old Tom talks to @Old", rows)
    assert tag_out == "<Character 2> talks to <Character 1>"
    assert "secret scarf" not in cf_refpacks.shot_text(
        {"cast": [r["member"] for r in rows]},
        {"action": "@Old Tom waves", "cast": ["c1", "c2"]},
        rows,
        types.SimpleNamespace(name_unpictured=lambda t, u: t, clip_voice=lambda p, c: None),
    )

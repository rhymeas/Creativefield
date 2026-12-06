"""Property-based tests for cf_studio, cf_tone, and cf_colour (BUG-1.3, 1.6, 5.1, 7.3, 7.4, 7.5, 8.6)."""
import re
import cf_colour
import cf_studio
import cf_tone
from _prop import bools, floats, given, ints, lists, sampled_from, text


@given(ints(0, 500), ints(-300, 300), lists(ints(0, 500), min_len=0, max_len=10), lists(ints(0, 500), min_len=0, max_len=10))
def test_prop_sync_lock_bug_1_3_1_6(cut_frame, delta, sound_starts, fx_starts):
    """BUG-1.3 & BUG-1.6: sync_lock shifts rows >= cut_frame clamped >= 0 and leaves earlier rows fixed."""
    orig_sounds = [{"start": s} for s in sound_starts]
    orig_fx = [{"start": s} for s in fx_starts]
    project = {"sounds": [dict(r) for r in orig_sounds], "effects": [dict(r) for r in orig_fx]}
    cf_studio.sync_lock(project, cut_frame, delta)
    for before, after in zip(orig_sounds + orig_fx, project["sounds"] + project["effects"]):
        if before["start"] >= cut_frame:
            assert after["start"] == max(0, before["start"] + delta)
        else:
            assert after["start"] == before["start"]
        assert after["start"] >= 0


@given(ints(0, 400), ints(1, 200), ints(-150, 150), ints(0, 600), bools())
def test_prop_follow_pushes_bug_1_3(orig_start, clip_len, delta, row_start, on_moved):
    """BUG-1.3: follow_pushes moves sounds/VFX starting in [a, b) of pushed clips, never moved item."""
    moved = {"id": "m", "start": 0, "in": 0, "out": 20}
    new_start = max(0, orig_start + delta)
    actual_delta = new_start - orig_start
    other = {"id": "p", "start": new_start, "in": 0, "out": clip_len, "speed": 1}
    row = {"start": row_start}
    project = {"timeline": [moved, other], "sounds": [row], "effects": []}
    before = {"m": 0 if not on_moved else row_start, "p": orig_start}
    if actual_delta == 0:
        expected = row_start
    elif orig_start <= row_start < orig_start + clip_len:
        expected = max(0, row_start + actual_delta)
    else:
        expected = row_start
    cf_studio.follow_pushes(project, moved, before)
    assert row["start"] == expected


@given(ints(0, 300), ints(-200, 200), text(min_len=1, max_len=8))
def test_prop_same_stamp_shift_invariant_bug_1_3(base_start, shift, clip_id):
    """BUG-1.3: same_stamp is shift-invariant when rev & relative offsets match, rejects mutations."""
    stamp = {"rev": 2, "start": base_start, "below": [[clip_id, "t1", base_start + 5, 1.0]]}
    shifted = {"rev": 2, "start": base_start + shift, "below": [[clip_id, "t1", base_start + shift + 5, 1.0]]}
    changed = {"rev": 2, "start": base_start, "below": [[clip_id, "t1", base_start + 6, 1.0]]}
    assert cf_studio.same_stamp(stamp, shifted) is True
    assert cf_studio.same_stamp(stamp, changed) is False


@given(floats(0.0, 25.0), floats(0.0, 25.0), floats(0.1, 10.0), ints(60, 2000), floats(0.0, 60.0))
def test_prop_fade_chain_and_echo_graph(fade_in, fade_out, echo_out, delay_ms, duration_s):
    """Fade lengths stay <= playing duration; echo_graph never produces colliding labels or empty aecho."""
    fps = 24
    frames = max(0, int(round(duration_s * fps)))
    row = {"id": "s!@#", "frames": frames, "fade_in": fade_in, "fade_out": fade_out, "echo_out": echo_out, "echo_delay": delay_ms}
    out = cf_studio.fade_chain(row, fps)
    playing = frames / float(fps)
    durs = [float(x) for x in re.findall(r":d=([0-9.]+)", out)]
    if "asplit=2" not in out:
        assert sum(durs) <= playing + 0.01
    else:
        assert "aecho=0:1:" in out
        assert "amix=inputs=2" in out
    # Alnum backward-compat preserved
    assert "[es1a]" in cf_studio.echo_graph({"id": "s1", "echo_delay": 100}, 2.0, 0.0, 1.0, "")
    # Empty taps skips aecho
    assert cf_studio.echo_graph({"id": "s1", "echo_delay": 2000}, 0.2, 0.0, 0.2, "anull") == "anull"
    # No collision between different punctuation IDs
    g1 = cf_studio.echo_graph({"id": "s!", "echo_delay": 100}, 2.0, 0.0, 1.0, "")
    g2 = cf_studio.echo_graph({"id": "s?", "echo_delay": 100}, 2.0, 0.0, 1.0, "")
    assert g1 != g2


@given(floats(0.5, 6.0), floats(-2.0, 2.0), floats(-2.0, 2.0), sampled_from([None, "portrait", "square", "landscape"]))
def test_prop_item_crop_even_bounds_bug_5_1(zoom, x, y, shape):
    """BUG-5.1: item_crop clamps zoom in [1, 4], x/y in [-1, 1], escapes min() commas and produces /2*2."""
    item = {"cf_frame": {"zoom": zoom, "x": x, "y": y}, "cf_frames": {"portrait": {"zoom": zoom, "x": x, "y": y}, "square": {"zoom": zoom, "x": x, "y": y}}}
    proj = {"cf_shape": shape} if shape else {}
    finish = "crop=1080:1920" if shape == "portrait" else ""
    res = cf_studio.item_crop(item, finish=finish, project=proj)
    if zoom <= 1.001 and abs(x) == 0.0 and abs(y) == 0.0 and shape != "portrait":
        assert res == ""
    elif res:
        assert "/2)*2" in res
        if "min(" in res:
            assert "\\," in res


@given(sampled_from(["draft", "final", "upscale"]), bools(), bools())
def test_prop_tone_wanted_bug_7_3_7_4(quality, has_upscaled, has_held):
    """BUG-7.3 & BUG-7.4: cf_tone.wanted refuses upscales and already-opened holds."""
    job = {"quality": quality}
    if has_upscaled:
        job["upscaled"] = "t1"
    if has_held:
        job["cf_hold_toned"] = True
    expected = (quality != "upscale") and (not has_upscaled) and (not has_held)
    assert cf_tone.wanted(job) is expected


@given(
    sampled_from(list(cf_colour.APPROACHES) + ["invalid"]),
    sampled_from(["low", "medium", "high", "bad"]),
    sampled_from(["deep", "clean", "lifted", "faded", "bad"]),
    bools(),
    bools(),
)
def test_prop_colour_card_bug_7_5(approach, sat, black, has_first, off):
    """BUG-7.5: clean normalizes invalid dials; from_frame drops location words; finish never boosts sat/contrast."""
    card = cf_colour.clean({"approach": approach, "saturation": sat, "black": black, "light": "neon", "main": "cobalt blue", "accent": "amber"})
    assert card["approach"] in cf_colour.APPROACHES
    assert card["saturation"] in cf_colour.DIALS["saturation"]
    assert card["black"] in cf_colour.DIALS["black"]
    proj = {"cf_colour": card, "cf_colour_off": off}
    clip = {"first": {"file": "f.png"}} if has_first else {}
    got = cf_colour.card_of(proj, clip)
    if off:
        assert got is None
    else:
        assert bool(got.get("frame")) is has_first
        fields = cf_colour.finish_fields(got)
        assert fields["saturation"] <= 1.0
        assert fields["contrast"] <= 1.0
        assert -0.1 <= fields["warmth"] <= 0.1


def test_prop_latent_upscaler_bug_8_6():
    """BUG-8.6: resolves bf16 <-> fp16 installed upscaler variants."""
    assert cf_studio.latent_upscaler("u_bf16.safetensors", {"u_fp16.safetensors"}) == "u_fp16.safetensors"
    assert cf_studio.latent_upscaler("u_fp16.safetensors", {"u_bf16.safetensors"}) == "u_bf16.safetensors"
    assert cf_studio.latent_upscaler("u_bf16.safetensors", set()) is None

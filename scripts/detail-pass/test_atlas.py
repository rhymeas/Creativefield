"""Detail Atlas: only small areas are redrawn. Run with the worker's Python (torch): python scripts/detail-pass/test_atlas.py"""
import json
import os
import sys

import torch

HERE = os.path.dirname(os.path.abspath(__file__))
import importlib.util  # noqa: E402
spec = importlib.util.spec_from_file_location("detail_pass", os.path.join(HERE, "__init__.py"), submodule_search_locations=[HERE])
detail = importlib.util.module_from_spec(spec)
sys.modules["detail_pass"] = detail
spec.loader.exec_module(detail)


def clip_with(boxes, n=8, h=272, w=480):
    """Frames and a 3-frame mask with the given (x, y, bw, bh) areas, in full-size pixels (mask at half size)."""
    images = torch.rand((n, h, w, 3))
    mask = torch.zeros((3, h // 2, w // 2))
    for x, y, bw, bh in boxes:
        mask[:, y // 2:(y + bh) // 2, x // 2:(x + bw) // 2] = 1
    return images, mask


def test_a_big_area_is_left_alone_and_a_small_face_is_kept():
    # a "face" of 24x24 px and a "ship" of 300x170 px (39 % of the frame), like SH090's ferry
    images, mask = clip_with([(40, 40, 24, 24), (150, 80, 300, 170)])
    atlas = detail.CreativeFieldDetailAtlas()
    _, _, plan = atlas.cut(images, mask, images[:1], megapixels=0.5, max_area=0.04)
    pieces = json.loads(plan)["pieces"]
    assert len(pieces) == 1 and pieces[0]["w"] < 100, pieces
    # Without the cap the small face still comes first (smallest first since 2026-11-28; before, the big area won the
    # canvas and the face was dropped, as SH090's ferry did).
    _, _, everything = atlas.cut(images, mask, images[:1], megapixels=0.5)
    assert any(p["w"] < 100 for p in json.loads(everything)["pieces"])


def test_only_big_areas_means_nothing_is_redrawn():
    images, mask = clip_with([(100, 60, 300, 170)])
    _, _, plan = detail.CreativeFieldDetailAtlas().cut(images, mask, images[:1], megapixels=0.5, max_area=0.04)
    assert json.loads(plan).get("skip") is True


def test_a_logo_next_to_a_big_head_stays_its_own_piece():
    # a big "head" (110x110, ~9 % of 480x272) right above a small "chest logo" (40x16): merged they pass the cap;
    # the logo must still be redrawn on its own (Squarehead's shirt, 2026-11-28).
    images, mask = clip_with([(180, 20, 110, 110), (215, 134, 40, 16)])
    _, _, plan = detail.CreativeFieldDetailAtlas().cut(images, mask, images[:1], megapixels=0.5, max_area=0.04)
    pieces = json.loads(plan)["pieces"]
    assert len(pieces) == 1 and pieces[0]["w"] < 100 and pieces[0]["h"] < 60, pieces


def test_detail_only_paste_keeps_colour_and_takes_fine_detail():
    # a flat grey picture with one small face; the redraw is bluer and brighter but carries a fine checker pattern
    images = torch.full((1, 272, 480, 3), 0.4)
    mask = torch.zeros((1, 136, 240))
    mask[:, 50:70, 100:120] = 1
    atlas, _, plan = detail.CreativeFieldDetailAtlas().cut(images, mask, images[:1], megapixels=0.25, max_area=0.04)
    yy, xx = torch.meshgrid(torch.arange(atlas.shape[1]), torch.arange(atlas.shape[2]), indexing="ij")
    checker = ((yy // 8 + xx // 8) % 2).float()[None, :, :, None] * 0.2 - 0.1
    redraw = (atlas + torch.tensor([0.0, 0.0, 0.3]) + 0.1 + checker).clamp(0, 1)
    paste = detail.CreativeFieldDetailAtlasPaste()
    full, = paste.paste(images, redraw, plan, feather=4)
    kept, = paste.paste(images, redraw, plan, feather=4, detail_sigma=3.0)
    p = json.loads(plan)["pieces"][0]
    x, y = p["path"][0]
    core = lambda im: im[0, y + p["h"] // 4:y + 3 * p["h"] // 4, x + p["w"] // 4:x + 3 * p["w"] // 4]
    assert core(full)[..., 2].mean() > 0.65  # the plain paste carries the blue shift in
    assert abs(core(kept).mean(dim=(0, 1)) - 0.4).max() < 0.03, core(kept).mean(dim=(0, 1))  # colour stays the frame's
    assert core(kept).std() > 0.02  # ...but the fine pattern arrived
    untouched = images.clone()
    untouched[0, y:y + p["h"], x:x + p["w"]] = 0
    assert torch.equal(kept * (untouched > 0), images * (untouched > 0))  # nothing outside the piece moved


def test_max_side_leaves_larger_faces_alone():
    images, mask = clip_with([(40, 40, 24, 24), (200, 60, 80, 80)])
    _, _, plan = detail.CreativeFieldDetailAtlas().cut(images, mask, images[:1], megapixels=0.5, max_side=48)
    pieces = json.loads(plan)["pieces"]
    assert len(pieces) == 1 and pieces[0]["w"] < 60, pieces
    _, _, plan = detail.CreativeFieldDetailAtlas().cut(images, mask, images[:1], megapixels=0.5, max_side=48, min_side=30)
    assert json.loads(plan).get("skip") is True  # the 24 px face is below min_side, the 80 px one above max_side


def test_a_redraw_of_a_different_face_is_not_pasted():
    torch.manual_seed(0)
    images = torch.rand((1, 272, 480, 3)) * 0.5 + 0.25
    mask = torch.zeros((1, 136, 240))
    mask[:, 50:70, 100:120] = 1
    atlas, _, plan = detail.CreativeFieldDetailAtlas().cut(images, mask, images[:1], megapixels=0.25, max_area=0.04)
    paste = detail.CreativeFieldDetailAtlasPaste()
    same, = paste.paste(images, atlas, plan, feather=4, detail_sigma=3.0, min_aligned=0.5)
    assert not torch.equal(same, images)  # the redraw on the same features is taken
    other, = paste.paste(images, torch.rand_like(atlas), plan, feather=4, detail_sigma=3.0, min_aligned=0.5)
    assert torch.equal(other, images)  # an unrelated redraw keeps the frame's pixels


def test_a_push_in_is_redrawn_only_while_the_face_is_small():
    # 48 frames: a face that grows from 24 px to 120 px (the camera moves in), mask on 7 frames
    images = torch.full((48, 272, 480, 3), 0.4)
    mask = torch.zeros((7, 136, 240))
    for k, side in enumerate([24, 26, 30, 34, 80, 100, 120]):
        mask[k, 40:40 + side // 2, 90:90 + side // 2] = 1
    atlas, _, plan = detail.CreativeFieldDetailAtlas().cut(images, mask, images[:1], megapixels=0.5, max_area=0.04)
    pieces = json.loads(plan)["pieces"]
    assert len(pieces) == 1 and pieces[0]["w"] < 80, pieces  # sized for the small face, not the close-up
    weight = pieces[0]["weight"]
    assert weight[0] == 1 and weight[-1] == 0 and 0 < weight[21] < 1, weight
    out, = detail.CreativeFieldDetailAtlasPaste().paste(images, torch.ones_like(atlas), plan, feather=4)
    assert out[0].max() > 0.9 and torch.equal(out[-1], images[-1])  # redrawn at the start, untouched in the close-up


def test_a_pull_out_takes_its_reference_from_the_big_face():
    images = torch.zeros((48, 272, 480, 3))
    reference = torch.zeros((1, 272, 480, 3))
    reference[:, 80:200, 180:300] = 1  # the close-up face of the start picture
    mask = torch.zeros((6, 136, 240))
    for k, side in enumerate([110, 76, 52, 36, 30, 26]):
        mask[k, 40:40 + side // 2, 90:90 + side // 2] = 1
    _, ref_canvas, plan = detail.CreativeFieldDetailAtlas().cut(images, mask, reference, megapixels=0.5, max_area=0.04)
    p = json.loads(plan)["pieces"][0]
    assert p["weight"][0] == 0 and p["weight"][-1] == 1
    assert ref_canvas[0, p["ay"]:p["ay"] + p["ah"], p["ax"]:p["ax"] + p["aw"]].mean() > 0.5


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)

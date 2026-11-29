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


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)

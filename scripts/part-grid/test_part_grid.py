"""python -I scripts/part-grid/test_part_grid.py  (ComfyUI's python; comfy is stubbed, only torch is needed)."""
import importlib.util, pathlib, sys, types
for name in ("comfy", "comfy.model_management", "comfy.utils"):
    sys.modules[name] = types.ModuleType(name)
sys.modules["comfy"].model_management = sys.modules["comfy.model_management"]
sys.modules["comfy"].utils = sys.modules["comfy.utils"]
spec = importlib.util.spec_from_file_location("part_grid", pathlib.Path(__file__).with_name("__init__.py"))
grid = importlib.util.module_from_spec(spec); spec.loader.exec_module(grid)
import torch

def box(x0, y0, x1, y1, n=64):
    m = torch.zeros(n, n, dtype=torch.bool); m[y0:y1, x0:x1] = True; return m

# Near duplicates merge (best score wins), too-small and too-large masks drop, the rest come smallest first.
cushion, cushion2, chair, speck, everything = box(20, 30, 40, 40), box(20, 30, 41, 40), box(10, 10, 54, 60), box(1, 1, 2, 2), box(0, 0, 64, 64)
picked = grid.select_masks(torch.stack([chair, cushion2, cushion, speck, everything]), torch.tensor([0.9, 0.85, 0.95, 0.99, 0.99]))
assert picked.shape[0] == 2, picked.shape
assert torch.equal(picked[0], cushion) and torch.equal(picked[1], chair)

# Bits survive ComfyUI's float -> uint8 save exactly.
masks = torch.stack([box(i, 0, i + 2, 4, 32) for i in range(0, 30, 3)] + [box(0, 10, 32, 12, 32)] * 14)
packed = grid.pack_bits(masks)
saved = (255.0 * packed[0]).numpy().astype("uint8")       # what SaveImage does
for k in range(masks.shape[0]):
    bit = (torch.from_numpy(saved[..., k // 8].astype("int64")) >> (k % 8)) & 1
    assert torch.equal(bit.bool(), masks[k]), k
print("part grid ok")

# The second pass samples only uncovered pixels, spread over them.
covered = torch.ones(16, 16, dtype=torch.bool); covered[4:12, 7] = False
points = grid.uncovered_points(covered, 4, size=1008)
assert points.shape == (4, 2), points.shape
assert torch.all((points[:, 0] / 63).floor() == 7), points
assert grid.uncovered_points(torch.ones(4, 4, dtype=torch.bool), 8).shape[0] == 0
print("uncovered points ok")

# Clean-up: a speck far from the part goes, a pinhole inside it is filled, a one-pixel spur is shaved, empty parts drop.
part = box(10, 10, 40, 40, 64)
part[20, 20] = False                      # pinhole from a highlight
part[50:52, 55:57] = True                 # speck in the backdrop
part[25, 40:44] = True                    # one-pixel spur
cleaned = grid.clean(torch.stack([part, torch.zeros(64, 64, dtype=torch.bool)]))
assert cleaned.shape[0] == 1, cleaned.shape
assert cleaned[0, 20, 20] and not cleaned[0, 50, 55] and not cleaned[0, 25, 42], "speck, pinhole or spur left"
assert cleaned[0, 10:40, 10:40].all()
# A large opening that touches the edge (the space between legs) stays open; a small fleck at the edge is filled.
legs = box(0, 0, 64, 64, 64); legs[40:64, 20:44] = False
assert not grid.tidy(legs[None])[0, 60, 30]
edge = box(0, 0, 64, 64, 64); edge[0:2, 30:32] = False
assert grid.tidy(edge[None])[0, 0, 30]
# A big part's ragged edge (a hole of 1 % of it) closes too.
big = box(0, 0, 64, 64, 64); big[30:36, 60:64] = False
assert grid.tidy(big[None])[0, 32, 62]

# The second pass only prompts where the picture has detail: never on a flat backdrop.
flat = torch.ones(1, 3, 256, 256) * 0.9
flat[:, :, 100:160, 100:160] = 0.2       # an object
detail = grid.detail_map(flat, size=128)
assert detail[64, 50] and not detail[5, 5], "detail map"
print("clean-up ok")

# A kept encoding survives SAM leaving the GPU: its own small prompt encoder and mask decoder, shared by every
# kept picture, and its tensors moved where the point is answered.
light = {}
first = {"encoder": torch.nn.Linear(2, 2), "decoder": torch.nn.Linear(2, 2), "feat": torch.ones(1, 4, 8, 8), "image_pe": torch.ones(1, 4, 8, 8), "high_res": [torch.ones(1, 2, 16, 16)]}
second = dict(first)
sam_decoder = first["decoder"]
grid.keep_light(first, light); grid.keep_light(second, light)
assert first["decoder"] is light["decoder"] and second["decoder"] is light["decoder"], "one shared copy"
assert light["decoder"] is not sam_decoder, "a copy, not SAM 3.1's own module"
grid.place_encoding(first, "meta"); grid.place_light(light, "meta")
assert first["feat"].device.type == "meta" and first["high_res"][0].device.type == "meta" and light["decoder"].weight.device.type == "meta"
assert abs(grid.encoding_mb(second) - (256 + 256 + 512) * 4 / 2**20) < 1e-9
# A new picture read after SAM came back is on the GPU while the shared decoder is still in RAM: both end up together.
kept = {}
fresh = grid.keep_light({"encoder": torch.nn.Linear(2, 2), "decoder": torch.nn.Linear(2, 2), "device": "meta", "feat": torch.ones(1, 4, 8, 8, device="meta"), "image_pe": torch.ones(1, 4, 8, 8, device="meta"), "high_res": [torch.ones(1, 2, 16, 16, device="meta")]}, kept)
assert kept["decoder"].weight.device.type == "cpu"
grid.ready_for_point(fresh, kept)
assert fresh["feat"].device.type == "meta" and kept["decoder"].weight.device.type == "meta", "decoder follows the picture"
print("light points ok")

# Resting: GPU first, then RAM; Windows commit running out releases at once, a busy or unloaded model stays.
step = lambda unused, commit=0.5, on_gpu=True, gpu=20.0, loaded=True: grid.rest_step(unused, loaded, on_gpu, gpu, commit, 180, 600)
assert step(10) == "keep" and step(100) == "keep"
assert step(25, gpu=2.0) == "off_gpu" and step(200) == "off_gpu"
assert step(200, on_gpu=False) == "keep"
assert step(600, on_gpu=False) == "release" and step(600) == "release"
assert step(25, commit=0.05, on_gpu=False) == "release" and step(10, commit=0.05) == "keep"
assert step(25, commit=None) == "keep" and step(10_000, loaded=False) == "keep"
share = grid.commit_free_share()
assert share is None or 0 < share < 1, share
print("rest ok, commit free share", None if share is None else round(share, 3))

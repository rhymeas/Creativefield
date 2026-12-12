"""Check of CreativeField Remove's hole and tone steps (no model weights needed: a stand-in replaces LaMa).

  <ComfyUI python> scripts/lama-remove/test_lama_remove.py <ComfyUI folder>

1. the smooth fill reproduces a plain background's gradient behind a removed object (within 1 level of 255);
2. the hole grows into the object's own soft shadow on the background, and not into a dark thing further away;
3. a plain background counts as plain, a busy one as busy;
4. on a plain studio sweep the plate keeps no outline of a removed object even when the filler leaves a pale core
   and a dark rim (the ghost seen 2026-12-11), and its own shadow goes with it;
5. around a busy background the hole and the filler's own pixels stay exactly as before.
"""
import importlib.util
import os
import sys

src = os.path.abspath(sys.argv[1])
sys.path.insert(0, src)
sys.argv = [sys.argv[0]]
os.chdir(src)

import torch  # noqa: E402

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("lama_remove", os.path.join(here, "__init__.py"))
lr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lr)
torch.manual_seed(0)

H, W = 384, 288
yy, xx = torch.meshgrid(torch.linspace(0, 1, H), torch.linspace(0, 1, W), indexing="ij")
sweep = (0.80 + 0.12 * yy - 0.05 * xx).expand(1, 3, H, W).clone()  # a lit studio sweep, brighter towards the floor
obj = ((yy - 0.5).abs() < 0.22) & ((xx - 0.5).abs() < 0.16)
m = obj.float()[None, None]

# 1
filled = lr._membrane(sweep, m)
assert float((filled - sweep).abs().max()) < 1 / 255, "the smooth fill misses the gradient"

# 2: the object's soft shadow around it, and a dark stripe far from it
soft = lr._blur(lr._blur(m, 8), 8)  # a soft darkening that fades out about 16 px from the object
shadowed = sweep - 0.12 * soft * (1 - m)
shadowed[..., :, :12] -= 0.2  # a dark wall edge, not the object's shadow
grown = lr.with_shadow(shadowed, m)
ring = (lr._grow(m, 6) - m).clamp(0, 1)
assert float((grown * ring).sum() / ring.sum()) > 0.95, "the soft shadow stayed outside the hole"
assert float(grown[..., :, :12].max()) == 0, "the hole reached a dark thing that is not the object's shadow"

# 3
busy = sweep + 0.15 * torch.rand(1, 3, H, W)
assert lr.plainness(sweep, m) == 1.0 and lr.plainness(busy, m) == 0.0, "plain/busy misread"


# 4: a filler that leaves the ghost: a pale core and a dark rim along the old outline
class Ghosting:
    def __call__(self, x, hole):
        core = (1 - lr._grow(1 - hole, 24)) * hole
        return x * (1 - hole) + hole * (x.mean() + 0.06 * core - 0.05 * (hole - core))


picture = shadowed.clone()
picture[..., :, :12] += 0.2
picture[obj.expand(1, 3, H, W)] = 0.97  # a white product
plate = lr.remove(Ghosting(), picture[0], m[0, 0], "cpu")[None]
inside = lr._grow(m, 14)
error = float(((plate - sweep).abs() * inside).sum() / inside.sum() / 3)
assert error < 2 / 255, f"the plate keeps an outline or the shadow (mean {error * 255:.1f} levels off)"

# 5
picture = busy.clone()
picture[obj.expand(1, 3, H, W)] = 0.97
plate = lr.remove(lambda x, hole: x * (1 - hole) + 0.3 * hole, picture[0], m[0, 0], "cpu")[None]
assert float((plate - 0.3).abs()[m.expand(1, 3, H, W) > 0].mean()) < 1 / 255, "busy background got smoothed"

print("lama remove: 5 checks passed")

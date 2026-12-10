"""CreativeField H3 engine switch (2026-12-08,; research: theta-h3-lab E8/E10/E11).

One loaded MiniMax-H3 FL2VA model serves both engines: Ref2VA is stored as an exact delta on FL2VA's int8 codes
(`*.h3delta`, made by pack.py: 6.58 GB with the v2 trunk codec, 7.11 GB with v1, instead of a second 21 GB file) and applied on the GPU as weights are loaded.
Outputs are bit-identical to loading the stock Ref2VA file; asking for the engine that is already active costs
nothing; the base file is never modified. How it works and why: runtime.py.

Use: UNETLoader (minimax_h3_fl2va_pruned_int8_convrot) -> CreativeField H3 Engine (engine, package) -> LoRAs ->
sampler. LoRAs go after this node: they are made for one engine and ComfyUI applies them on top of the switched
weights. Requires ComfyUI's dynamic VRAM (the default on this worker); otherwise the node refuses with a reason.
"""
import os

import folder_paths

from . import runtime

EXT = ".h3delta"


def packages():
    found = []
    for base in folder_paths.get_folder_paths("diffusion_models"):
        if os.path.isdir(base):
            for root, _, files in os.walk(base, followlinks=True):
                for f in files:
                    if f.endswith(EXT):
                        found.append(os.path.relpath(os.path.join(root, f), base).replace("\\", "/"))
    return sorted(set(found))


def package_path(name: str) -> str:
    for base in folder_paths.get_folder_paths("diffusion_models"):
        p = os.path.join(base, name)
        if os.path.isfile(p):
            return p
    raise FileNotFoundError(f"{runtime.LOG} package {name!r} not found in diffusion_models")


class CreativeFieldH3Engine:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "model": ("MODEL", {"tooltip": "The H3 base model (FL2VA pruned int8 ConvRot from UNETLoader)."}),
            "engine": (["ref2va", "fl2va"], {"tooltip": "Engine for this branch; the package's base engine means "
                                                        "the model as loaded."}),
            "package": (packages(), {"tooltip": "Exact delta of the other engine on the base (*.h3delta)."}),
        }}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "apply"
    CATEGORY = "CreativeField/H3"
    DESCRIPTION = "Run MiniMax-H3 Ref2VA (or FL2VA) from one loaded model, bit-identical to the stock file."

    @classmethod
    def IS_CHANGED(cls, engine, package, **kwargs):
        try:
            mtime = os.path.getmtime(package_path(package))
        except OSError:
            mtime = None
        return f"{engine}|{package}|{mtime}"

    def apply(self, model, engine, package):
        st = runtime.attach(model, package_path(package))
        if engine not in (st.home, st.other):
            raise ValueError(f"{runtime.LOG} {package} holds {st.home} and {st.other}, not {engine}")
        m = model.clone()
        m.set_attachments(runtime.ATTACH, {"engine": engine, "home": st.home, "package": package})
        return (m,)


NODE_CLASS_MAPPINGS = {"CreativeFieldH3Engine": CreativeFieldH3Engine}
NODE_DISPLAY_NAME_MAPPINGS = {"CreativeFieldH3Engine": "CreativeField H3 Engine (exact delta)"}

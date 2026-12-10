"""Test-only node (loaded only through acceptance/extra_model_paths.yaml, never installed in the worker): saves an AV latent's tensors exactly + memory probes."""
import json, os, tempfile, time
import psutil, torch
import comfy.model_management as mm
from safetensors.torch import save_file

OUT = os.environ.get("CF_H3_ACCEPT_OUT") or os.path.join(tempfile.gettempdir(), "cf-h3-accept", "latents")
os.makedirs(OUT, exist_ok=True)


class CFH3TestSaveAV:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"samples": ("LATENT",), "name": ("STRING", {"default": "x"})}}

    RETURN_TYPES = ()
    OUTPUT_NODE = True
    FUNCTION = "save"
    CATEGORY = "test"

    def save(self, samples, name):
        s = samples["samples"]
        ts = s.tensors if getattr(s, "is_nested", False) else [s]
        save_file({f"t{i}": t.detach().cpu().contiguous() for i, t in enumerate(ts)}, os.path.join(OUT, name + ".safetensors"))
        p = psutil.Process()
        mi = p.memory_info()
        probe = {"name": name, "time": time.time(), "rss_gb": round(mi.rss / 1e9, 2),
                 "private_gb": round(getattr(mi, "private", 0) / 1e9, 2), "peak_ws_gb": round(getattr(mi, "peak_wset", 0) / 1e9, 2),
                 "comfy_pinned_gb": round(mm.TOTAL_PINNED_MEMORY / 1e9, 3),
                 "max_pinned_gb": round(mm.MAX_PINNED_MEMORY / 1e9, 1),
                 "vram_alloc_gb": round(torch.cuda.memory_allocated() / 1e9, 2),
                 "vram_reserved_gb": round(torch.cuda.memory_reserved() / 1e9, 2)}
        try:
            import sys
            rt = next(m for k, m in sys.modules.items() if k.endswith("creativefield_h3_engine.runtime"))
            states = [getattr(lm.model.model, rt.STATE, None) for lm in mm.current_loaded_models if hasattr(lm, "model") and lm.model is not None]
            states = [s for s in states if s is not None]
            if states:
                st = states[0]
                probe["h3_active"] = st.active
                probe["h3_stats"] = {k: v for k, v in st.stats.items()}
                probe["h3_epoch"], probe["h3_switch_no"] = st.epoch, getattr(st, "switch_no", None)
                probe["h3_stale_examples"] = list(st.stale_names[:5])
                if st.verifier is not None:  # cumulative since the server started (CF_H3_ENGINE_VERIFY)
                    probe["h3_verify"] = {k: (list(v) if isinstance(v, list) else v) for k, v in st.verifier.stats.items()}
                probe["h3_staging_gb"] = round(sum(b.numel() for stg in st.staging.values() for b in stg.bufs) / 1e9, 3)
        except Exception as e:  # noqa: BLE001 - probes only
            probe["probe_error"] = repr(e)
        with open(os.path.join(OUT, name + ".json"), "w") as f:
            json.dump(probe, f)
        return {}


NODE_CLASS_MAPPINGS = {"CFH3TestSaveAV": CFH3TestSaveAV}

"""Hook: the Film Studio's clips pick the H3 text encoder from the app's preference list (cf_encoders.py,).
apply.py adds it to its HOOKS; kept in its own file like hooks_effects.py. project.py is part of a package, so the
import is relative first, with the plain import for the editor's own tests (as the cf_studio hook does)."""

HOOKS = [
    ("project.py", "preferred H3 encoders",
     'MODEL_CHOICES = {\n'
     '    "clip": ["qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors", "qwen3vl_32b_minimax_h3_int8_convrot.safetensors",\n'
     '             "qwen3vl_32b_minimax_h3_bf16.safetensors", "qwen3vl_32b_minimax_h3*"],\n',
     'try:  # CreativeField: preferred H3 text encoders (native-workflows/h3-text-encoders.json)\n'
     '    from . import cf_encoders\n'
     'except ImportError:\n'
     '    import cf_encoders\n'
     'MODEL_CHOICES = {\n'
     '    "clip": cf_encoders.order() + ["qwen3vl_32b_minimax_h3*"],  # CreativeField: preferred H3 text encoders\n'),
]

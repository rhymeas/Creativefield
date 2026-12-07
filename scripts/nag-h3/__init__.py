"""CreativeField NAG for MiniMax H3 (2026-12-06,).

Normalized Attention Guidance by Dar-Yen Chen, Hmrishav Bandyopadhyay, Kai Zou and Yi-Zhe Song ("Normalized Attention
Guidance: Universal Negative Guidance for Diffusion Models", arXiv 2505.21179; reference code ChenDarYen/NAG, MIT),
built into H3's own attention instead of added around the model.

Why inside the model: the pi-H3 4-step model samples without CFG, so a negative prompt has no way in. NAG gives it
one inside attention, where the cost is one extra attention call per block instead of a second model pass. Wan or
Flux have a text cross-attention that NAG can simply run twice. H3 has none: text, keyframe, audio and video rows sit
in one packed self-attention sequence [text | cond | audio | video]. So the negative prompt travels through all 50
blocks as rows of its own, appended after the sequence:

  [pos text | cond | audio | video | neg text]

and every block's attention runs twice:
  z+  queries [pos text | rest]   keys [pos text | rest]      (exactly today's attention for these rows)
  z-  queries [rest | neg text]   keys [rest | neg text]      (the negative branch; also evolves the neg text rows)
The video rows take the NAG mix of both (per token, over all heads):
  z~ = s z+ - (s - 1) z-;  if |z~|_1 > tau |z+|_1: z~ *= tau |z+|_1 / |z~|_1;  z = alpha z~ + (1 - alpha) z+
Text, keyframe and audio rows keep z+. With s = 1 the model's output is unchanged (test_nag_h3.py checks this).
The negative rows get the text modulation of the current step and RoPE positions that end where the positive text
ends, so they sit next to the video exactly as a native negative prompt would.

Only torch and ComfyUI's own H3 code; no files, network or processes.
"""
import logging

import torch

import comfy.cli_args as cli_args
import comfy.model_management
import comfy.patcher_extension
import comfy.quant_ops
import comfy.ldm.minimax.model as h3
from comfy.ldm.modules.attention import AttentionTensorContainer, optimized_attention

CHUNK = 8192  # video rows mixed per step, bounds the fp32 working memory


def nag_mix(zp, zn, scale, tau, alpha):
    """NAG of attention outputs [n, C]: extrapolate away from z-, cap each token's L1 growth at tau, blend with z+."""
    p, n = zp.float(), zn.float()
    g = p * scale - n * (scale - 1.0)
    ratio = g.abs().sum(-1, keepdim=True) / p.abs().sum(-1, keepdim=True).clamp_min(1e-12)
    g = torch.where(ratio > tau, g * (tau / ratio.clamp_min(1e-12)), g)
    return (g * alpha + p * (1.0 - alpha)).to(zp.dtype)


def _attend(attn, q, k, v, options):
    # q, k, v [n, heads, head_dim] -> [n, heads * head_dim], through the same attention function the model picked
    def box(t):
        return AttentionTensorContainer(t.transpose(0, 1).unsqueeze(0))
    out = optimized_attention(box(q), box(k), box(v), attn.heads, preferred_attention=attn.comfy_attention,
                              mask=None, skip_reshape=True, transformer_options=options)
    return out.squeeze(0)


class NagAttention:
    """Stands in for one block's `Attention.forward` on the extended sequence [pos text | rest | neg text]."""

    def __init__(self, attn, cfg, state, guide):
        self.attn, self.cfg, self.state, self.guide = attn, cfg, state, guide

    def __call__(self, x, rope_freqs=None, transformer_options={}):
        a = self.attn
        s = x.shape[0]
        q, k, v = a.qkv_proj(x).split(a.heads * a.head_dim, dim=-1)
        v = v.view(s, a.heads, a.head_dim)
        if rope_freqs is not None:  # as Attention.forward: fused RMSNorm + split-half rope, in place
            q = q.view(1, s, a.heads, a.head_dim)
            k = k.view(1, s, a.heads, a.head_dim)
            qw = comfy.model_management.cast_to(a.q_norm.weight, device=x.device)
            kw = comfy.model_management.cast_to(a.k_norm.weight, device=x.device)
            comfy.quant_ops.ck.rms_rope_split_half_(q, k, rope_freqs, qw, kw, epsilon=a.q_norm.eps,
                                                    rot_dim=rope_freqs.shape[-3] * 2)
            q, k = q[0], k[0]
        else:
            q = a.q_norm(q.view(s, a.heads, a.head_dim))
            k = a.k_norm(k.view(s, a.heads, a.head_dim))

        p, n = self.state["text_len"], self.state["seq_len"]
        pos = _attend(a, q[:n], k[:n], v[:n], transformer_options)    # rows 0..n
        neg = _attend(a, q[p:], k[p:], v[p:], transformer_options)    # rows p..n+Ln
        if self.guide:  # mix into z+ in place, chunk by chunk, so 2K clips need no third full-size buffer
            va, vb = self.state["video"]
            c = self.cfg
            for i in range(va, vb, CHUNK):
                j = min(i + CHUNK, vb)
                pos[i:j] = nag_mix(pos[i:j], neg[i - p:j - p], c.scale, c.tau, c.alpha)
        tail = neg[n - p:].clone()  # the negative text rows; free the rest of z- before the projection
        del neg
        out = a.out_proj(pos)
        del pos
        return torch.cat([out, a.out_proj(tail)], 0)


class NagConfig:
    def __init__(self, dm, negative, tags, scale, tau, alpha, sigma_end, first_block, last_block):
        self.dm = dm
        self.negative = negative  # [1, Ln, text_dim] encoder states
        self.tags = tags
        self.scale, self.tau, self.alpha, self.sigma_end = scale, tau, alpha, sigma_end
        self.first_block = first_block
        self.last_block = len(dm.blocks) - 1 if last_block < 0 else min(last_block, len(dm.blocks) - 1)
        self._embeds = {}
        self._warned = False

    def apply_model(self, executor, x, t, *rest, **kwargs):
        """APPLY_MODEL wrapper: guided steps run without ComfyUI's allocation recorder (comfy_aimdo malloc graph).
        It replays one block's allocations per block; the negative rows live across blocks and change that pattern,
        which the recorder reports as a compile error. Unguided steps and every other model keep the recorder."""
        if float(t.flatten()[0]) < self.sigma_end:
            return executor(x, t, *rest, **kwargs)
        before = cli_args.args.disable_comfy_compiler
        cli_args.args.disable_comfy_compiler = True
        try:
            return executor(x, t, *rest, **kwargs)
        finally:
            cli_args.args.disable_comfy_compiler = before

    def embeds(self, device, dtype):
        # condition_proj + token refiner once per device/dtype, as model_base.extra_conds does for the positive
        key = (str(device), dtype)
        if key not in self._embeds:
            self._embeds = {key: self.dm.preprocess_text_embeds(self.negative.to(device=device, dtype=dtype))[0]}
        return self._embeds[key]

    def start(self, h, args):
        """Per-forward state: the negative rows, their RoPE and modulation, the spans of text and video."""
        layout, mod_segments = args["layout"], args["mod_segments"]
        text = next((sg for sg in layout.segments if sg[2] == "text"), None)
        video = next((sg for sg in layout.segments if sg[2] == "video"), None)
        row = next((sg[2] for sg in mod_segments if video is not None and sg[0] == video[0]), None)
        if text is None or text[0] != 0 or video is None or not isinstance(row, int):
            if not self._warned:
                logging.warning("CreativeField NAG H3: unsupported layout (masked video rows or no text), NAG skipped")
                self._warned = True
            return None
        n_rows = self.embeds(h.device, h.dtype)
        ln, p, n = n_rows.shape[0], text[1], h.shape[0]
        # text runs on the video timestep: its mod rows are the video row (tag 0) + its own tag
        if self.tags is not None and self.tags.numel() == ln:
            segs = h3._tag_runs(n, n + ln, row, self.tags)
        else:
            segs = [(n, n + ln, row + h3.SEG_TAG["text"])]
        ids = torch.zeros(ln, 3, dtype=torch.float64)
        ids[:, 0] = torch.arange(ln, dtype=torch.float64) + (p - ln)  # ends where the positive text ends
        rope = h3.rope_rotation_table(self.dm.rope_freqs(ids, h.device), h.dtype)
        return {"rows": n_rows, "text_len": p, "seq_len": n, "video": (video[0], video[1]),
                "segments": list(mod_segments) + segs, "rope": torch.cat([args["rope_freqs"], rope], dim=1)}


class NagBlock:
    """patches_replace entry of one DiT block."""

    def __init__(self, cfg, index):
        self.cfg, self.index = cfg, index

    def __call__(self, args, extra):
        cfg, to = self.cfg, args["transformer_options"]
        sigma = to.get("sigmas")
        if (sigma is not None and float(sigma.flatten()[0]) < cfg.sigma_end) or self.index > cfg.last_block:
            to.pop("cf_nag", None)
            return extra["original_block"](args)
        h = args["img"]
        state = cfg.start(h, args) if self.index == 0 else to.get("cf_nag")
        if state is None:
            return extra["original_block"](args)
        to["cf_nag"] = state
        n = state["seq_len"]
        attention = NagAttention(cfg.dm.blocks[self.index].attn, cfg, state, self.index >= cfg.first_block)
        out = extra["original_block"]({"img": torch.cat([h, state["rows"]], 0), "t_emb": args["t_emb"],
                                       "mod_segments": state["segments"], "rope_freqs": state["rope"],
                                       "transformer_options": to, "attention": attention})["img"]
        if self.index >= cfg.last_block:
            to.pop("cf_nag", None)
        else:
            state["rows"] = out[n:]
        return {"img": out[:n]}


class CreativeFieldNAGH3:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "model": ("MODEL",),
            "negative": ("CONDITIONING", {"tooltip": "What to steer away from, encoded with the H3 text encoder."}),
            "scale": ("FLOAT", {"default": 4.0, "min": 1.0, "max": 30.0, "step": 0.1,
                                "tooltip": "Extrapolation away from the negative; 1 = off."}),
            "tau": ("FLOAT", {"default": 2.5, "min": 1.0, "max": 10.0, "step": 0.05,
                              "tooltip": "Cap on how much a token's attention output may grow (L1)."}),
            "alpha": ("FLOAT", {"default": 0.25, "min": 0.0, "max": 1.0, "step": 0.01,
                                "tooltip": "Share of the guided output blended into the normal one."}),
            "sigma_end": ("FLOAT", {"default": 0.0, "min": 0.0, "max": 1.0, "step": 0.01,
                                    "tooltip": "Guide only steps whose noise level is at least this."}),
            "first_block": ("INT", {"default": 0, "min": 0, "max": 200}),
            "last_block": ("INT", {"default": -1, "min": -1, "max": 200, "tooltip": "-1 = the last block."}),
        }}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "patch"
    CATEGORY = "CreativeField"
    DESCRIPTION = "Negative prompt for the CFG-free pi-H3 model: Normalized Attention Guidance inside H3's attention."

    def patch(self, model, negative, scale, tau, alpha, sigma_end, first_block, last_block):
        dm = model.model.diffusion_model
        if not isinstance(dm, h3.MiniMaxH3Model):
            raise ValueError("CreativeField NAG H3 needs a MiniMax H3 video model")
        existing = model.model_options.get("transformer_options", {}).get("patches_replace", {}).get("dit", {})
        if existing:
            raise ValueError("CreativeField NAG H3: the model already has DiT block patches; apply NAG first")
        m = model.clone()
        cfg = NagConfig(dm, negative[0][0], negative[0][1].get("minimax_token_tags"),
                        scale, tau, alpha, sigma_end, first_block, last_block)
        for i in range(len(dm.blocks)):
            m.set_model_patch_replace(NagBlock(cfg, i), "dit", "double_block", i)
        m.add_wrapper_with_key(comfy.patcher_extension.WrappersMP.APPLY_MODEL, "creativefield_nag_h3", cfg.apply_model)
        return (m,)


NODE_CLASS_MAPPINGS = {"CreativeFieldNAGH3": CreativeFieldNAGH3}
NODE_DISPLAY_NAME_MAPPINGS = {"CreativeFieldNAGH3": "CreativeField NAG (H3)"}

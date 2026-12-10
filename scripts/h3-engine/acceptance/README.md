# H3 engine acceptance harness

Checks that the in-place engine switch (`CreativeFieldH3Engine`) gives latents `torch.equal` to the stock Ref2VA
file, that switching back to FL2VA is bit-identical, and that a repeat request is a no-op. Results and numbers:
Pad (workspace `comfyfield`).

1. Start a separate test ComfyUI from the worker (port 8329) with this folder's test node:
   `PYTHONUTF8=1 PYTHONIOENCODING=utf-8 CF_H3_ENGINE_PROFILE=1 python worker-loopback.py --listen 127.0.0.1 --port 8329 --base-directory <worker> --extra-model-paths-config scripts/h3-engine/acceptance/extra_model_paths.yaml`
   Optional: `CF_H3_ENGINE_VERIFY=<stock ref2va .safetensors>` compares every transformed tensor with the stock file (slow).
   The test server loads the engine from the worker's `custom_nodes/creativefield_h3_engine`: install the repo files there first.
2. `python driver.py F1,R1,R2,F2,R3` (with LoRAs), `python driver.py NF1,NB1,NR1,NR2,NF2,NR3` (no LoRAs).
3. Cold stock: `python purge_probe.py <stock file> --purge-only`, then `python driver.py S1,S2` (or `NS1,NS2`).
   `SX,S4` puts the stock file through the same prior prompt as R1 (ComfyUI's LoRA path depends on what ran before).
4. Timing without conditioning re-runs: `python timing.py F0,R0,F1,R1,R2,F2,R3` then purge and `S1,S2`.
   `memwatch.py <csv>` samples the server's RAM every 0.5 s.

Latents and probes go to `%TEMP%/cf-h3-accept/latents` (override with `CF_H3_ACCEPT_OUT`, set for both the server
and the driver). `CF_H3_ACCEPT_PKG` picks another package file. Model names, LoRAs, seed and size are at the top of
`driver.py`. The driver holds every run to its expectation (equal pairs, stale_hits 0, verify 0 bad) and exits 1 when
one fails; pairs are compared only when one of them ran in that call.

## Negative controls

A check that has only ever reported 0 has not shown it can fail. Each control breaks one thing on purpose and the
matching check must fire. Give the driver the same `CF_H3_ENGINE_DEBUG_*` values as the server (it reads them to know
what to expect) and `CF_H3_ACCEPT_LOG=<server log>` for the warning check. Never set these on the real worker.

| Control | Server env | Runs | Must fire |
|---|---|---|---|
| (c) delta applied at all | none | `NB1` with the normal plan | `NR1 != NB1` (same graph on the plain FL2VA model; `R1 != F1` alone is weak, F1 has other conditioning) |
| (a) stale VRAM copies | `CF_H3_ENGINE_DEBUG_SKIP_DIRTY=1` | `NF1,NXS1,NXS2,NF2,NXV1` | `stale_hits > 0` in NXS1 and NXS2, the take_stats warning in the log, `NXS1 != NR1`; the next normal switch clears it (`NF2 == NF1`, stale 0) |
| (b) verify mode | `CF_H3_ENGINE_VERIFY=<stock file>` and `CF_H3_ENGINE_DEBUG_FLIP=<tensor>` | same session | verify `post_bad > 0` with only that tensor named, `pre_bad == 0`, `NXV1 != NR1` |

(a) and (b) share one server session: SKIP_DIRTY=1 affects only the first switch (NF1 -> NXS1); NXV1 comes after a
normal switch, so every module is transformed and the flipped tensor reaches the verifier. SKIP_DIRTY skips ComfyUI's
dirty mark but still bumps the epoch: skipping the epoch bump instead could never fire, because the dirty mark
re-faults every module and the counter is what guards that mark. FLIP flips bit 0 of the middle byte of the tensor's
first delta array in its GPU copy at every transform; the package on disk is not touched. Tensor used:
`blocks.10.mlp.fc1.weight` (int8 trunk). Run the normal no-LoRA plan first so `NR1` exists for the `!=` checks.

## Package v2: fast2-esc2 trunk (IDEA-3415)

`pack.py` writes the trunk as `fast2-esc2` by default: escapes get a 2-bit second level {-2, +2, -3, ESC2} and only
the rest a nibble (codec.py). Same container (version 1), same cumsum-gather GPU decode in the fault path, no private
RAM; v1 packages (`fast2-nib4`) still load, and `--trunk-codec fast2-nib4` still writes one. To prove a new package
before it replaces the old one, build it beside the old file and point the harness at it with `CF_H3_ACCEPT_PKG`
(server and driver), then run the normal plan in verify mode, the controls session and `timing.py`.

Result (2026-12-09,): v2 package 6,576,389,953 B vs v1 7,110,034,467 B (-0.53 GB). GPU verify of both
directions 731 tensors, 0 mismatches. Normal plan in verify mode passed (NR1 == the stock file's NS1), every control
fired, and `timing.py` gave equal latents for v1 and v2 in every run: to Ref2VA 7.3 s (v1 10.7 s), warm Ref2VA 1.8 s
(v1 3.0 s), back to FL2VA 4.4 s (v1 4.3-4.8 s), first switch with the package cold 19.8 s (v1 24.2 s). v2 replaced v1
under the canonical name; rebuild v1 with `pack.py --trunk-codec fast2-nib4` if needed.

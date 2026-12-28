# License scope and external components

Copyright (c) 2026 bashpacks.

ComfyField application and integration code by bashpacks is licensed under
the root GNU GPL version 3 license (`GPL-3.0-only`). Existing third-party copyright and license notices
remain applicable. This grant does not relicense external dependencies,
ComfyUI, custom nodes, model weights, uploaded media or generated assets.

### LoopHR

The reference-image sampler, guidance and Looped-DiT backbone in `scripts/loophr`
adapt [YeyingLab/LoopHR](https://github.com/YeyingLab/LoopHR/tree/71b0b9992c3dc4abeb1ff97ee51a70b949cdd810)
under the [included MIT license](scripts/loophr/LICENSE). CreativeField adds local
checkpoint loading, cancellable inference and optional omission of fully masked
windows. See the [LoopHR paper](https://arxiv.org/abs/2612.09152).
Install downloads [Looped-DiT B/16](https://huggingface.co/sensenova/Looped-DiT-B16)
(MIT) and [FLAN-T5 large](https://huggingface.co/google/flan-t5-large) (Apache-2.0)
from their publishers. No model weights are included.

### Desktop start

The desktop build ships the server as one bundled file and keeps Node's compile cache, following
[T3 Code](https://github.com/pingdotgg/t3code) by T3 Tools Inc. (MIT): `apps/server/vite.config.ts`,
`apps/desktop/src/compileCache.ts` and `scripts/lib/compile-cache.ts`.

### Film Studio

The Film Studio is [H3 Editor](https://github.com/igorls/comfyui-h3-editor) by Igor LS (GPL-3.0, commit 60c1784)
with CreativeField's additions from `scripts/h3-editor-cf`. Its renders use
[RefPacks](https://github.com/BExplains/ComfyUI-RefPacks) and
[MiniMax H3 RefPacks](https://github.com/BExplains/ComfyUI-MiniMax-H3-RefPacks) by BExplains (MIT) and
[KJNodes](https://github.com/kijai/ComfyUI-KJNodes) by kijai (GPL-3.0). None of them is included here: Install
downloads each from its author's repository at the commit pinned in `engine/engine-manifest.json`, with its licence.

ComfyUI and the configured model library are separate installations and are
not included in this source checkout's app bundle. Consult
[the declared workflow license inventory](docs/LICENSE-INVENTORY.md) and each
upstream license before distributing a combined installation or media.
The inventory is incomplete and is not a legal clearance certificate.

The inspected Klein Edit Composite revision has no explicit source license;
it is not vendored or redistributed here. Local precision-editing execution
does not establish redistribution permission. Crop & Stitch is GPL-3.0 at
the inspected revision. Optional SolarRenderer integration remains disabled.
Do not package these external installations or model libraries as if the
application's license covered them.

The optional NVIDIA VFX pack uses ComfyUI Nvidia VFX Nodes, which is
Apache-2.0. Its `nvidia-vfx` Python runtime is NVIDIA proprietary
(`LicenseRef-NvidiaProprietary`), is installed separately from NVIDIA's package
index and is not included or relicensed here. The pack downloads no model
weights. See [docs/NVIDIA-VFX.md](docs/NVIDIA-VFX.md) and
[docs/LICENSE-INVENTORY.md](docs/LICENSE-INVENTORY.md).

The utility packs bg-remove-birefnet, upscale-image-esrgan, palette-transfer-image,
image-face-mosaic-sam3, scene-mesh-moge, video-trim, video-concat-2, kenburns-still
and video-bg-remove-birefnet use ComfyUI API graphs from
workingprototype/Fuobe (https://github.com/workingprototype/Fuobe, MIT License,
Copyright (c) 2026 workingprototype and the Fuobe contributors, commit c307034).
The graph structure is kept; only output prefixes, and for upscale the loader file
name, are set. Their model weights keep their own terms and are not included.
See [docs/LICENSE-INVENTORY.md](docs/LICENSE-INVENTORY.md).

The fast Remove (remove-lama, Decompose into layers' first clean plate) runs LaMa,
"Resolution-robust Large Mask Inpainting with Fourier Convolutions" by Roman Suvorov,
Elizaveta Logacheva, Anton Mashikhin and colleagues (Samsung AI Center, Apache-2.0,
https://github.com/advimman/lama), through spandrel's LaMa architecture (MIT). The
weights are downloaded separately and are not included.

The word search behind Decompose, quick select and the canvas material drop (scripts/part-grid/concepts.py and
scripts/part-grid/sam3serve) runs Meta's SAM 3, "Segment Anything with Concepts" (Meta AI, SAM License), through
sam3.cpp by Pierre-Antoine Bannier (MIT, https://github.com/PABannier/sam3.cpp, commit f7ff7d0) and Georgi
Gerganov's ggml (MIT). The quantized weights (sam3-q4_0.ggml) are downloaded separately and are not included.

Face and eye analysis (video eye detail, the analysis sidecar) uses MediaPipe
Face Landmarker by Google (Apache-2.0): BlazeFace and FaceMesh v2, exported to
ONNX on the user's own computer from the weights that ship with ComfyUI through
ComfyUI's PyTorch port (comfy_extras/mediapipe, GPL-3.0). No weights are
included. See [docs/LICENSE-INVENTORY.md](docs/LICENSE-INVENTORY.md).

No release ZIP or public repository publication is established by the local
verification records. Required third-party notices must accompany any later
redistribution of dependencies.

The seam check (scripts/seam-check-lib.mjs) ports the measurement and trim planning of
OpenField's Seam Doctor (https://github.com/wexloops/openfield, server/seam.ts, MIT License,
Copyright (c) 2026 David Wexler / Strangeloop Studios) and the join-frame ratio of Body
Double's per-segment QC (https://github.com/lucataco/open-source-higgsfield,
bodydouble/qc.py, Apache License 2.0). Each file keeps its upstream notice in its header.

Block a shot (server/stage/) ports the scene model, camera moves and CPU rasterizer of OpenField's
Stage (https://github.com/wexloops/openfield, src/stage.ts, src/stageMesh.ts and server/stageRaster.ts,
MIT License, Copyright (c) 2026 David Wexler / Strangeloop Studios). Each file keeps its upstream notice in
its header. Blocking a shot in grey boxes before rendering it is also the idea of Open Cinema Studio
(https://github.com/colinWWW/open-cinema-studio, MIT License, Copyright (c) 2026 ColinWWW); none of its code is used.

OpenJutsu character swap (native-workflows/openjutsu-h3-swap) runs Comfy's official graph from
https://github.com/Comfy-Org/comfy-openjutsu (MIT License, Copyright (c) 2026 Comfy Org), built on Akatz Labs'
H3 Character Swap. Its node pack, https://github.com/akatz-labs/h3-character-swap-tool worker_nodes/h3_character_swap
(GPL-3.0), and Comfy's patch are installed in the separate H3 ComfyUI and are not included here.
MiniMax H3 video (native-workflows/minimax-h3-video) uses the workflow of https://github.com/Kablex/ComfyUI-Ref2VA-VSA
(Apache License 2.0); its node is installed in the H3 ComfyUI and is not included here. MiniMax H3 weights keep
their own license.

Effect clips (native-workflows/h3-effects) uses the same Kablex/ComfyUI-Ref2VA-VSA workflow with the official
minimaxh3_* effect embeddings published in https://huggingface.co/Comfy-Org/MiniMax-H3; the embeddings are
installed in the H3 ComfyUI and are not included here. The preview pictures in public/examples/effects are frames
of our own renders of the Pexels test photos in fixtures/real.

Swap a thing (native-workflows/h3-object-swap) uses workflows/object.api.json of https://github.com/D3voz/openjutsu
(MIT, commit 7fe118b), filled the way its lib/object.ts does. Its node packs and models are installed in the H3
ComfyUI and are not included here.

Fibo 2.0 image edit (native-workflows/fibo2-edit) uses the official Comfy-Org workflow template
image_fibo2_edit_turbo_pe.json (MIT). The Fibo 2.0 weights (Bria, CC BY-NC 4.0, non-commercial use only) are
installed in the local ComfyUI and are not included here.

Ideogram 4.6 text to image and image edit (native-workflows/ideogram46-create, ideogram46-edit; trial packs, never a
default) use the official Comfy-Org workflow templates image_ideogram_4_6_text_to_image.json and
image_ideogram_4_6_image_edit.json (MIT, commit 3e83837) and the Ideogram 4.6 nodes of ComfyUI core 0.48.0 (GPL-3.0).
Ideogram 4.6, its Magic Prompt LoRA and the int8 files are by Ideogram (https://huggingface.co/ideogram-ai/Ideogram-4.6-dev-Comfy,
reference code https://github.com/ideogram-oss/ideogram4.6, Apache-2.0). The weights are under the Ideogram 4.6
Non-Commercial license: non-commercial use, commercial use only under US$1M total annual revenue, no API or hosting
service, and the terms also govern the generated images. They are installed in a local ComfyUI and are not included here.

MiniMax H3 text to video, image to video and first and last frame (native-workflows/h3-t2v, h3-i2v, h3-flf2v),
Upscale to 2K creative (native-workflows/z-image-2k-upscale) and Upscale video quality (native-workflows/seedvr2-video-upscale)
use official Comfy-Org workflow templates (MIT). Their model weights are installed in the local ComfyUI and are not included here.

Fast video upscale (native-workflows/relayvsr-video-upscale, also the 4K step of Film Studio's Export in 4K) runs
RelayVSR by Comfy Org (https://huggingface.co/Comfy-Org/RelayVSR, Apache-2.0 weights: the x2 int8 ConvRot model and
its Flash VAE) through ComfyUI core's RelayVSRConditioning and VSRDecode nodes (comfy_extras/nodes_wan.py, GPL-3.0).
The weights are installed in the local ComfyUI and are not included here.

Clip sound effects use HunyuanVideo-Foley by Tencent Hunyuan (https://github.com/Tencent-Hunyuan/HunyuanVideo-Foley,
Tencent Hunyuan Community License) through phazei's ComfyUI-HunyuanVideo-Foley nodes (commit afd2960b) and FP8
weights (https://huggingface.co/phazei/HunyuanVideo-Foley). The weights are installed in the local ComfyUI and are not
included here.

Grey-block to video (native-workflows/previs-to-video) uses the local MiniMax H3 core of the Comfy hub workflow
"Minimax H3 Video Restyling" by Comfy Org; its paid API nodes are not used.

Film Studio continuation (planned for extends and bridges) uses H3 Motion Context by NikoDemon80
(https://github.com/NikoDemon80/ComfyUI-H3-Motion-Context, GPL-3.0, reviewed at commit 949d3e5, version 0.8.0, 2026-11-28),
installed in the H3 ComfyUI and not included here. Credit for the method: NikoDemon80 for H3 Motion Context, its
Chain, Trim, Seam Probe and Chain Upscale; Roycho for the masked hold, the Geiru drop and the masked-frame finding;
seitanism for ComfyUI-H3-Motion-Context-MultiRef (https://github.com/seitanism/ComfyUI-H3-Motion-Context-MultiRef,
GPL-3.0), where the masked hold was first published, with masked keyframes by Reithan; bbaudio-2025 for
Comfyui-MMH3-UltimateUpscale (MIT), whose upscaler code Chain Upscale ports. Our earlier ComfyUI-MiniMaxH3-Context-Loop
dependency (D3voz/openjutsu, GPL-3.0) grew from the same H3 Motion Context work.

Extend a video (native-workflows/hyperflow-h3-video-extend) continues a clip with the same H3 Motion Context nodes on
HyperFlow H3 Flash. Its seam check (skip a stalled first frame, dim a brighter flash, match the sound level across the
join, server/h3-video-extend.ts) follows the seam method of tritant's ComfyUI_MiniMax_H3_Extender
(https://github.com/tritant/ComfyUI_MiniMax_H3_Extender, observed 2026-12-05); credit for that method goes to tritant.

Upload from phone draws its QR code with uqr (https://github.com/unjs/uqr, MIT License, Copyright (c) 2023 Anthony Fu),
which builds on Project Nayuki's QR Code generator (MIT License, Copyright (c) Project Nayuki).

### Desktop app updates

The update states, check schedule, install order and button wording of the desktop app follow the approach of
[T3 Code](https://github.com/pingdotgg/t3code) (MIT License). Rewritten for CreativeField in
`desktop/update-machine.mjs`, `desktop/updates.mjs` and `src/team/DesktopUpdate.tsx`.

### Database upgrades

The check that applied database migrations never change, and the upgrade test from an earlier release, follow the
migration tests of [T3 Code](https://github.com/pingdotgg/t3code) (MIT License).

### Desktop permissions, start failures and the app log

Refusing page permissions the app does not need, saying why a start failed and rotating the log while the app runs follow
[T3 Code](https://github.com/pingdotgg/t3code) (MIT License).

### Update check with real data

The update check that looks for a person's project in the updated app, and release actions pinned to a commit, also follow
[T3 Code](https://github.com/pingdotgg/t3code) (MIT License).

### FFmpeg in the desktop app

The desktop installers include the `ffmpeg` and `ffprobe` programs of [FFmpeg](https://ffmpeg.org) by the FFmpeg
developers, version 9.0.2, built under GPL-3.0. They run as separate programs. Each installation holds the GPL-3.0
text and the source link in `resources/app/media-tools`. Download addresses and checksums are pinned in
`scripts/desktop-media-tools.mjs`. A source checkout includes neither program.

**Windows x64**: the "essentials" build by [Gyan Doshi](https://www.gyan.dev/ffmpeg/builds/)
([release 9.0.2](https://github.com/GyanD/codexffmpeg/releases/tag/9.0.2)), FFmpeg commit
[946fcce07b](https://github.com/FFmpeg/FFmpeg/commit/946fcce07b). The maintainer publishes the library versions in the
build's `README.txt` (shipped beside the programs) and no build scripts for this build. The sources at those versions:

- x264 0.165.3223 (revision 3223): https://code.videolan.org/videolan/x264
- x265 4.3-45-g116b875: https://bitbucket.org/multicoreware/x265_git/commits/116b875
- aom 3.15.0-25-g023743a7d7: https://aomedia.googlesource.com/aom/+/023743a7d7
- vpx 1.17.0-57-gd2413e2ca: https://chromium.googlesource.com/webm/libvpx/+/d2413e2ca
- libwebp 1.6.0-249-g1f34635: https://chromium.googlesource.com/webm/libwebp/+/1f34635
- xvid 1.3.7: https://downloads.xvid.com/downloads/xvidcore-1.3.7.tar.gz
- libass 0.17.5-8-gb2fe9d8: https://github.com/libass/libass/commit/b2fe9d8
- harfbuzz 14.4.0-108-g64e2b532: https://github.com/harfbuzz/harfbuzz/commit/64e2b532
- fribidi 1.0.16-19-gc928e4c: https://github.com/fribidi/fribidi/commit/c928e4c
- freetype 2.14.3: https://gitlab.freedesktop.org/freetype/freetype/-/tags/VER-2-14-3
- cairo 1.18.5: https://www.cairographics.org/releases/
- opus 1.6.1-68-g503d81b1: https://github.com/xiph/opus/commit/503d81b1
- vorbis 1.3.7-37-g1b75110b: https://github.com/xiph/vorbis/commit/1b75110b
- speex 1.2.1-51-g0589522: https://github.com/xiph/speex/commit/0589522
- theora 1.2.0: https://github.com/xiph/theora/releases/tag/v1.2.0
- lame 3.100: https://sourceforge.net/projects/lame/files/lame/3.100/
- gsm 1.0.24: https://www.quut.com/gsm/
- opencore-amr 0.1.6 and vo-amrwbenc 0.1.3: https://sourceforge.net/projects/opencore-amr/files/
- libgme 0.6.6: https://github.com/libgme/game-music-emu
- openmpt 0.6.30-3-g6c0a06bc: https://github.com/OpenMPT/openmpt/releases/tag/libopenmpt-0.6.30
- openjpeg 2.5.4: https://github.com/uclouvain/openjpeg/releases/tag/v2.5.4
- rubberband 4.0.0: https://github.com/breakfastquay/rubberband/releases/tag/v4.0.0
- vid.stab 1.1.2-214-ge2445c4: https://github.com/georgmartius/vid.stab/commit/e2445c4
- vmaf 3.2.0-13-gf85a8536: https://github.com/Netflix/vmaf/commit/f85a8536
- zimg 3.0.6-253-g67e0603: https://github.com/sekrit-twc/zimg/commit/67e0603
- openal-soft 1.25.2-48-g7532541: https://github.com/kcat/openal-soft/commit/7532541
- SDL 2.32.0-234-gb90ac9502: https://github.com/libsdl-org/SDL/commit/b90ac9502
- srt 1.5.7-7-gcae8f62: https://github.com/Haivision/srt/commit/cae8f62
- libssh 0.12.2: https://www.libssh.org/files/0.12/
- zeromq 4.3.5: https://github.com/zeromq/libzmq/releases/tag/v4.3.5
- AMF 1.5.2-2-gc35f613: https://github.com/GPUOpen-LibrariesAndSDKs/AMF/commit/c35f613
- nv-codec-headers 13.1.15.0-1-geddcea9: https://github.com/FFmpeg/nv-codec-headers/commit/eddcea9
- AviSynthPlus 3.7.5-383-g5c82777b: https://github.com/AviSynth/AviSynthPlus/commit/5c82777b
- VAAPI 2.25.0 and VPL 2.17 headers: https://github.com/intel/libva and https://github.com/intel/libvpl
- bzip2, gmp, gnutls, libiconv, libxml2, xz (lzma), zlib and fontconfig: linked in; the maintainer publishes no versions for them

**macOS arm64**: the static build by [Martin Riedl](https://ffmpeg.martin-riedl.de). His
[build scripts at the commit for 9.0.2](https://git.martin-riedl.de/ffmpeg/build-script/src/commit/6a611e19870e197bc37c6e4c7fccddebd3715466)
name the source address of every library (x264, x265, aom, libass and the others), and the
[version list of this build](https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2/versions.txt) gives
each version. His script takes x264 from its newest sources, so only the version 0.165 is published for it.
FFmpeg source: https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz

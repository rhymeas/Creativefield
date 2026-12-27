# CreativeField

<img src="docs/screens/creativefield/readme/hero.webp" alt="The CreativeField home screen: a coastline film behind the question What do you want to make" width="900">

**A free, open-source studio for pictures, film and 3D on your own computer.** You type a few words or drop a picture, and you get a picture, a clip or a 3D model. It runs on [ComfyUI](https://github.com/comfyanonymous/ComfyUI).

### [Download for Windows](https://github.com/rhymeas/Creativefield/releases/latest) · [Download for Mac](https://github.com/rhymeas/Creativefield/releases/latest) · [Website](https://www.creativefield.app/)

Before you download: making things on your own computer needs Windows with an NVIDIA graphics card and a lot of free disk space. The Mac app is untested for making pictures and video.

## How it works

**1. Pick a tool.** The menus are sorted by what you want to do.

<img src="docs/screens/creativefield/readme/how-1-pick.webp" alt="The Image menu opens and Make a picture is chosen" width="800">

**2. Say what you want.** Write a sentence, or add a picture to start from.

<img src="docs/screens/creativefield/readme/how-2-words.webp" alt="A prompt about a lighthouse at sunset is typed into the panel" width="800">

**3. Press Generate.** The result lands beside what you started from and stays in your library.

<img src="docs/screens/creativefield/readme/how-3-generate.webp" alt="Generate is pressed on the canvas and two lamp variations appear" width="640">

## What you can do

**Animate a picture.** Say what should move and the still becomes a short clip.

<img src="docs/screens/creativefield/readme/animate.webp" alt="A motion sentence is typed for a lighthouse picture, then the waves and clouds move" width="640">

**Look from another side.** One photo of a thing, then the back or the side of it.

<img src="docs/screens/creativefield/readme/new-view.webp" alt="New view is chosen for a sneaker photo and its back appears" width="640">

**Move the light.** Drag the light and the shadows follow.

<img src="docs/screens/creativefield/readme/relight.webp" alt="A portrait is lit again from another direction" width="640">

**Try variations.** New colours or shapes beside the original.

<img src="docs/screens/creativefield/readme/variations.webp" alt="A brass desk lamp gets new versions beside it" width="640">

**Remove a background.** One press, and the cutout lands next to the photo.

<img src="docs/screens/creativefield/readme/cutout.webp" alt="A portrait with loose hair is cut out from the sky" width="640">

**Trim a clip.** Cut to the exact frame.

<img src="docs/screens/creativefield/readme/trim.webp" alt="The start and end handles of a clip with a jumping car are dragged" width="640">

There is also **FotoField**, a layered photo editor, a **Film Studio** for longer scenes, keyframes, talking pictures and 3D models.

## Coming in 0.6

The download is version 0.5.3 today. 0.6 follows as soon as it has passed our test on a fresh computer. The website already has the new look.

- Setup shows each step, carries on after a restart, and states every download size first.
- A new look, and screens made for the phone.
- A material you drop on an object stays on that part.
- When something goes wrong, you see what happened and what to do next.

<img src="docs/screens/creativefield/readme/phone.webp" alt="The phone layout: the home screen scrolls, then the video menu opens from the bottom bar" width="300">

## What your computer needs

- **Windows** with an **NVIDIA graphics card**, driver 580 or newer. A stronger card is faster. It is developed on an RTX 4090 with 64 GB of memory.
- **Disk space.** A first set of models starts around 12 GB. Some video models need more than 50 GB.
- **No NVIDIA card?** FotoField's layers and masks still work, and the website can generate with your own Comfy account.

## Honest limits

- **The Mac app** builds and starts, but no picture or video has been made on a Mac yet. It does not update itself. There is no Linux download.
- **The website** makes pictures and video only with your own Comfy API key, on your Comfy credits.
- **MiniMax**, the maker of several video and picture models, does not license them for use in the EU, the UK, South Korea or the USA.
- **The installers are not signed**, so your computer warns you the first time. On Windows choose **More info**, then **Run anyway**. On a Mac allow it under **System Settings, Privacy & Security**.
- **FotoField is not a full photo suite.** No CMYK, raw development or plug-ins.
- **Something stops?** [Open an issue](https://github.com/rhymeas/Creativefield/issues) and tell us what you see.

## For developers

**Run from source** with Node.js 22 or newer:

```bash
npm start
```

The app opens at http://127.0.0.1:8787. On Windows without a terminal, download the ZIP and double-click `Start CreativeField.bat`. Ports, data and backups: [Install, backup and recovery](docs/INSTALL-BACKUP-RECOVERY.md). Before you send a change, run `npm run build` and `npm run server:check`, and add screenshots made with demo content.

**Add a workflow.** A tool is a folder in `native-workflows/` with a ComfyUI graph (`template.api.json`) and a `manifest.json` that says which fields the panel shows. Put inputs, outputs, required nodes and weight files in the manifest, not in screen code. A custom text reader is registered once in [model-resources.ts](src/capabilities/model-resources.ts). The rules for new tools are in the [architecture guide](.github/skills/creativefield-architecture/SKILL.md). You can also import a saved ComfyUI workflow inside the app.

**Record the pictures on this page again:** `npm run build`, then `node --import tsx scripts/readme-media.mjs` (needs ffmpeg).

**Keep private things private.** Never put credentials, account profiles, project data or backups into a contribution. Cloud runs send the inputs you chose to the provider.

## Models, licences and credits

- **Models on your computer:** pi-H3 and HyperFlow H3 Flash for video, MiniMax H3 and MiniMax H3 Image, FLUX 3 Klein, Fibo 2.0, Qwen Image 2.1 and Ideogram 4.6 for pictures, SAM 3.1 for masks, Hunyuan3D 2.1 and TRELLIS.2 for 3D. Online, on Comfy Router: FLUX 2 Pro, Seedance 2.5, MiniMax H3, Kling and Bria.
- **Licences:** the application code is [GNU GPL version 3](LICENSE) (`GPL-3.0-only`), copyright **bashpacks**. Models, nodes and media keep their own terms: [licence inventory](docs/LICENSE-INVENTORY.md) and [notices](NOTICE.md).
- **Built on:** ComfyUI, [H3 Editor](https://github.com/igorls/comfyui-h3-editor) by Igor LS, [RefPacks](https://github.com/BExplains/ComfyUI-RefPacks) by BExplains, [KJNodes](https://github.com/kijai/ComfyUI-KJNodes) by kijai, [LoopHR](https://github.com/YeyingLab/LoopHR) by YeyingLab. The loop and cut check ports the Seam Doctor in [OpenField](https://github.com/wexloops/openfield) and the seam check in [Body Double](https://github.com/lucataco/open-source-higgsfield).
- **Pictures:** the pictures and clips on the tool cards and heroes are AI-generated with Midjourney by the author; the FotoField card uses a Pexels photo (see `fixtures/real/SOURCES.md`).

Made for the [#OpenSourceHiggsfield](https://comfy.org/open-source-higgsfield/) challenge. Made by **bashpacks**.

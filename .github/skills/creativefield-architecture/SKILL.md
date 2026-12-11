---
name: creativefield-architecture
description: Six binding rules that keep CreativeField installable, portable and creator-friendly. Read before adding a file path, a download, an engine dependency, a ComfyUI node, a technical setting or a new screen.
---

# CreativeField architecture rules

CreativeField ships as one desktop app (installer and portable folder) and as a browser app for phones and
the hosted site. A creator never sees a console, a port or a model file name. These six rules keep it that
way. Each rule has a guard test; if a guard fails, change your code, never the test.

## 1. Paths go through the path module
- Server code gets folders from `server/paths.ts` (`homePath`, `tmpRoot`, `logsDir`, `engineRoot`, `modelRoot`).
  Never `process.cwd()` plus `.comfyfield`, never `process.env.COMFYFIELD_HOME` in a feature file.
- The models folder has one resolver, `modelRoot()`: `COMFYFIELD_MODEL_ROOT` > the drive picked at the first setup
  (`<engine root>/storage.json`) > `defaultModelRoot()`. Read it when needed, never cache it.
- Who decides the folder: `scripts/app-paths.mjs` (`resolveAppPaths`): source checkout, portable folder
  (a `portable` folder beside the app), or installed app with one settings folder per minor version.
- Settings are per version; projects, models and the engine are shared across versions.
- Guard: `test/paths-guard.test.ts`. Model: `test/app-paths.test.ts`.

## 2. Creator first, developer behind the switch
- Anything that shows ports, addresses, API keys, workers, node names, raw workflow JSON, logs or raw model
  file names appears only when Developer Mode is on.
- The switch is one preference. Only `src/team/navigation.ts` reads it (`resolveScreen`, `resolveMenu`,
  `settingsTabs`); screens draw what navigation returns and never check the flag themselves.

## 3. Engine manifest first
- A new node pack, ComfyUI version or Python package is added to `engine/engine-manifest.json` with a full
  40-character commit or an exact version. No branch names, no ad-hoc install scripts.
- A new model belongs to a native workflow's manifest and `native-workflows/model-sources.json` (address,
  size, SHA-256). Starter packs in `engine/model-catalog.json` name workflows per hardware tier.
- Schemas and loaders: `server/engine/manifest.ts`.

## 4. Downloads go through the download manager
- Every file download uses `server/model-install.ts` (one at a time, resume, SHA-256 check, retries,
  free-space check, plain-language errors). No `fetch` to disk, no `curl`, no second queue.

## 5. Two shells, phone ready
- Screens never import Electron. Native things (folder dialog, show in folder, app update, go back a
  version) go through `platform` in `src/platform/bridge.ts`, which answers quietly in a browser.
- Hardware facts, the engine and downloads are server routes, so they work from a phone too.
- Every screen stays usable at 760 px and below with 44 px touch targets (design system rule 27).

## 6. Built-in or add-on: every feature gets the evaluation
Before a feature needs anything inside ComfyUI, decide where each piece comes from, in this order, and write the
answer into its Pad plan or task ("Built-in or add-on: ..., because ..."):
1. **Built in**: a node ComfyUI core already has. Nothing to install; the requirement says
   "Install a ComfyUI version providing X."
2. **Reviewed add-on**: an existing third-party node pack. Pin it in `engine/engine-manifest.json` `nodes` (full
   commit) and give its node classes a repo in `scripts/model-sources.mjs` `NODE_PACKS`, so Install brings it to a
   connected ComfyUI too. Record its source and licence (NOTICE.md).
3. **Our own add-on**: CreativeField code that must run inside ComfyUI. One folder `scripts/<pack>` with
   `__init__.py`, an optional `requirements.txt` (lower bounds), listed in the manifest's `ownNodes` (folder name,
   `provides`, `folders`). `server/engine/own-packs.ts` places it: engine install, every app start, Install.
4. **Not in ComfyUI at all**: work that needs no model in ComfyUI's process belongs in the app server.
- Never: "copy this folder to custom_nodes" instructions, stage scripts a person runs, or a hand copy as the only
  install. A model file a pack reads is a manifest requirement with an entry in
  `native-workflows/model-sources.json` (address, size, SHA-256), in a folder ComfyUI lists (a pack may register it).
- Guard: `test/own-packs.test.ts` (every scripts/ node pack is an own pack or a named exception with its next step;
  every CreativeField node a workflow needs has an automatic install; no copy-by-hand lines).

## Before you finish
Run `npx vitest run test/paths-guard.test.ts test/app-paths.test.ts test/ds-guard.test.ts
test/workspace-architecture-guard.test.ts test/own-packs.test.ts` and, for UI, compare with `/#ds`.

# CreativeField journal release pipeline

Every new user-facing capability ships with a public article, a worked example and a film recorded in the real app. Write in English. Keep each studio operation searchable independently. One guide can cover multiple entry points for the same action.

**New films use the studio kit in [studio/README.md](studio/README.md)**: a wide film, an upright film for phones, up to three short loops and a clean list picture, all drawn from one recording. A guide with `steps` gets one loop per step. A field note or a longer story gets `{slug, area, loops}` in `episodes.mjs` (stories add `collection: "stories"`) and places its loops with `noteLoop`. `npm run journal:film -- <slug>` draws, checks and signs one film. Entries with `shots` are the first edition; they stay valid until their new film replaces them, and no new ones are added.

## From feature to publication

1. Run `npm run journal:prepare` from the repository root. The catalogue reads route, start-task, workspace, Canvas, 3D, audio, image, video, transformation and task definitions. Unassigned keys create local JSON briefs in the application home under `tmp/journal-briefs`. Existing drafts are preserved. The command stops and prints the missing keys.
2. Finish each brief in `src/team/journal/workspaces/<slug>.json`. See `material-swap.json`. Supply the area, placement, date, three steps, example, review criteria and accessible description, and add the film to `studio/src/films/<slug>.tsx`. Include the exact key in `covers`. Add an alias to the existing story only if the operation is the same. Use `extra.<name>` for a standalone workflow outside a registry. Extend discovery in catalogue.ts when introducing another feature registry. A change within an existing control or a new model behind an existing task needs editorial review to decide whether the demonstration still applies.
3. Run `npm run journal:prepare` again. This generates the ordered article imports, encodes only stale films, creates WebP posters and smaller index pictures, decodes both streams and records SHA-256 receipts in edition.json. The public site uses the shared article and playback components. The browser requests no film on the index.
4. Watch the edit, read the page on a phone and desktop, then commit the JSON, generated index, receipts and media together. Check all claims against a real result. Identify previews, shortened waits and concept illustrations. Never publish private examples, third-party footage or test data. Avoid suggesting that an illustrative sequence proves model output or performance.
5. `npm run journal:check` is read-only. Missing coverage, duplicate assignments, stale keys, missing media, stale edits, unfinished copy and broken player links block release. `npm run journal:verify` also decodes the complete edition and rejects extra files. A regular release invokes preparation before checking the committed candidate. Dry runs and the public export check the committed or exported files without generating drafts. The GitHub release job checks the edition before packaging. If preparation changed files, commit them and retry. No draft is automatically approved or published.

## Rebuild a first-edition film

Only for entries that still have `shots`. Use Node 22, FFmpeg and ffprobe on PATH. Set INTER_DIR to a directory containing Inter-Regular.ttf and Inter-Medium.ttf. Use an isolated prefix for the optional drawing dependency. The app and the read-only gate do not require it.

```sh
npm install --prefix "$TOOLS" --ignore-scripts --no-audit --no-fund @napi-rs/canvas@0.1.80
export NODE_PATH="$TOOLS/node_modules"
node scripts/journal-films/render.mjs --preview canvas-workbench
npm run journal:prepare
npm run journal:verify
```

Use --all in place of a slug for a preview sheet per story in the temporary directory. Rendering defaults to one process. Set JOURNAL_RENDER_JOBS=2 on a machine with room for concurrent encoding. The score is original and keyed by slug. Every film carries its meaning in writing, with restrained cuts, Inter and neutral type. The 1280 × 720 H.264 files use 30 fps and AAC. Verification checks all 600 frames, stream duration, 3 MB per film and image budgets. A failed render has no valid receipt. Correct its source and retry preparation.

## Longer Field Notes

The first thirteen reports retain their individual articles in src/team/journal/field-notes. For another long report, register the article there and give it a matching four-shot recipe in episodes.mjs. Workspace features always use the topic files above.

## Blog list covers

The blog list shows one picture per article without words or logos. An article with its own recorded film uses that film's `-thumb.webp`. Every other article needs a line in `covers.mjs` (source, second in a clip, part of the frame), then `node scripts/journal-films/covers.mjs sheet.jpg` and a look at the sheet. `test/journal.test.ts` fails when a cover is missing or two articles share a picture.

## Media and measurements


| Episodes | Original evidence | Limits |
| --- | --- | --- |
| 01–03 | Canvas lamp views, layers, character and lighting demonstrations already in the journal. The 3.7 s warm and 4.2 s cold observations refer to first layers on one Canvas benchmark. | The lamp example is 4 MP. The 4K control is explained separately. Film excerpts have shortened waits. |
| 04 | Existing CreativeField Slim material study and the 239-prompt, 165-edit comparison. | 19 GB and 10 GB are loaded model data. |
| 05 | Copper and tram edits captured from Fibo 2.0 on Canvas. Create model files 13.3 → 8.5 GB, edit 23.0 → 17.9 GB. | The writer remains separate. The divider compares crops of the same scene. |
| 06 | H3 Image Lite portrait, seed 4242, 2496 × 3360, 37 s on the test machine. | Printed border and faint freckles visible. |
| 07 | One frame from a pi-H3 Lite clip, seed 20261031, 1024 × 576, two seconds, 38 s end to end. | A single frame cannot demonstrate motion. |
| 08–09 | Local H3 Image repeat 28 → 15 s, Lite repeat 16–17 → 9.5 s. A separate CPU browser check processed 100 synthetic 512 × 512 maps, retired at 60.006 s and returned two more results. | The timer is compressed. 96 MiB is a limit for downloaded bytes. No claim about overall GPU memory savings. |
| 10–12 | Public landing, guest and archive captures, and sign-in and privacy screens from a test setup. | Preview controls do not indicate production activation. Version availability changes. |
| 13 | The reader wiring shared by the two published Lite graphs. | Node permissions, file checks and visual acceptance remain separate. |

# CreativeField Field Notes

The journal is written in English. These films use on-screen copy, filmed examples, animated diagrams and an original instrumental score. They work with the sound muted. A shot that shows a single video frame is labelled as such. The account screens show a configured test setup. No account, email, workspace files or prompt history are required to reproduce the edits.

## Rebuild on CPU

Use Node 22, FFmpeg and ffprobe on PATH and the Inter Regular, Medium and SemiBold TTFs. Set INTER_DIR to their folder when Inter is not installed system-wide. Use an isolated npm prefix for the optional drawing package and set NODE_PATH to its node_modules directory. The studio itself does not need this dependency.

```sh
npm install --prefix "$TOOLS" --ignore-scripts --no-audit --no-fund @napi-rs/canvas@0.1.80
export NODE_PATH="$TOOLS/node_modules"
node scripts/journal-films/render.mjs --preview --all
node scripts/journal-films/render.mjs --all
node scripts/journal-films/verify.mjs
```

Run at the repository root. Replace --all with one or more slugs to render only the films being edited. Preview sheets go to the operating system temporary directory. --thumbs rebuilds only listing images. Full renders replace that episode's WebP images and MP4. All frame drawing and video coding run on the CPU. The 20-second films use 1280 × 720, 30 frames per second, H.264 and AAC. The verification step checks dimensions, timing, file budgets and decodes each video and audio stream. It does not measure model performance.

## Editorial workflow

1. Start with a recorded result and one question a reader can answer. Use only cleared studio media and strip private metadata. Identify test environments, limitations and any shortened waits.
2. Add four five-second beats to episodes.mjs. Keep the first visual independent of playback. Give every new diagram a named scene in render.mjs. The score changes with the episode number.
3. Write one article in src/team/journal/field-notes and register it in its index. The helper owns paths and the standard film controls. The journal list uses a 480 × 300 preview. The full poster and film belong to the article only.
4. Keep the spoken meaning in the text. Include what changed, how to try it and where the example may fail. Distinguish file sizes from live memory and one run from general speed. Keep unfinished features labelled.
5. Run the journal and design system tests, build the site, check direct entry, playback, navigation and mobile width, and check the source export. Revisit the corresponding articles when supported inputs or account availability change.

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

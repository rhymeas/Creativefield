# Studio films

One scene file per article, `src/films/<slug>.tsx`, draws everything the article shows: the wide lead film, the upright film for phones, three step loops and the list picture. All are silent. The picture fills the frame and one short sentence sits in its own band below it.

1. **Record.** `JOURNAL_MEDIA_DIR=<folder outside the repo> node rec/takes/<slug>.mjs <board id>` drives the running app and films it at double size, then `node rec/encode.mjs <slug>` writes the pictures to the media folder and `src/takes/<slug>.json` with every click and the boxes of the marked elements.
2. **Compose.** The scene maps film time to recording time (`time`), moves one continuous camera (`shots`, with a `phone` framing each) and lays the full size result exactly over its card (`Card`). Cut waiting time, never what the app does. `pause(t)` and `resume(t)` skip a long wait already while recording. Export `frames`, `steps` (three ranges), `thumb` and, for a before and after, `compare`.
3. **Draw.** `npm run journal:film -- <slug>` from the repository root writes all files to `public/examples/journal/workspace-films`, decodes them and signs the receipt.
4. **Words.** `src/team/journal/workspaces/<slug>.json`: lead, three steps, what to look for, one thing to try.

Rules: real recordings and real results only. A sentence says what is on screen at that moment. No yellow words, no labels on the picture. The main action holds for three seconds, the logo for one. Raise `EDITION` in `src/theme.ts` when a change to the shared parts has to redraw every film.

A film about sound exports `sound = true` and its guide says `"sound": true`; the page then shows the player controls.

Install once with `npm install` in this folder. It is not part of the app or its install.

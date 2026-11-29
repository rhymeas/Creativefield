# Cinematic Narrative Engine

This folder holds the one definition of CreativeField's storytelling method: a Claude/Codex skill now, and later the Film Studio's prompt system. Its principle: a fixed narrative intent, variable causal paths, persistent consequences and validated cinematic execution.

| File | What it is |
|---|---|
| `SKILL.md` | The skill: seven steps from brief to render prompts |
| `references/methodology.md` | The canonical methodology v1.0 (hierarchy, story bible, three-path variation, micro-beats, direction, state and QA, prompts, roles, style, engagement and tempo, hold time) |
| `references/examples.md` | Bicycle example (three routes, then question ledger and tempo plan) and counterexamples |
| `references/engagement-tempo.md` | The craft behind methodology section J: what twenty widely read or watched storytellers share, tempo gears and levers, worksheets, sources |
| `references/roles.md` | Briefs for the author, the independent reviewer and acceptance (go or no-go), and the repair loop |
| `references/director-styles.md` | 17 style profiles "in the manner of" (camera, composition, light, editing, sound), applied only to the how |
| `references/integration.md` | Proposed app pipeline (PLAN, VARIANTS, EXPAND, DIRECT, AUDIT, RENDER), state, render gate, editor UX |
| `references/drehbuch-template.de.md` | The German source template |
| `references/hold-time.md` | The dramaturgy, research and tools behind methodology section K: how long a moment stays on screen, hold intents, labels, review prompts, app fields |
| `tools/select_route.py` | Seeded softmax selection between passing routes (tests: `tools/test_select.py`) |
| `tools/hold_time.py` | Turns hold intent, weight and pressure into seconds above a legibility floor, spends the runtime on the heaviest moments, and checks the sequence (tests: `tools/test_hold.py`) |

**Download.** `node scripts/narrative-engine/package.mjs` packs the skill into `public/downloads/cinematic-narrative-engine.zip`, which the app offers in the Guide (Download). A test fails when the ZIP is older than the skill, so run it after every change here.

**The app uses the same rules** in compact form: `STORY_LAYER` and `GENERATION_PITFALLS` in `server/cinematography.ts` (storyboard planner, video prompt assistant), word for word in the Film Studio writer `scripts/h3-editor-cf/editor/cf-craft.js` (kept equal by `scripts/h3-editor-cf/test-cf-craft.mjs`). When a rule here changes what a planner or a prompt should do, change those too.

**Install the skill** for Claude and Codex with `node scripts/narrative-engine/install.mjs`. It copies this folder to `~/.claude/skills/cinematic-narrative-engine` and `~/.codex/skills/cinematic-narrative-engine`. Edit the files here, never the copies.

**Not built yet**: the stage prompts and JSON schemas that `integration.md` names, and the Film Studio beat board. Until then, the method runs as a skill and its results are written by hand into the Film Studio's shot fields.

## Credits

The method was assembled with ChatGPT for the user in November 2026 from these sources:

- Blake Snyder, *Save the Cat!* (beat sheet)
- Dan Harmon, Story Circle
- Trey Parker and Matt Stone, the "but / therefore" rule
- Dwight V. Swain, Scene and Sequel (*Techniques of the Selling Writer*)
- Syd Field, three-act structure (*Screenplay*)
- Frank Daniel and Paul Gulino, the Sequence Approach
- Steven D. Katz, *Film Directing: Shot by Shot*
- Walter Murch, *In the Blink of an Eye*
- David Bordwell, Kristin Thompson and Jeff Smith, *Film Art*
- Kevin Yang, Dan Klein, Nanyun Peng and Yuandong Tian, Re3 and DOC (hierarchical story generation, https://storyrl.github.io/)
- John August, on writing scenes and on theme and structure (johnaugust.com)

Section J (engagement and tempo) was added with Claude in November 2026 from the sources listed in `references/engagement-tempo.md`, among them Lee Child on delayed answers, Alfred Hitchcock on suspense and surprise, Brandon Sanderson on promise, progress and payoff, Dan Brown on contract, clock and crucible, Emma Coats's Pixar story rules, James Patterson on chapter economy and Stephen King's *On Writing*.

Section K (hold time) was added with Claude in November 2026 from Walter Murch on the completed thought, Karen Pearlman's *Cutting Rhythms*, Andrei Tarkovsky's time pressure and Robert McKee's turning points, with James Cutting's studies of shot length, scale and clutter, Chen, Cai and Bao on the two- to three-second window, Song, Tang and Hu on perception thresholds, Walter Murch's Rule of Six, and the LLM editing systems VideoAgent, FilMaster and EditDuet (links in `references/hold-time.md`).

The three-path variation, scores, weights, gates, the section J thresholds and the section K formula and constants are proposed engineering design, not validated filmmaking standards.

# Examples and counterexamples

Hand-written illustrations of the method in `methodology.md`. They are not measured benchmarks.

## Example: the boy on the bicycle (one eligible beat, three routes)

**Brief.** A 12-year-old rides home through an old street at dusk. At the end of the street he must find his grandfather's lost pocket watch, which is the story's payoff.

**Invariant of beat B04.**
- Required outcome: the boy holds the watch at the end of the street.
- Function: the discovery (the turn of the short film).
- Audience must see the watch before or as he does, and know that it is the grandfather's. That was set up in B01: the empty watch chain on the kitchen table.
- Locked: the street, the bicycle, his yellow raincoat, dusk.
- Downstream precondition: B05 needs him standing still with the watch in his hand.
- Runtime budget: 4 s.

**Three routes.** Each uses a different mechanism family.

| ID | Family | Trigger, mechanism, discovery | Prerequisites | Side effect | Time |
|---|---|---|---|---|---|
| R1 | Physical circumstance | His front wheel drops into a gap between cobbles. He falls, and from the ground at eye level he sees the watch glinting under a wooden crate. | Uneven cobbles visible in B02. | Grazed palm, which carries into B05. | 4 s |
| R2 | Another character | A ball kicked by two kids rolls under a crate. When he bends to throw it back, his hand finds the watch beside it. | The kids are established in B03. | He now owes the kids a thank-you, which is optional. | 5 s |
| R3 | Sensory clue | He hears a faint ticking in the quiet street, brakes, and follows the sound to the crate. | The quiet street in B03 (sound plan). | None. | 4 s |

**Scores** (0–5, weights 25/20/20/15/10/10).

| ID | Plausible | Character | Payoff | Original | Legible | Efficient | Weighted |
|---|---|---|---|---|---|---|---|
| R1 | 4 | 4 | 4 | 3 | 5 | 5 | 4.05 |
| R2 | 4 | 3 | 3 | 3 | 4 | 3 | 3.35 |
| R3 | 3 | 5 | 5 | 4 | 3 | 5 | 4.15 |

**Hard-reject check.**
- All three keep the outcome, the locked facts and the runtime.
- A fourth idea was rejected: "the watch is already in his pocket". It breaks the required outcome and B01's setup.

**Selection.** In app mode the selection is seeded: `python tools/select_route.py` with the project seed, beat ID and revision. Only the chosen route enters canon. Its side effect is propagated: with R1, B05 shows the grazed palm.

## Example: engagement and tempo on the bicycle film

The same film, planned with methodology section J. The beat durations are illustrative for a 15-second cut.

**Essence.** A boy riding home at dusk has to find his grandfather's lost watch before the street ends.

**Promise.** A quiet, warm short; the opening shot of the empty watch chain asks: will the watch come back?

**Question ledger.**

| ID | Question | Opened | Answered | The answer opens |
|---|---|---|---|---|
| Q1 | What is missing from the chain, and will it come back? | B01 | B04 | Q3 |
| Q2 | Will he notice the watch before he rides past it? | B04, first shot | B04, last shot | none |
| Q3 | What does he do now that he holds it? | B04 | B05 | none (closing image) |

Q1 stays open across the whole ride, so B02 and B03 can be calm without going slack.

**Knowledge mode.** B04 is suspense: one shot shows the watch glinting under the crate before the boy has seen it. The audience then waits for him to find it. Planned as a surprise, the same beat would be over in the moment he picks it up.

**Tempo plan.**

| Beat | Content | Gear | Target |
|---|---|---|---|
| B01 | Kitchen table, the empty chain | pause | 3 s |
| B02 | He rides off over the cobbles | summary | 2 s |
| B03 | The quiet street, the kids | scene | 3 s |
| B04 | The discovery | stretch | 4 s |
| B05 | He stands still with the watch | pause | 3 s |

The discovery takes about two seconds of story time and gets the most screen time, within B04's 4 s budget. No two neighbouring beats share a gear. The pause in B05 sits directly after the strongest beat.

**Planting.** The chain (B01) is the plant. A glance at his wrist or pocket in B03 is the reminder. B04 pays off. With route R1 the uneven cobbles are planted in B02 inside ordinary riding, so the fall is fair.

**Trim pass.** A shot of him closing the kitchen door and one of him mounting the bicycle repeat what B02's first frame already shows. Both go. The chain shot stays: it is a plant.

## Example: hold times on the bicycle film

Seven shots, each generated as a 5-second clip. Uncut that is 35 seconds in which the ride weighs as much as the discovery. Read dramatically first:

| Shot | What happens | What changes, whose moment | Intent | Weight | Pressure |
|---|---|---|---|---|---|
| SH01 | The empty watch chain on the table | The question opens. Nobody's yet: the audience's | build | 1 | 1 |
| SH02 | He rides off over the cobbles | Nothing turns | pass | 0 | |
| SH03 | The quiet street, the kids | Nothing turns | pass | 0 | |
| SH04 | The watch glints under the crate | The audience learns what he does not know | deny | 1 | |
| SH05 | He brakes, looks, bends down | Will he see it? The turn is one shot away | build | 2 | 2 |
| SH06 | His fingers close on the watch | The turn of the film | land | 3 | |
| SH07 | He stands still, looking at it | He takes in what he holds. His moment | breathe | 3 | |

Then `python tools/hold_time.py shots.json --runtime 15 --fit`:

| Shot | Floor | Hold | Where the cut falls |
|---|---|---|---|
| SH01 | 1.0 s | 2.1 s | after the eye has asked what belongs on the chain |
| SH02 | 2.4 s | 2.4 s | as soon as the ride is read |
| SH03 | 2.0 s | 2.0 s | as soon as the street is read |
| SH04 | 1.0 s | 1.0 s | on the glint, before anyone reaches for it |
| SH05 | 1.6 s | 3.3 s | late: the waiting is the point |
| SH06 | 0.8 s | 1.1 s | the instant the fingers close |
| SH07 | 1.0 s | 3.1 s | after his breath out |

The holds add up to 15 seconds and no clip is shown in full. Three of the seven shots take almost nine of those seconds: the opening question, the wait before the discovery and the breath after it. The discovery itself is the second-shortest shot, a punctuation mark between a long wait and a long breath. SH04 is cut early on purpose, so the audience carries what it knows into SH05. For SH05 and SH07 the prompts must ask for the performance that fills the hold: the look that searches, the stillness, the breath.

## Counterexamples (what the method forbids)

1. **Three events crammed into one beat.** "He falls, a ball hits him, and he hears ticking." The three routes are alternatives; only one becomes canon.
2. **Variation on a locked beat.** Rerolling *who* finds the watch, or giving the boy a different coat. Identities, outcome and locked facts are never randomised.
3. **Cosmetic variation.** "A red ball / a blue ball / a football." These are one mechanism with three colours, not three causal routes.
4. **Coincidence that solves the main conflict.** A stranger simply hands him the watch. Coincidence may start or complicate a conflict; the resolution needs agency or an earned cause.
5. **A missing causal step.** "The chain snaps. Next shot: the chain holds taut." Nothing visible re-hooks it. The first-time viewer cannot rebuild the chain of events, so this is a blocker, not a style choice.
6. **A position jump without an ellipsis cue.** A character is half over the rail in one shot and kneeling at the bow in the next. Either show the move, or mark a clear ellipsis (a cut-away, a sound bridge, the passage of time).
7. **A payoff before its cause.** He shouts "it holds" two shots before the pull that makes it hold. Reorder, or change the line.
8. **A render prompt that invents story.** The plan says "the ferry glides to the quay" and the video prompt adds "a second ship passes". Prompts carry only the approved shot plan.
9. **Emotional details everywhere, or nowhere.** An eye macro on every second shot wears the device out and loses the geography. A decision shown only in a wide shot leaves the audience outside the character. The Last Crossing does it right:
   - the knuckles slip on the chain (SH065);
   - her eyes go down to the deck, then up to the bow (SH067), and the cut goes to the rocks she sees (SH068);
   - her hands wrench the wheel (SH040).
   That is one detail per turning beat, each followed by a wider shot.
10. **A self-approved audit.** "QA: passed" written by the same pass that wrote the plan, with no IDs or evidence. An audit names IDs, severity, evidence, fix and the affected downstream items.
11. **An opening that promises a different film.** The first shots play as a chase thriller and the film ends as a quiet memory piece. The ending has to answer the question the opening raised.
12. **A stretch with nothing to wait for.** Every question is answered in the scene that raises it, so between scenes the viewer has no reason to stay. Keep one question open across the cut.
13. **A bomb nobody was shown.** The crate collapses on him with no earlier shot of it leaning. That is a second of shock. Show the crate leaning first and the same beat holds tension for the whole approach.
14. **One tempo throughout.** Five beats of four seconds each, all in real time. The discovery gets the same weight as the ride. Stretch the turn, compress the travel.
15. **A clock that is set and forgotten.** "Home before dark" is said in B01 and the light never changes again. Return to the clock, here the fading light, or do not set it.
16. **A failure that changes nothing.** He looks under one crate, finds nothing, and looks under the next one in the same way. A failed attempt removes an option or reveals something.
17. **The clip length as the edit.** Seven clips of five seconds, cut end to end. The provider decided the rhythm. Set a hold per shot and trim.
18. **A wide shot cut like a close-up.** A new, busy street held for one second: the viewer never finds the boy in it. Wide, cluttered and new all raise the floor.
19. **Holding a spent shot.** The watch insert stays for four seconds; it was read after one and nothing in the frame is unresolved. Pressure 0 is dead time.
20. **Trimming to the beat through a line.** The cut lands on the downbeat and takes the last two words of the sentence with it. A beat never overrules a floor.
21. **Out point chosen without looking.** The plan says 1.1 seconds, so the clip is cut at 1.1, a moment before the fingers close. A land is cut on the completed gesture in the footage, not on the number.
22. **Every shot gets the same share.** Fifteen seconds, seven shots, about two seconds each. The ride and the discovery weigh the same and the film has no centre. Connective shots get their floor; the rest goes to the heaviest moments.
23. **The turn with no room.** He grabs the watch and the film cuts straight to the end title. The audience was told what happened and given no time to feel it. Breathe after the turn.
24. **Breathing on the wrong thing.** A three-second hold on the two kids with the ball. Duration says "this matters", and the audience waits for a payoff that never comes.
25. **Holding the punctuation.** The fingers close on the watch and the shot stays for three more seconds on the closed hand. The beat is a full stop. Land it, then breathe on his face.
26. **A wait with nothing to wait for.** The long hold on him braking comes before the audience has seen the watch. Without the glint in SH04 the same four seconds are empty. A build needs a question or a shown threat.

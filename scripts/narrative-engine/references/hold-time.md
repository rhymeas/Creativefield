# Hold time: the dramaturgy, research and tools behind methodology section K

Background for section K of `methodology.md`: how long a moment should stay on screen, decided from the drama and supported by a machine. Compiled in November 2026 from the sources at the end. The principles are editing craft and published research; the five intents, the labels, the formula and the constants are proposed defaults for this project, not validated standards.

## The problem

A video model returns clips of a fixed length, often five seconds. Cut together untrimmed, every moment weighs the same and the film has no centre. How long each one stays is not a technical question. Editors asked how they know when to cut tend to answer that they just know. What follows is that knowledge made explicit enough for a language model to apply and a reviewer to check.

## What editors and dramaturges say

| Principle | Source | What it means for a hold |
|---|---|---|
| A cut ends one idea and starts another. People blink where a thought completes, and good cut points fall there | Walter Murch, *In the Blink of an Eye* | The natural out point is the completed thought, not a number of seconds |
| Rhythm exists to shape cycles of tension and release, through timing, pacing and trajectory phrasing | Karen Pearlman, *Cutting Rhythms* | A hold either raises tension or releases it; decide which |
| Rhythm is not the length of the pieces but the pressure of time running through them | Andrei Tarkovsky, *Sculpting in Time* | A shot with something unresolved in it can be long; one without goes dead |
| A scene turns a value at stake in a character's life; a beat is an exchange of action and reaction; the turning point is where expectation and result split | Robert McKee, *Story* | Find the turn. Time belongs before it and after it |
| Stretch the waiting to breaking point, then release fast | Sergio Leone's duels and openings | Anticipation is long, the event is short |
| Give the audience time to absorb a moment, and leave before the shot lingers | Editing craft | After a strong beat, breathe before the next line or action |
| A held shot on a beat that needs punctuation deflates it; fast cutting through a moment that needs duration breaks it | Editing craft | Mismatch between intent and hold is the main failure |
| Emotion outranks story, story outranks rhythm, and all three outrank continuity | Murch's Rule of Six | When the criteria conflict, feel first |

Two further points are craft knowledge without a single source. Audiences read duration as importance, so a long hold on something minor is a false promise. And the hold belongs to the character who is changing, who is often the listener.

## Reading a moment

Ask of each shot, in its place in the story:

1. What changes here? (value, knowledge, relationship, decision; or nothing)
2. Whose moment is it?
3. Where is the turn: ahead, inside this shot, or just past?
4. What does the audience want now: to know, to dread, to feel, to move on?
5. What should the cut do: release, carry over, deny, punctuate?

| Intent | The turn is | Hold | Cut | Typical moments |
|---|---|---|---|---|
| `pass` | nowhere near | as short as it reads | when it has been read | travel, routine, geography, connective action |
| `land` | in this shot | short | on the completed thought | a discovery, a line that hits, a gesture, a punchline |
| `build` | ahead, and the audience is waiting | long, while pressure lasts | late, just before or into the event | the approach, the hand over the door handle, the look before the answer |
| `breathe` | just past | long enough to feel | after the reaction has settled | the face after the news, the empty room, the closing image |
| `deny` | here, but withheld | cut short | before the thought or action completes | cliffhanger, cutting away from the reaction, the interrupted line |

Rules that follow:

- A build needs an open question or a shown threat, or it is only a long shot.
- A breath needs something to breathe after. Two in a row cancel each other.
- A land is a full stop. Land on the gesture, then breathe on the face in the next shot.
- A deny opens a debt. Enter it in the question ledger.
- The heaviest moment of a sequence needs room: a build before it, a breath on or after it, or both.
- Subtext earns time. When what is said and what is meant differ, stay on the face. When they are the same, cut.
- The same shot changes intent with its position. Decide intents in sequence, never in isolation.

Genre sets the register. Comedy lands on the punchline or holds a deadpan one beat too long. Horror builds past comfort and denies the release. Action passes and lands. Melodrama breathes. A style profile built on long takes turns chains of shots into one continuous build.

## Labels for the model

| Label | Values | Question it answers |
|---|---|---|
| `change` | one line | What changes in this shot? |
| `whose` | character or audience | Whose moment is it? |
| `intent` | pass, land, build, breathe, deny | What is the hold for? |
| `weight` | 0 to 3 | How much does this moment matter to the story? 3 is the turn of the film |
| `pressure` | 0 to 3 | How much is unresolved inside the frame while it is held? |
| `completes` | one event | What completes at the cut: the look lands, the line ends, the breath goes out |

Technical labels for the floor: `size` (ecu to els), `clutter`, `novelty`, `words`, `text_words`, `action_s`, `gear`, `gen_s`.

## From labels to seconds (`tools/hold_time.py`)

- **Floor** (legibility guard) = the largest of reading time, speech, on-screen text, visible action and 0.8 s. Reading time = base for the shot size (1.0 s for an extreme close-up up to 3.5 s for an extreme wide) × clutter (0.85, 1.0, 1.25) × novelty (1.0, 0.8, 0.6).
- **Dramatic tail** added on top: pass 0; deny 0; land 0.3 s; build 0.4 s + 0.6 s per point of pressure; breathe 0.5 s + 0.5 s per point of weight.
- **Target** = floor + tail. **Ceiling** = the larger of target × 1.4 and target + 0.5 s.
- **`--fit`** spends or recovers the difference to the runtime only in the build and breathe tails, in proportion to weight. Passes, lands and denies are not stretched, and nothing goes below its floor.
- Against the clip: trim, retain or extend.
- Warnings: false emphasis (lingering on weight 0), dead time (a build at pressure 0), double pause, no room around the heaviest moment, uniform holds, four equal holds in a row, runtime missed.

## Prompts

Dramaturgical labelling (author, whole sequence at once):

```
Here is the sequence with its beats and shots. For each shot answer, in one line each:
what changes; whose moment it is; where the turn of the scene lies relative to this shot
(ahead, here, just past, far); what the audience wants at this point (know, dread, feel,
move on). Then assign intent (pass, land, build, breathe, deny), weight 0-3, pressure 0-3,
and what completes at the cut. Assign in sequence, not shot by shot: at most one weight 3
per sequence, no two breathes in a row, every build needs a question the audience already
has, every deny needs a later payoff (name it).
```

Hold review (reviewer, plan or rough cut, without the labels):

```
You are seeing this for the first time. From the cut alone:
1. Which moment did the film treat as most important? Which did you feel most?
2. Where did you want to stay longer and were cut away? Where did you want to leave and were held?
3. Name every cut at which nothing had finished, and every shot that stayed after it was over.
Do not propose new shots. Do not explain the story.
```

Clip trimming (one clip, with its plan line):

```
Plan: <what happens, intent, what completes at the cut, target hold>. Watch the clip.
Return: the time the thought or action completes; whether the waiting or the aftermath is
alive on screen (something still moving, looking, deciding) and until when; where the image
goes dead or breaks. Then in and out for this intent. If the moment never happens in the
clip, say so instead of choosing an out point.
```

## Fields for the app

Per shot, next to the existing duration: `gen_s`, `hold_s`, `in_s`, `out_s`, `hold_intent`, `weight`, `pressure`, `completes` and `edit_op` (trim, retain, accelerate, extend). Runtime and timeline use `hold_s`. The render gate should not require `hold_s` to equal `gen_s`.

## The technical guard: what perception research adds

- Close-ups are shorter than wide shots across 24 films and about 31,000 shots, and clutter lengthens wide shots further (Cutting and Armstrong 2016). Reading time grows with shot size and clutter.
- Viewers needed about three seconds per shot to grasp the main content of unfamiliar clips (Song, Tang and Hu 2023).
- Shot lengths are log-normal with modes at two to three seconds (Chen, Cai and Bao 2021). Uniform holds are the unnatural case.
- Shots lengthen in the setup, shorten with rising motion into the climax and lengthen at its end (Cutting 2016).

These set the floor. They do not say how long a moment deserves.

## How automatic editors are built

VideoAgent separates a shot-length agent from a vision agent that picks in and out points for a given target. FilMaster shows the rough cut to a model playing a first-time audience, which only flags problems, and lets an editor model trim, accelerate or retain. EditDuet pairs an editor with a critic. None publishes a dramaturgical rule for length; the intents above are this project's proposal for that gap.

## Sources

- Walter Murch on blinks and the completed thought: https://musicbed.com/blog/?p=937 and https://www.provideocoalition.com/aotc-murch-bcpc/amp/
- Murch's Rule of Six: https://nofilmschool.com/2016/11/6-rules-good-cutting-according-oscar-winning-editor-walter-murch
- Karen Pearlman, *Cutting Rhythms* (3rd ed., 2025): https://www.oreilly.com/library/view/cutting-rhythms-3rd/9781040351369/xhtml/Preface.xhtml
- Andrei Tarkovsky, *Sculpting in Time*, on time pressure: https://en.wikipedia.org/wiki/Sculpting_in_Time
- Robert McKee on scenes that turn: https://mckeestory.com/do-your-scenes-turn/
- Leone's stretched time: https://scrapsfromtheloft.com/comedy/closing-arias-operatic-montage-in-the-closing-sequences-of-the-trilogies-of-coppola-and-leone/ and https://nofilmschool.com/once-upon-a-time-west-opening-scene
- Giving the audience time to absorb a moment: https://www.avid.com/resource-center/film-editing-the-importance-of-rhythm-and-pace
- Hold and cut mismatch: https://invideo.io/faq/how-do-long-takes-and-cuts-affect-viewers-differently/
- "You just know" (*Avid Editing*): https://oreilly.com/library/view/avid-editing-6th/9781317396987/xhtml/Ch03.xhtml
- Cutting and Armstrong 2016: https://link.springer.com/article/10.3758/s13414-015-1003-5
- Cutting 2016, "The evolution of pace in popular movies": https://link.springer.com/10.1186/s41235-016-0029-0
- Chen, Cai and Bao 2021: https://epub.ub.uni-muenchen.de/74376/1/pchj.384.pdf
- Song, Tang and Hu 2023: https://geodesic.mathdoc.fr/item/CSIS_2023_20_2_a16
- VideoAgent: https://arxiv.org/pdf/2606.23327 · FilMaster: https://arxiv.org/html/2506.18899v1 · EditDuet: https://arxiv.org/pdf/2509.10761

VideoAgent, FilMaster and the Chen paper were opened; the others were read as abstracts or search excerpts, and the books through publishers' summaries and interviews, not in full.

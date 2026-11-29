# CreativeField integration guide

## Architecture
The LLM proposes; the application owns canon, validation, random selection and render permission. The prompts are provider-neutral. Implement an adapter per LLM/provider; use native structured outputs where supported, otherwise parse strict JSON and validate locally. This package does not modify the CreativeField repository or call a model.

Recommended pipeline:
`PLAN → user approval (optional/configurable) → per beat: VARIANTS → select → EXPAND → commit state → DIRECT per scene → AUDIT → repair/re-audit → RENDER → actual-media QC → timeline export`.

Keep one source of truth: `prompts/core.md` (identical to skill methodology). `prompts/stages.md` contains task-level prompts; load only the matching section. JSON schema is authoritative for shape. Semantic checks still require application logic and/or a separate model pass. For long films work one sequence/scene at a time using relevant bible facts, a global event/state ledger and adjacent scene context. Never compress away critical facts.

## State persistence and transactions
- Save the brief and locked facts, revisions, outline, candidates, selected route, canonical state snapshots/deltas, shot plan and audit. Use stable project/scene/beat/micro-beat/shot IDs; keep edit timing distinct from world time. Save language and provider settings. IDs must be unique per project. State keys use canonical strings; do not permit untracked changes to locked keys. Application owns the map and verifies before/after values; model output does not directly overwrite project state.
- For each beat use its entry snapshot, not the global state from the end of the film. Commit with optimistic revision check. If a selected route changes, replay from its entry snapshot, invalidate affected downstream beats, shots, audits and render prompts. Keep unaffected assets reusable where safe. Do not overwrite already generated footage on reroll.
- Save candidate list, scores, selection settings, seed, chosen ID, model/version and prompt/version. Use a stable seed per beat derived from project seed plus beat ID and variation revision. A seed makes selection reproducible from the same candidates; it does not make model-generated candidates deterministic.
- Gate render by project revision and shot-plan digest; store approved revision and audit verdict. An audit from an earlier revision must never unlock the new one. A passing schema alone cannot unlock GPU jobs. If provider or asset is missing, block rendering. Inspect actual clips before final timeline approval.

## Editor UX recommendation
Three layers in the existing film/video editor: (1) story and beat board with locked invariant and optional three routes, (2) scene/shot timeline with state inspector and cut reasons, (3) validation panel with blockers and repair. Expose `Narrative variation` 0–100, seed, reroll this beat, lock route, choose manually, and compare alternatives. Set default to 40 (proposed, not benchmarked). The slider controls selection diversity only; do not use it as a proxy for LLM temperature. Hide development alternatives from the final script. Simple isolated clip generation should bypass full story planning unless user asks for narrative continuity.

## Sampling algorithm
Filter out candidates with rejection reasons, score each valid candidate using weights from core; at 0 select highest (stable ID tie-break). At higher variation use softmax of quality score / temperature where temperature = 0.15 + 2.85*(variation/100), then seeded weighted draw. At 100 all valid candidates still favor quality; invalid candidates always get probability zero. The reference Python implementation illustrates the algorithm. Manual selection is allowed only for passing routes unless explicitly revised and revalidated.

## Quick tests (Python 3, jsonschema dependency for schema checks)
From `creativefield/`: `python tools/check.py`. It validates example objects and checks candidate count, selection, state replay, coverage/timeline and audit digest. The reference checker is intentionally small; semantic plausibility, world/knowledge logic, revision storage, provider feasibility and actual clip QA need integration and human/model review. No external APIs are called.

## Acceptance criteria
1. Every meaningful unlocked beat can propose 3 genuinely different paths; invalid paths cannot be selected.
2. Only one route enters canon; reroll doesn't modify locked facts or silently discard consequences.
3. Essential actions/knowledge changes have visible/audible evidence and compatible state deltas.
4. No timeline gaps/overlap unless explicitly supported by a richer edit model; v1 uses contiguous simple shots.
5. Any blocker or stale audit prevents generation; repaired plan must be rechecked.
6. A first-time viewer can reconstruct the intended causal chain; intentional ambiguity/ellipsis is documented.
7. Actual clips are separately checked; a planned pass is not evidence of media consistency.

The included bicycle example is illustrative and hand-authored, not a measured LLM benchmark. Integration paths, database fields, UI defaults and scoring weights are proposed, not inspected against the live repository.

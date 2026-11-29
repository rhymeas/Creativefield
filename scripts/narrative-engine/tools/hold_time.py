"""Hold time for the Cinematic Narrative Engine (references/methodology.md section K).

A generated clip is raw material; the hold is how long the shot stays in the edit.
The hold is a dramatic decision: the LLM reads each shot in its story and labels its
intent, weight and pressure; this turns the labels into seconds, spends the runtime where
the drama is, and checks the sequence. The technical floor only guards legibility.
All constants are proposed defaults (references/hold-time.md), not measured standards.

    python tools/hold_time.py shots.json [--runtime 15] [--fit] [--bpm 96] [--handle 0.25]

shots.json: [{"id": "SH05", "intent": "build", "weight": 2, "pressure": 2,
              "size": "ms", "clutter": "med", "novelty": "changed",
              "words": 0, "text_words": 0, "action_s": 1.5, "gear": "stretch", "gen_s": 5}, ...]
intent: pass (connective) | land (cut on the completed thought) | build (hold before the
        event) | breathe (hold after the turn) | deny (cut before completion, pay off later)
weight: 0-3, how much this moment matters to the story | pressure: 0-3, how much is
        unresolved inside the frame while it is held
size: ecu cu mcu ms mls ls els | clutter: low med high | novelty: new changed repeat
gear: stretch scene summary ellipsis pause | gen_s: length of the generated clip
--fit spends or recovers the difference to the runtime in the build and breathe tails only.
"""
import argparse
import json
import statistics
import sys

READ = {"ecu": 1.0, "cu": 1.2, "mcu": 1.5, "ms": 2.0, "mls": 2.5, "ls": 3.0, "els": 3.5}
CLUTTER = {"low": 0.85, "med": 1.0, "high": 1.25}
NOVELTY = {"new": 1.0, "changed": 0.8, "repeat": 0.6}
GEARS = ("stretch", "scene", "summary", "ellipsis", "pause")
WORDS_PER_S = 2.5      # performed dialogue
TEXT_WORDS_PER_S = 3.0  # on-screen text, plus one second to find it
MIN_HOLD = 0.8
INTENTS = ("pass", "land", "build", "breathe", "deny")
LAND_TAIL = 0.3         # one beat for the thought to complete
BUILD_TAIL = (0.4, 0.6)    # base, plus per point of pressure
BREATHE_TAIL = (0.5, 0.5)  # base, plus per point of weight
COMPRESS = 0.8          # summary and ellipsis shorten reading time only


def hold(shot, handle=0.25):
    for key, table in (("size", READ), ("clutter", CLUTTER), ("novelty", NOVELTY)):
        if shot.get(key, "med" if key == "clutter" else None) not in table:
            raise ValueError(f"{shot.get('id')}: {key} must be one of {sorted(table)}")
    gear = shot.get("gear", "scene")
    if gear not in GEARS:
        raise ValueError(f"{shot.get('id')}: gear must be one of {GEARS}")
    weight = max(0, min(3, int(shot.get("weight", 0))))
    pressure = max(0, min(3, int(shot.get("pressure", 0))))
    intent = shot.get("intent") or ("breathe" if gear == "pause" else "land" if weight else "pass")
    if intent not in INTENTS:
        raise ValueError(f"{shot.get('id')}: intent must be one of {INTENTS}")

    read = READ[shot["size"]] * CLUTTER[shot.get("clutter", "med")] * NOVELTY[shot["novelty"]]
    if gear in ("summary", "ellipsis"):
        read *= COMPRESS
    words, text_words = shot.get("words", 0), shot.get("text_words", 0)
    needs = {
        "read": read,
        "speech": words / WORDS_PER_S + 0.3 if words else 0.0,
        "text": text_words / TEXT_WORDS_PER_S + 1.0 if text_words else 0.0,
        "action": float(shot.get("action_s", 0)),
        "minimum": MIN_HOLD,
    }
    driver = max(needs, key=needs.get)
    floor = needs[driver]
    tail = {"pass": 0.0, "deny": 0.0, "land": LAND_TAIL,
            "build": BUILD_TAIL[0] + BUILD_TAIL[1] * pressure,
            "breathe": BREATHE_TAIL[0] + BREATHE_TAIL[1] * weight}[intent]
    target = floor + tail
    ceiling = max(target * 1.4, target + 0.5)

    out = {"id": shot.get("id"), "intent": intent, "weight": weight, "pressure": pressure,
           "driver": driver, "floor": round(floor, 2),
           "target": round(target, 2), "ceiling": round(ceiling, 2)}
    if intent == "deny":
        out["note"] = "cut before the out-cue completes; the withheld answer needs a later payoff"
    gen = shot.get("gen_s")
    if gen is not None:
        usable = gen - 2 * handle
        out["usable"] = round(usable, 2)
        if floor > usable:
            out["edit"] = "extend"   # split, chain or cover: the clip cannot carry the shot
        elif target > usable:
            out["target"] = round(usable, 2)
            out["edit"] = "retain"
            out["note"] = "tail shortened to fit the clip"
        elif usable - target <= 0.25:
            out["edit"] = "retain"
        else:
            out["edit"] = "trim"
    return out


def snap(result, bpm):
    """Move the target to a whole number of beats if that stays inside floor, ceiling and clip."""
    beat = 60.0 / bpm
    limit = min(result["ceiling"], result.get("usable", result["ceiling"]))
    n = max(1, round(result["target"] / beat))
    for k in (n, n + 1, n - 1):
        t = k * beat
        if k >= 1 and result["floor"] <= t <= limit:
            result["target"], result["beats"] = round(t, 2), k
            return result
    result["beats"] = None
    return result


def fit(results, runtime):
    """Spend or recover the difference to the runtime in build and breathe tails, by weight."""
    flex = [r for r in results if r["intent"] in ("build", "breathe") and r.get("edit") != "extend"]
    for _ in range(4):
        gap = runtime - sum(r["target"] for r in results)
        room = {id(r): (min(r["ceiling"], r.get("usable", r["ceiling"])) - r["target"]) if gap > 0
                else (r["target"] - r["floor"]) for r in flex}
        share = {k: v for k, v in ((id(r), (r["weight"] + 1) if room[id(r)] > 0.01 else 0) for r in flex)}
        total = sum(share.values())
        if abs(gap) < 0.05 or not total:
            break
        for r in flex:
            step = gap * share[id(r)] / total
            step = max(-room[id(r)], min(room[id(r)], step)) if gap < 0 else min(room[id(r)], step)
            r["target"] = round(r["target"] + step, 2)
    return results


def dramaturgy_warnings(results):
    out = []
    for i, r in enumerate(results):
        if r["intent"] in ("build", "breathe") and r["weight"] == 0:
            out.append(f"false emphasis: {r['id']} lingers ({r['intent']}) on a moment of weight 0")
        if r["intent"] == "build" and r["pressure"] == 0:
            out.append(f"dead time: {r['id']} is held before an event with nothing unresolved in the frame")
        if i and r["intent"] == "breathe" and results[i - 1]["intent"] == "breathe":
            out.append(f"double pause: {results[i - 1]['id']} and {r['id']} both breathe; the second one deflates")
    if results:
        top = max(r["weight"] for r in results)
        if top >= 2:
            for i, r in enumerate(results):
                if r["weight"] == top:
                    near = results[max(0, i - 1):i + 2]
                    if not any(n["intent"] in ("build", "breathe") for n in near):
                        out.append(f"no room: the heaviest moment {r['id']} has no build before it and no breath on or after it")
    return out


def plan(shots, runtime=None, bpm=None, handle=0.25, fit_runtime=False):
    results = [hold(s, handle) for s in shots]
    if fit_runtime and runtime is not None:
        results = fit(results, runtime)
    if bpm:
        results = [r if r.get("edit") == "extend" else snap(r, bpm) for r in results]
    targets = [r["target"] for r in results]
    total = round(sum(targets), 2)
    warnings = dramaturgy_warnings(results)
    if len(targets) >= 4:
        mean = statistics.mean(targets)
        if mean and statistics.pstdev(targets) / mean < 0.25:
            warnings.append("uniform: holds barely vary; films mix many short shots with few long ones")
    run = 1
    for i in range(1, len(targets)):
        same = abs(targets[i] - targets[i - 1]) <= 0.15 * max(targets[i], targets[i - 1])
        run = run + 1 if same else 1
        if run == 4:
            warnings.append(f"run: four holds of about the same length ending at {results[i]['id']}")
    for r in results:
        if r.get("edit") == "extend":
            warnings.append(f"extend: {r['id']} needs {r['floor']} s but the clip offers {r['usable']} s")
    report = {"shots": results, "total": total, "warnings": warnings}
    if runtime is not None:
        report["runtime"] = runtime
        report["delta"] = round(total - runtime, 2)
        if abs(report["delta"]) > 0.05 * runtime:
            warnings.append(f"runtime: holds sum to {total} s against a budget of {runtime} s")
    return report


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("shots")
    ap.add_argument("--runtime", type=float)
    ap.add_argument("--fit", action="store_true")
    ap.add_argument("--bpm", type=float)
    ap.add_argument("--handle", type=float, default=0.25)
    a = ap.parse_args(argv)
    with open(a.shots, encoding="utf-8") as f:
        shots = json.load(f)
    print(json.dumps(plan(shots, a.runtime, a.bpm, a.handle, a.fit), indent=2))


if __name__ == "__main__":
    sys.exit(main())

"""Seeded route selection for the Cinematic Narrative Engine (references/integration.md, "Sampling algorithm").

The LLM proposes routes and scores; this picks one reproducibly. Rejected routes never win.
Variation 0 takes the best (stable ID tie-break); higher variation softens the choice by
softmax(score / T) with T = 0.15 + 2.85 * variation / 100 and a draw seeded from
project seed + beat ID + revision. The variation controls selection diversity only.

    python tools/select_route.py routes.json --seed 1234 --beat B04 --revision 1 [--variation 40]

routes.json: [{"id": "R1", "scores": {"plausible": 4, ...}, "reject": null}, ...]
"""
import argparse
import hashlib
import json
import math
import random
import sys

WEIGHTS = {"plausible": 0.25, "character": 0.20, "payoff": 0.20,
           "original": 0.15, "legible": 0.10, "efficient": 0.10}


def quality(route):
    s = route["scores"]
    missing = [k for k in WEIGHTS if k not in s]
    if missing:
        raise ValueError(f"{route['id']}: missing scores {missing}")
    return sum(WEIGHTS[k] * float(s[k]) for k in WEIGHTS)


def temperature(variation):
    return 0.15 + 2.85 * (max(0, min(100, variation)) / 100)


def beat_seed(seed, beat, revision):
    return int(hashlib.sha256(f"{seed}|{beat}|{revision}".encode()).hexdigest()[:16], 16)


def select(routes, seed, beat, revision, variation=40):
    valid = sorted((r for r in routes if not r.get("reject")), key=lambda r: r["id"])
    if not valid:
        return {"blocked": True, "reason": "no passing route", "chosen": None, "odds": {}}
    q = {r["id"]: quality(r) for r in valid}
    if variation <= 0:
        best = max(valid, key=lambda r: (q[r["id"]], [-ord(c) for c in r["id"]]))
        return {"blocked": False, "chosen": best["id"], "quality": q,
                "odds": {r["id"]: float(r is best) for r in valid}}
    t = temperature(variation)
    top = max(q.values())
    w = {k: math.exp((v - top) / t) for k, v in q.items()}
    total = sum(w.values())
    odds = {k: v / total for k, v in w.items()}
    draw = random.Random(beat_seed(seed, beat, revision)).random()
    acc = 0.0
    chosen = valid[-1]["id"]
    for r in valid:
        acc += odds[r["id"]]
        if draw < acc:
            chosen = r["id"]
            break
    return {"blocked": False, "chosen": chosen, "quality": q, "odds": odds,
            "temperature": t, "draw": draw}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("routes")
    ap.add_argument("--seed", required=True)
    ap.add_argument("--beat", required=True)
    ap.add_argument("--revision", default="1")
    ap.add_argument("--variation", type=float, default=40)
    a = ap.parse_args(argv)
    with open(a.routes, encoding="utf-8") as f:
        routes = json.load(f)
    print(json.dumps(select(routes, a.seed, a.beat, a.revision, a.variation), indent=2))


if __name__ == "__main__":
    sys.exit(main())

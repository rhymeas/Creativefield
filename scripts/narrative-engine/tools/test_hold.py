"""Tests for hold_time.py. Run: python tools/test_hold.py (or pytest tools/test_hold.py)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hold_time import hold, plan, snap  # noqa: E402


def shot(**kw):
    base = {"id": "S", "size": "ms", "clutter": "med", "novelty": "new", "gen_s": 5}
    base.update(kw)
    return base


def test_closer_and_cleaner_reads_faster():
    wide = hold(shot(size="ls", clutter="high"))
    close = hold(shot(size="cu", clutter="low"))
    assert close["floor"] < wide["floor"]
    assert 2.0 <= wide["floor"] - close["floor"] <= 3.5


def test_repeat_setup_is_shorter():
    assert hold(shot(novelty="repeat"))["floor"] < hold(shot(novelty="new"))["floor"]


def test_speech_and_action_set_the_floor():
    line = hold(shot(size="cu", words=10, gen_s=8))
    assert line["driver"] == "speech" and line["floor"] == 4.3
    act = hold(shot(size="cu", action_s=3))
    assert act["driver"] == "action" and act["floor"] == 3.0


def test_summary_never_cuts_speech():
    assert hold(shot(size="cu", words=10, gear="summary"))["floor"] == 4.3


def test_intent_sets_the_tail_not_the_floor():
    base = hold(shot(size="cu", intent="pass"))
    assert base["target"] == base["floor"]
    land = hold(shot(size="cu", intent="land", weight=3))
    build = hold(shot(size="cu", intent="build", pressure=2))
    breathe = hold(shot(size="cu", intent="breathe", weight=3))
    deny = hold(shot(size="cu", intent="deny", weight=3))
    assert {land["floor"], build["floor"], breathe["floor"], deny["floor"]} == {base["floor"]}
    assert round(land["target"] - base["target"], 2) == 0.3
    assert round(build["target"] - base["target"], 2) == 1.6
    assert round(breathe["target"] - base["target"], 2) == 2.0
    assert deny["target"] == deny["floor"] and "note" in deny


def test_dramaturgy_warnings():
    seq = [shot(id="A", intent="breathe", weight=0),
           shot(id="B", intent="build", weight=1, pressure=0),
           shot(id="C", intent="breathe", weight=1),
           shot(id="D", intent="breathe", weight=1)]
    kinds = {w.split(":")[0] for w in plan(seq)["warnings"]}
    assert {"false emphasis", "dead time", "double pause"} <= kinds
    flat = [shot(id="A", intent="pass"), shot(id="B", intent="land", weight=3), shot(id="C", intent="pass")]
    assert any(w.startswith("no room") for w in plan(flat)["warnings"])
    roomy = [shot(id="A", intent="build", weight=2, pressure=2), shot(id="B", intent="land", weight=3)]
    assert not any(w.startswith("no room") for w in plan(roomy)["warnings"])


def test_fit_spends_time_on_heavy_moments_only():
    seq = [shot(id="A", intent="pass", size="ls"),
           shot(id="B", intent="build", weight=2, pressure=1, size="ms"),
           shot(id="C", intent="breathe", weight=3, size="cu")]
    before = plan(seq)
    after = plan(seq, runtime=before["total"] + 1.0, fit_runtime=True)
    b, a = before["shots"], after["shots"]
    assert a[0]["target"] == b[0]["target"]
    assert a[2]["target"] - b[2]["target"] > a[1]["target"] - b[1]["target"] > 0
    assert abs(after["delta"]) <= 0.1
    tight = plan(seq, runtime=before["total"] - 1.0, fit_runtime=True)
    assert all(s["target"] >= s["floor"] for s in tight["shots"])
    assert tight["shots"][0]["target"] == b[0]["target"]


def test_a_five_second_clip_is_usually_trimmed():
    assert hold(shot(size="cu", clutter="low"))["edit"] == "trim"


def test_clip_too_short_asks_to_extend():
    r = hold(shot(size="cu", words=15, gen_s=5))
    assert r["edit"] == "extend"


def test_tail_gives_way_before_the_floor():
    r = hold(shot(size="ls", action_s=4.2, intent="breathe", weight=3, gen_s=5))
    assert r["edit"] == "retain" and r["target"] == r["usable"] and "note" in r


def test_snap_stays_between_floor_and_ceiling():
    r = snap(hold(shot(size="ms")), bpm=120)
    assert r["beats"] and r["floor"] <= r["target"] <= r["ceiling"]
    assert round(r["target"] / 0.5, 6) == r["beats"]


def test_uniform_and_runtime_warnings():
    same = [shot(id=f"S{i}") for i in range(5)]
    report = plan(same, runtime=20)
    kinds = {w.split(":")[0] for w in report["warnings"]}
    assert {"uniform", "run", "runtime"} <= kinds


def test_bad_label_is_rejected():
    try:
        hold(shot(size="huge"))
    except ValueError:
        return
    raise AssertionError("expected ValueError")


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)

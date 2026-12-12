"""Warm edges and fill (quick_edit.py,) against a stand-in that speaks quick_edit_serve.py's protocol: a question
while the helper starts is answered None at once (the caller runs its queue), a ready helper answers with the PNG, a
model it lacks is None, and a silent helper is ended (the stall rule)."""
import os, sys, tempfile, textwrap, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import quick_edit

STAND_IN = textwrap.dedent('''
    import json, sys, time
    time.sleep(0.3)
    print("loading models", flush=True)
    print("@@" + json.dumps({"ready": True, "matte": True, "fill": False}), flush=True)
    for line in sys.stdin:
        verb, _, rest = line.rstrip("\\n").partition(" ")
        paths = rest.split(" | ")
        if open(paths[0], "rb").read() == b"hang":
            time.sleep(30)
        open(paths[-1], "wb").write(b"png:" + verb.encode() + b":" + open(paths[0], "rb").read())
        print("@@" + json.dumps({"ok": True}), flush=True)
''')


def helper():
    folder = tempfile.mkdtemp()
    script = os.path.join(folder, "helper.py")
    open(script, "w").write(STAND_IN)
    return quick_edit.QuickEdit(folder, command=[sys.executable, script])


def until_ready(quick):
    for _ in range(100):
        if quick.warm() == "ready":
            return
        time.sleep(0.1)
    raise AssertionError("helper never got ready")


def test_never_waits_for_a_starting_helper_then_answers_warm():
    quick = helper()
    started = time.time()
    assert quick.matte(b"crop") is None
    assert time.time() - started < 0.2
    until_ready(quick)
    assert quick.matte(b"crop") == b"png:matte:crop"
    assert quick.fill(b"picture", b"mask") is None  # this helper has no fill model
    quick._stop("test")


def test_a_silent_helper_is_ended_and_later_replaced():
    quick = helper()
    until_ready(quick)
    quick.job_timeout = 0.5
    assert quick.matte(b"hang") is None
    assert quick.state["process"] is None
    quick.state["tried"] = 0  # past the one-minute gap
    until_ready(quick)
    assert quick.matte(b"again") == b"png:matte:again"
    quick._stop("test")

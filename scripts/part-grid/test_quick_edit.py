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


def until_ready(quick, tries=100):
    for _ in range(tries):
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


FAKE_COMFY = {
    "folder_paths.py": '''
        import os
        folder_names_and_paths = {"background_removal": ([], set()), "inpaint": ([], set())}
        def get_full_path(folder, name):
            return os.path.join(os.path.dirname(__file__), name)
    ''',
    "comfy/__init__.py": "",
    "comfy/model_management.py": '''
        import os, torch
        LOG = os.path.join(os.path.dirname(__file__), "..", "events.log")
        def note(what):
            with open(LOG, "a") as out:
                out.write(what + "\\n")
        def get_torch_device():
            return torch.device("cpu")
        def soft_empty_cache():
            note("empty")
    ''',
    "comfy/bg_removal_model.py": '''
        import torch
        from comfy.model_management import note
        class Matte:
            def encode_image(self, image):
                note("matte")
                return torch.ones(image.shape[:3])
        def load(path):
            return Matte()
    ''',
    "custom_nodes/creativefield-lama-remove/__init__.py": '''
        from comfy.model_management import note
        class Lama:
            def to(self, device):
                return self
        def load_lama(name):
            return Lama()
        def remove(descriptor, image, mask, device):
            note("fill")
            return image
    ''',
}


def test_the_real_helper_returns_each_jobs_working_memory_to_the_card():
    """quick_edit_serve.py keeps its models warm for minutes; the memory a job worked in goes back after every job, also
    after a failed one, or PyTorch keeps it reserved away from the renders."""
    try:
        import torch, numpy, PIL  # noqa: F401,E401  (the helper's own imports; ComfyUI's venv has them)
    except ImportError:
        print("skipped: needs torch, numpy and PIL")
        return
    from concepts import blank_png
    comfy = tempfile.mkdtemp()
    for name, code in FAKE_COMFY.items():
        os.makedirs(os.path.dirname(os.path.join(comfy, name)), exist_ok=True)
        open(os.path.join(comfy, name), "w").write(textwrap.dedent(code))
    serve = os.path.join(os.path.dirname(os.path.abspath(__file__)), "quick_edit_serve.py")
    quick = quick_edit.QuickEdit(comfy, command=[sys.executable, "-s", serve, comfy])
    until_ready(quick, tries=600)
    log = os.path.join(comfy, "events.log")
    assert open(log).read().split() == ["matte", "fill", "empty"]  # the warm-up's memory too
    picture = blank_png(64)
    assert quick.matte(picture).startswith(b"\x89PNG")
    assert quick.fill(picture, picture).startswith(b"\x89PNG")
    assert quick.matte(b"not a picture") is None
    quick._stop("test")
    assert open(log).read().split()[3:] == ["matte", "empty", "fill", "empty", "empty"]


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

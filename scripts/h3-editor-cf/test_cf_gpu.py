"""Who else holds the GPU (cf_gpu.py). Run: python test_cf_gpu.py"""
import asyncio
import datetime
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cf_gpu  # noqa: E402

GB = 1e9
# The readings of 2026-11-28 during a final: the worker 16.25 GB, the desktop 1.09 GB, the Claude app 0.38 GB.
ROWS = [{"pid": 101044, "name": "python.exe", "bytes": 16.25 * GB}, {"pid": 2444, "name": "dwm.exe", "bytes": 1.09 * GB},
        {"pid": 37984, "name": "claude.exe", "bytes": 0.38 * GB}]


def test_the_worker_alone_is_no_warning():
    s = cf_gpu.summary(ROWS, [], 24.0, 17.8, own=101044)
    assert s["ours_gb"] == 16.2 and s["others"] == [] and s["others_gb"] == 0 and not s["warn"]


def test_a_loaded_ollama_model_warns_and_is_named_once():
    rows = ROWS + [{"pid": 108832, "name": "llama-server.exe", "bytes": 14.2 * GB}]
    s = cf_gpu.summary(rows, [{"name": "bonsai:27b", "gb": 14.2}], own=101044)
    assert s["warn"] and s["ollama"][0]["name"] == "bonsai:27b"
    assert not any(r["name"].startswith("llama-server") for r in s["others"])   # its runner is not counted twice


def test_other_programs_warn_from_three_gigabytes():
    small = cf_gpu.summary(ROWS + [{"pid": 5, "name": "chrome.exe", "bytes": 2.0 * GB}], [], own=101044)
    big = cf_gpu.summary(ROWS + [{"pid": 5, "name": "chrome.exe", "bytes": 2.0 * GB}, {"pid": 6, "name": "game.exe", "bytes": 1.5 * GB}], [], own=101044)
    assert not small["warn"] and big["warn"] and big["others"][0]["name"] == "chrome.exe" and big["others_gb"] == 3.5


def test_an_ollama_with_nothing_on_the_gpu_is_quiet():
    assert not cf_gpu.summary(ROWS, [{"name": "tiny", "gb": 0}], own=101044)["warn"]


def test_keep_alive_is_what_was_left():
    now = datetime.datetime(2026, 11, 28, 20, 0, tzinfo=datetime.timezone.utc)
    assert cf_gpu.keep_alive("2026-11-28T13:10:00-07:00", now) == "600s"
    assert cf_gpu.keep_alive("2026-11-28T20:00:20Z", now) == "60s"        # at least a minute
    assert cf_gpu.keep_alive("2318-01-01T00:00:00Z", now) == -1          # kept for good
    assert cf_gpu.keep_alive(None, now) == "5m"


class FakeOllama:
    """Ollama's /api/ps and /api/generate, recording the calls."""
    def __init__(self, loaded):
        self.loaded, self.calls = dict(loaded), []

    def __call__(self, path, body=None, timeout=1.5):
        self.calls.append((path, body))
        if path == "/api/ps":
            return {"models": [{"name": n, "size_vram": 14.2e9, "expires_at": "2318-01-01T00:00:00Z"} for n in self.loaded]}
        if body.get("keep_alive") == 0:
            self.loaded.pop(body["model"], None)
        else:
            self.loaded[body["model"]] = True
        return {}


def test_paused_for_the_renders_and_loaded_again_when_the_queue_is_empty():
    fake, keep = FakeOllama({"bonsai:27b": True}), cf_gpu._ollama
    cf_gpu._ollama, cf_gpu.CHECK_SECONDS = fake, 0.01
    queue = {"busy": True}
    try:
        with tempfile.TemporaryDirectory() as root:
            async def run():
                first = await cf_gpu.before_render(root, lambda: ({"job"} if queue["busy"] else set(), set()))
                second = await cf_gpu.before_render(root, lambda: ({"job"} if queue["busy"] else set(), set()))   # Render all drafts
                assert first == {"unloaded": ["bonsai:27b"]} and second == {} and not fake.loaded
                await asyncio.sleep(0.1)
                assert not fake.loaded and cf_gpu.PAUSED == {"bonsai:27b": -1}   # still rendering: stays paused
                queue["busy"] = False
                for _ in range(100):
                    await asyncio.sleep(0.01)
                    if fake.loaded:
                        break
            asyncio.run(run())
            assert fake.loaded == {"bonsai:27b": True} and cf_gpu.PAUSED == {}
            assert ("/api/generate", {"model": "bonsai:27b", "prompt": "", "keep_alive": -1}) in fake.calls
            cf_gpu.save_settings(root, unload_ollama=False)                   # Keep it loaded
            assert asyncio.run(cf_gpu.before_render(root, lambda: (set(), set()))) == {} and fake.loaded
    finally:
        cf_gpu._ollama, cf_gpu.CHECK_SECONDS = keep, 10


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)

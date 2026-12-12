"""Warm edges and fill for the part grid sidecar: Decompose's matte (BiRefNet) and fill (LaMa) without the queue.

One helper process (quick_edit_serve.py, ComfyUI's Python with PyTorch) keeps both small models loaded; the sidecar
itself stays free of PyTorch. Each answer costs the model's own fraction of a second instead of a 4-5 s queued run.
- Never in the way: a question while the helper is still starting (importing PyTorch and ComfyUI takes 10-30 s) is
  answered None at once, and the caller runs its queued workflow; the helper is ready for the next question.
- Stall rule (AGENTS.md "Nothing stays stuck"): starting may take START_TIMEOUT_S and one job JOB_TIMEOUT_S. A helper
  that takes longer, or that died, is ended, and a later question starts a fresh one (at most once a minute).
- Memory: an idle helper is ended after IDLE_S, which gives its graphics memory (about 1 GB) back to renders.
"""
import logging
import os
import subprocess
import sys
import tempfile
import threading
import time
import uuid

from concepts import parse_answer

IDLE_S = float(os.environ.get("CF_QUICK_EDIT_IDLE_S", "300"))
START_TIMEOUT_S = 120.0
JOB_TIMEOUT_S = 30.0
RESTART_GAP_S = 60.0


class QuickEdit:
    def __init__(self, comfy_dir, command=None):
        self.comfy_dir = comfy_dir
        self.command = command or [sys.executable, "-s", os.path.join(os.path.dirname(os.path.abspath(__file__)), "quick_edit_serve.py"), comfy_dir]
        self.start_timeout, self.job_timeout = START_TIMEOUT_S, JOB_TIMEOUT_S
        self.lock = threading.Lock()  # one job at a time
        self.state = {"process": None, "ready": None, "starting": False, "tried": 0.0, "used": 0.0}
        self.work = tempfile.mkdtemp(prefix="cf-quick-edit-")

    def available(self):
        """Could this machine run it: the LaMa pack or the BiRefNet file is installed."""
        lama = os.path.isfile(os.path.join(self.comfy_dir, "custom_nodes", "creativefield-lama-remove", "__init__.py"))
        birefnet = os.path.isfile(os.path.join(self.comfy_dir, "models", "background_removal", "birefnet.safetensors"))
        return lama or birefnet

    def _stop(self, why):
        process = self.state["process"]
        self.state.update(process=None, ready=None)
        if process is None:
            return
        logging.info("quick edit: helper stopped (%s)", why)
        try:
            process.kill()
            process.wait(timeout=5)
        except Exception:
            pass

    def _read(self, process, timeout):
        result = {}

        def read():
            while True:
                raw = process.stdout.readline()
                if not raw:
                    return
                answer = parse_answer(raw.decode("utf-8", "replace").strip())
                if answer is not None:
                    result["answer"] = answer
                    return

        reader = threading.Thread(target=read, daemon=True)
        reader.start()
        reader.join(timeout)
        return result.get("answer")

    def _start(self):
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            process = subprocess.Popen(self.command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=flags)
        except OSError as error:
            logging.warning("quick edit: helper did not start (%s)", error)
            self.state["starting"] = False
            return
        ready = self._read(process, self.start_timeout)
        with self.lock:
            self.state["starting"] = False
            if not ready or not ready.get("ready"):
                self.state["process"] = process
                self._stop("did not start in %.0f s" % self.start_timeout)
                return
            self.state.update(process=process, ready=ready, used=time.time())
        logging.info("quick edit: helper ready (matte %s, fill %s)", ready.get("matte"), ready.get("fill"))

    def warm(self):
        """Start the helper in the background unless it runs, is starting, or failed under a minute ago."""
        with self.lock:
            process = self.state["process"]
            if process is not None and process.poll() is None:
                return "ready"
            if process is not None:
                self._stop("gone")
            if self.state["starting"] or time.time() - self.state["tried"] < RESTART_GAP_S:
                return "starting"
            self.state.update(starting=True, tried=time.time())
        threading.Thread(target=self._start, daemon=True).start()
        return "starting"

    def _job(self, verb, inputs):
        """The finished PNG's bytes, or None (helper starting, missing the model, or failed)."""
        if self.warm() != "ready":
            return None
        with self.lock:
            process, ready = self.state["process"], self.state["ready"] or {}
            if process is None or process.poll() is not None or not ready.get(verb):
                return None
            self.state["used"] = time.time()
            stem = os.path.join(self.work, uuid.uuid4().hex)
            paths = []
            try:
                for index, data in enumerate(inputs):
                    path = "%s-%d" % (stem, index)
                    with open(path, "wb") as out:
                        out.write(data)
                    paths.append(path)
                out_path = stem + "-out.png"
                try:
                    process.stdin.write(("%s %s\n" % (verb, " | ".join(paths + [out_path]))).encode("utf-8"))
                    process.stdin.flush()
                except (OSError, ValueError):
                    self._stop("gone")
                    return None
                answer = self._read(process, self.job_timeout)
                if answer is None:
                    self._stop("no answer in %.0f s" % self.job_timeout)
                    return None
                if not answer.get("ok"):
                    logging.warning("quick edit: %s failed: %s", verb, answer.get("error"))
                    return None
                with open(out_path, "rb") as result:
                    return result.read()
            finally:
                for path in paths + [stem + "-out.png"]:
                    try:
                        os.remove(path)
                    except OSError:
                        pass
                self.state["used"] = time.time()

    def matte(self, picture):
        return self._job("matte", [picture])

    def fill(self, picture, mask):
        return self._job("fill", [picture, mask])

    def rest_forever(self):
        """Ends an idle helper so its graphics memory goes back to renders."""
        while True:
            time.sleep(10)
            with self.lock:
                if self.state["process"] is not None and time.time() - self.state["used"] > IDLE_S:
                    self._stop("idle %.0f s" % IDLE_S)

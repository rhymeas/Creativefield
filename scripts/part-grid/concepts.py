"""Word search for the part grid sidecar: "wheel", "door", "person" answered as instance masks.

One warm sam3.cpp process (sam3serve, built from scripts/part-grid/sam3serve, MIT) reads a picture once and then
answers each word in about 0.2 s. Quick select, the canvas material drop and Decompose share it: one object layer,
asked in words.
- Files: <comfy>/models/sams/sam3cpp/sam3-q4_0.ggml and, beside it, bin/sam3serve(.exe) with its ggml libraries.
  On Windows its CUDA libraries are the ones PyTorch already ships in this Python (torch/lib).
- Stall rule (AGENTS.md "Nothing stays stuck"): reading a picture may take 60 s and one word 20 s. A helper that
  takes longer, or that died, is ended, and the next question starts a fresh one.
- Memory: an idle helper is ended after IDLE_S, which gives its graphics memory back.
- Missing files: `available()` is False and the sidecar answers 404, so callers keep their queued SAM 3 route.
"""
import base64
import hashlib
import logging
import os
import subprocess
import sys
import tempfile
import threading
import time

IDLE_S = float(os.environ.get("CF_CONCEPTS_IDLE_S", "120"))
ENCODE_TIMEOUT_S = 60.0
WORD_TIMEOUT_S = 20.0
MODEL_NAME = "sam3-q4_0.ggml"


def helper_files(comfy_dir, explicit=""):
    """(program, model) when both exist, else None. CF_SAM3SERVE_DIR names another folder holding both."""
    folder = explicit or os.environ.get("CF_SAM3SERVE_DIR", "") or os.path.join(comfy_dir, "models", "sams", "sam3cpp")
    model = os.path.join(folder, MODEL_NAME)
    program = os.path.join(folder, "bin", "sam3serve.exe" if os.name == "nt" else "sam3serve")
    return (program, model) if os.path.isfile(program) and os.path.isfile(model) else None


def helper_env(program):
    """The helper's environment: its own folder and PyTorch's CUDA libraries first on the library path."""
    env = dict(os.environ)
    folders = [os.path.dirname(program)]
    try:
        import importlib.util
        spec = importlib.util.find_spec("torch")
        if spec and spec.origin:
            folders.append(os.path.join(os.path.dirname(spec.origin), "lib"))
    except Exception:
        pass
    key = "PATH" if os.name == "nt" else ("DYLD_LIBRARY_PATH" if sys.platform == "darwin" else "LD_LIBRARY_PATH")
    env[key] = os.pathsep.join(folders + [env.get(key, "")])
    return env


def parse_answer(line):
    """One answer line of the helper ("@@{json}") as a dict, or None for its other output."""
    import json
    if not line.startswith("@@"):
        return None
    try:
        answer = json.loads(line[2:])
    except ValueError:
        return {"ok": False, "error": "unreadable answer"}
    return answer if isinstance(answer, dict) else {"ok": False, "error": "unreadable answer"}


class Concepts:
    def __init__(self, comfy_dir, explicit="", command=None):
        self.comfy_dir, self.explicit = comfy_dir, explicit
        self.command = command  # tests run a stand-in helper; otherwise the installed sam3serve
        self.encode_timeout, self.word_timeout = ENCODE_TIMEOUT_S, WORD_TIMEOUT_S
        self.lock = threading.Lock()
        self.process = None
        self.encoded = None  # SHA-1 of the picture the helper holds
        self.used = 0.0
        self.work = tempfile.mkdtemp(prefix="cf-concepts-")

    def available(self):
        return self.command is not None or helper_files(self.comfy_dir, self.explicit) is not None

    def _stop(self, why):
        process, self.process, self.encoded = self.process, None, None
        if process is None:
            return
        logging.info("concepts: helper stopped (%s)", why)
        try:
            process.kill()
            process.wait(timeout=5)
        except Exception:
            pass

    def _read(self, timeout):
        """The next answer line, or None when the helper is silent past `timeout` or gone."""
        result = {}

        def read():
            while True:
                raw = self.process.stdout.readline()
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

    def _send(self, command, timeout):
        try:
            self.process.stdin.write((command + "\n").encode("utf-8"))
            self.process.stdin.flush()
        except (OSError, ValueError):
            self._stop("gone")
            return None
        answer = self._read(timeout)
        if answer is None:
            self._stop("no answer in %.0f s" % timeout)
        return answer

    def _start(self):
        files = helper_files(self.comfy_dir, self.explicit)
        if self.command is None and not files:
            return False
        command = self.command or list(files)
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                        env=helper_env(command[0]), creationflags=flags)
        ready = self._read(self.encode_timeout)
        if not ready or not ready.get("ready"):
            self._stop("did not start")
            return False
        logging.info("concepts: helper ready")
        return True

    def ask(self, picture, prompts, threshold=0.4):
        """Each prompt's instances in `picture` (encoded bytes): [{"prompt", "found": [{"score", "box", "mask"}]}], masks as
        base64 PNG at the picture's size. None when the helper is missing or failed; the caller then uses its own route."""
        key = hashlib.sha1(picture).hexdigest()
        with self.lock:
            self.used = time.time()
            if self.process is None or self.process.poll() is not None:
                self.process = None
                if not self._start():
                    return None
            if self.encoded != key:
                path = os.path.join(self.work, "picture")
                with open(path, "wb") as out:
                    out.write(picture)
                answer = self._send("encode " + path, self.encode_timeout)
                if not answer or not answer.get("ok"):
                    return None
                self.encoded = key
            results = []
            for index, prompt in enumerate(prompts):
                words = " ".join(str(prompt).split())
                folder = os.path.join(self.work, str(index))
                os.makedirs(folder, exist_ok=True)
                for name in os.listdir(folder):
                    os.remove(os.path.join(folder, name))
                answer = self._send("text %.3f %s %s" % (threshold, folder, words), self.word_timeout)
                if not answer or not answer.get("ok"):
                    return None
                found = []
                for item in answer.get("found", []):
                    try:
                        with open(item["mask"], "rb") as mask:
                            found.append({"score": item.get("score"), "box": item.get("box"), "mask": base64.b64encode(mask.read()).decode("ascii")})
                    except (OSError, KeyError):
                        continue
                results.append({"prompt": words, "found": found})
            self.used = time.time()
            return results

    def rest_forever(self):
        """Ends an idle helper so its graphics memory goes back to renders."""
        while True:
            time.sleep(10)
            with self.lock:
                if self.process is not None and time.time() - self.used > IDLE_S:
                    self._stop("idle %.0f s" % IDLE_S)

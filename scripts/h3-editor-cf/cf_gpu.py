"""CreativeField: who else holds the GPU when a render starts (user 2026-11-28,).

A render never gets worse when other programs hold video memory, it gets slower: ComfyUI keeps less of the model on
the GPU ("loaded partially; 3532 MB usable, 12876 MB offloaded"), or a run stops when memory runs out. The user runs
a transcription tool that keeps a 27B model in Ollama; Ollama frees it after its keep-alive (5 minutes by default)
and loads it again on the next request.

status()          the GPU's memory, this worker's share, other programs holding at least MIN_GB, and Ollama's
                  loaded models.
unload_ollama()   asks Ollama to free every loaded model now (keep_alive 0); it loads again when next used.
pause_ollama()    for a render (on by default, the user's idea 2026-11-28: "kurz entladen, Job fertig machen und wieder
                  rein laden"): Ollama's models are freed before the render is queued and loaded again, with the time
                  they had left, once ComfyUI's queue has stayed empty for IDLE_CHECKS checks. Render all drafts frees
                  them once and loads them once, after the last clip.
The setting ("unload_ollama", default on) lives beside the projects (cf_settings.json), for the whole install.

Per-process memory on Windows comes from the "GPU Process Memory" counters: under WDDM, CUDA's own free-memory
number is per process and said 24 of 25.8 GB were free while the worker held 16 GB (2026-11-28).
"""
import asyncio
import datetime
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

_STATUS_TTL = 3.0
_status_cache = {"until": 0.0, "data": None}
_PID_RE = re.compile(r"^pid_(\d+)_")


def _pdh_gpu_processes():
    """Query \\GPU Process Memory(*)\\Dedicated Usage directly via Windows PDH (~5 ms vs ~2000 ms PowerShell)."""
    import ctypes
    from ctypes import wintypes
    pdh = ctypes.windll.pdh
    kernel32 = ctypes.windll.kernel32
    psapi = ctypes.windll.psapi

    class PDH_FMT_COUNTERVALUE_ITEM_W(ctypes.Structure):
        class _U(ctypes.Union):
            _fields_ = [("longValue", ctypes.c_long), ("doubleValue", ctypes.c_double),
                        ("largeValue", ctypes.c_longlong), ("AnsiStringValue", ctypes.c_char_p),
                        ("WideStringValue", ctypes.c_wchar_p)]
        _fields_ = [("szName", ctypes.c_wchar_p), ("CStatus", wintypes.DWORD),
                    ("_pad", wintypes.DWORD), ("FmtValue", _U)]

    PDH_FMT_LARGE = 0x00000400
    PDH_MORE_DATA = 0x800007D2
    h_query = wintypes.HANDLE()
    if pdh.PdhOpenQueryW(None, 0, ctypes.byref(h_query)) != 0:
        raise OSError("PdhOpenQueryW failed")
    try:
        h_counter = wintypes.HANDLE()
        if pdh.PdhAddEnglishCounterW(h_query, "\\GPU Process Memory(*)\\Dedicated Usage", 0, ctypes.byref(h_counter)) != 0:
            raise OSError("PdhAddEnglishCounterW failed")
        if pdh.PdhCollectQueryData(h_query) != 0:
            raise OSError("PdhCollectQueryData failed")
        buf_size = wintypes.DWORD(0)
        item_count = wintypes.DWORD(0)
        rc = pdh.PdhGetFormattedCounterArrayW(h_counter, PDH_FMT_LARGE, ctypes.byref(buf_size), ctypes.byref(item_count), None)
        if rc not in (0, PDH_MORE_DATA) or buf_size.value == 0:
            return []
        buf = (ctypes.c_byte * buf_size.value)()
        if pdh.PdhGetFormattedCounterArrayW(h_counter, PDH_FMT_LARGE, ctypes.byref(buf_size), ctypes.byref(item_count), buf) != 0:
            return []
        items = ctypes.cast(buf, ctypes.POINTER(PDH_FMT_COUNTERVALUE_ITEM_W))
        merged = {}
        name_cache = {}
        for idx in range(item_count.value):
            val = items[idx].FmtValue.largeValue
            if val <= 100 * 1024 * 1024:
                continue
            m = _PID_RE.match(items[idx].szName or "")
            if not m:
                continue
            pid = int(m.group(1))
            if pid not in name_cache:
                pname = "?"
                hp = kernel32.OpenProcess(0x0400 | 0x0010, False, pid)
                if hp:
                    try:
                        nbuf = ctypes.create_unicode_buffer(260)
                        if psapi.GetModuleBaseNameW(hp, None, nbuf, 260) > 0:
                            pname = nbuf.value
                    finally:
                        kernel32.CloseHandle(hp)
                name_cache[pid] = pname
            merged.setdefault(pid, {"pid": pid, "name": name_cache[pid], "bytes": 0})["bytes"] += int(val)
        return list(merged.values())
    finally:
        pdh.PdhCloseQuery(h_query)


def _windows_processes():
    try:
        return _pdh_gpu_processes()
    except Exception:
        pass
    script = ("$s = (Get-Counter '\\GPU Process Memory(*)\\Dedicated Usage' -ErrorAction SilentlyContinue).CounterSamples; "
              "$s | Where-Object { $_.CookedValue -gt 100MB } | ForEach-Object { $id = [int]($_.InstanceName -replace '^pid_(\\d+)_.*','$1'); "
              "$p = Get-Process -Id $id -ErrorAction SilentlyContinue; "
              "[pscustomobject]@{ pid = $id; name = if ($p) { $p.ProcessName + '.exe' } else { '?' }; bytes = [int64]$_.CookedValue } } | ConvertTo-Json -Compress")
    out = subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True, text=True, timeout=15,
                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    rows = json.loads(out.stdout or "[]")
    rows = rows if isinstance(rows, list) else [rows]
    merged = {}
    for row in rows:   # one process can show on several adapters' counters
        merged.setdefault(row["pid"], {"pid": row["pid"], "name": row["name"], "bytes": 0})["bytes"] += row["bytes"]
    return list(merged.values())

MIN_GB = 0.5          # a program holding less is not named
OTHERS_WARN_GB = 3.0  # other programs together holding this much are worth a warning
QUIET = {"dwm.exe", "csrss.exe", "explorer.exe", "searchapp.exe", "textinputhost.exe", "shellexperiencehost.exe"}
OLLAMA = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434")
if not OLLAMA.startswith("http"):
    OLLAMA = "http://" + OLLAMA


def _ollama(path, body=None, timeout=1.5):
    request = urllib.request.Request(OLLAMA.rstrip("/") + path, json.dumps(body).encode() if body is not None else None,
                                     {"Content-Type": "application/json"}, method="POST" if body is not None else "GET")
    with urllib.request.urlopen(request, timeout=timeout) as reply:
        return json.loads(reply.read() or b"{}")


def ollama_models():
    """Ollama's loaded models: [{"name", "gb"}] (gb on the GPU), or [] when Ollama is not running."""
    try:
        models = _ollama("/api/ps").get("models") or []
    except (OSError, ValueError):
        return []
    return [{"name": m.get("name") or m.get("model") or "?", "gb": round((m.get("size_vram") or 0) / 1e9, 1),
             "keep_alive": keep_alive(m.get("expires_at"))} for m in models]


def keep_alive(expires_at, now=None):
    """The keep-alive a reloaded model gets: the time it had left (at least a minute), -1 for one kept for good."""
    try:
        until = datetime.datetime.fromisoformat(str(expires_at).replace("Z", "+00:00"))
    except ValueError:
        return "5m"
    now = now or datetime.datetime.now(datetime.timezone.utc)
    left = (until - now).total_seconds()
    if left > 365 * 24 * 3600:
        return -1
    return "%ds" % max(60, int(left))


def unload_ollama():
    """Frees every model Ollama holds. Returns the names freed."""
    freed = []
    for model in ollama_models():
        try:
            _ollama("/api/generate", {"model": model["name"], "keep_alive": 0}, timeout=20)
            freed.append(model["name"])
        except (OSError, ValueError):
            pass
    return freed


def _nvidia_processes():
    out = subprocess.run(["nvidia-smi", "--query-compute-apps=pid,process_name,used_memory", "--format=csv,noheader,nounits"],
                         capture_output=True, text=True, timeout=10)
    rows = []
    for line in out.stdout.splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) == 3 and parts[2].isdigit():
            rows.append({"pid": int(parts[0]), "name": os.path.basename(parts[1]), "bytes": int(parts[2]) * 2 ** 20})
    return rows


def processes():
    """[{"pid", "name", "bytes"}] of the programs holding video memory; [] when it cannot be read."""
    try:
        return _windows_processes() if sys.platform == "win32" else _nvidia_processes()
    except (OSError, ValueError, subprocess.SubprocessError, KeyError):
        return []


def memory():
    """(total, used) GB of the first GPU from nvidia-smi, or (None, None)."""
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=memory.total,memory.used", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=10,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        total, used = (float(v) for v in out.stdout.splitlines()[0].split(","))
        return round(total / 1024, 1), round(used / 1024, 1)
    except (OSError, ValueError, IndexError, subprocess.SubprocessError):
        return None, None


def summary(rows, ollama, total=None, used=None, own=None):
    """What the editor shows, from the raw readings (kept apart for the tests)."""
    own = os.getpid() if own is None else own
    gb = lambda b: round(b / 1e9, 1)  # noqa: E731
    ours = sum(r["bytes"] for r in rows if r["pid"] == own)
    others = sorted(({"name": r["name"], "gb": gb(r["bytes"])} for r in rows
                     if r["pid"] != own and r["name"].lower() not in QUIET and r["bytes"] >= MIN_GB * 1e9),
                    key=lambda r: -r["gb"])
    if ollama:
        others = [r for r in others if not r["name"].lower().startswith(("ollama", "llama-server"))]
    held = round(sum(r["gb"] for r in others), 1)
    return {"total_gb": total, "used_gb": used, "ours_gb": gb(ours), "others": others, "others_gb": held,
            "ollama": ollama, "warn": bool([m for m in ollama if m["gb"] > 0]) or held >= OTHERS_WARN_GB}


def status(force=False):
    now = time.monotonic()
    if not force and _status_cache["data"] is not None and now < _status_cache["until"]:
        return _status_cache["data"]
    with ThreadPoolExecutor(max_workers=3) as pool:
        f_mem = pool.submit(memory)
        f_proc = pool.submit(processes)
        f_oll = pool.submit(ollama_models)
        total, used = f_mem.result()
        data = summary(f_proc.result(), f_oll.result(), total, used)
    _status_cache["data"] = data
    _status_cache["until"] = time.monotonic() + _STATUS_TTL
    return data


def _settings_path(root):
    return os.path.join(root, "cf_settings.json")


def settings(root):
    try:
        with open(_settings_path(root), encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_settings(root, **changes):
    data = {**settings(root), **changes}
    with open(_settings_path(root), "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
    return data


PAUSED = {}          # model name -> keep_alive to load it again with, while renders run
IDLE_CHECKS = 2      # the queue is empty this many checks in a row before the models come back
CHECK_SECONDS = 10
_watcher = None


def pause_on(root):
    return settings(root).get("unload_ollama", True) is not False


def pause_ollama():
    """Frees Ollama's models and remembers them for restore_ollama(). Returns the names freed."""
    freed = []
    for model in ollama_models():
        try:
            _ollama("/api/generate", {"model": model["name"], "keep_alive": 0}, timeout=20)
            PAUSED.setdefault(model["name"], model["keep_alive"])
            freed.append(model["name"])
        except (OSError, ValueError):
            pass
    return freed


def restore_ollama():
    """Loads the paused models again (a request with no prompt only loads). Returns the names loaded."""
    back = []
    for name, keep in list(PAUSED.items()):
        try:
            _ollama("/api/generate", {"model": name, "prompt": "", "keep_alive": keep}, timeout=120)
            back.append(name)
        except (OSError, ValueError):
            pass
        PAUSED.pop(name, None)
    return back


async def _restore_when_idle(queue):
    global _watcher
    empty = 0
    try:
        while PAUSED:
            await asyncio.sleep(CHECK_SECONDS)
            running, waiting = queue()
            empty = empty + 1 if not running and not waiting else 0
            if empty >= IDLE_CHECKS:
                await asyncio.to_thread(restore_ollama)
    finally:
        _watcher = None


async def pause_now(queue):
    """Pauses Ollama's models and starts the watcher that loads them again once queue() -> (running, waiting) has
    stayed empty. Returns the names freed."""
    global _watcher
    freed = await asyncio.to_thread(pause_ollama)
    if PAUSED and _watcher is None:
        _watcher = asyncio.get_running_loop().create_task(_restore_when_idle(queue))
    return freed


async def before_render(root, queue):
    """Pauses Ollama for this render when the install says so (default on). Returns {"unloaded": [names]} or {}."""
    if not pause_on(root):
        return {}
    freed = await pause_now(queue)
    return {"unloaded": freed} if freed else {}

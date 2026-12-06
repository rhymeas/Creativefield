"""H3 sound clean-up in the Film Studio, from the one definition native-workflows/h3-audio-polish.json (CONVE-2707).

The app polishes every H3 clip's sound (server/h3-audio-polish.ts); the Film Studio exported the raw H3 sound until
2026-12-02, and the user still heard a high-pitched whine. Each clip in an export now gets the same clean-up plus a
notch at every steady narrow tone it carries (server/audio-whine.ts finds the same tones the same way).
apply.py copies the JSON to editor/cf-workflows/; project.py's export calls clean(path) per clip (hooks_audio.py).
"""
import json
import os
import subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
PLACES = (os.path.join(HERE, "editor", "cf-workflows", "h3-audio-polish.json"),           # beside the editor
          os.path.join(HERE, "..", "..", "native-workflows", "h3-audio-polish.json"))       # in the repository
_cache = {}
_cfg_cache = {}
_win_cache = {}


def config():
    for path in PLACES:
        try:
            mtime = os.stat(path).st_mtime_ns
        except OSError:
            continue
        hit = _cfg_cache.get(path)
        if hit and hit[0] == mtime:
            return hit[1]
        try:
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
            _cfg_cache[path] = (mtime, data)
            return data
        except (OSError, ValueError):
            continue
    return None


def find_whines(samples, cfg):
    """Steady narrow tones: (hz, width_hz) per notch, loudest-steady first. samples: mono floats at cfg sample_rate."""
    import numpy as np
    w = cfg["whine"]
    n, hop, sr = int(w["window"]), int(w["hop"]), float(w["sample_rate"])
    x = np.asarray(samples, dtype=np.float32)
    if len(x) < n * 4:
        return []
    win = _win_cache.get(n)
    if win is None:
        win = np.hanning(n).astype(np.float32)
        _win_cache[n] = win
    frames = np.lib.stride_tricks.sliding_window_view(x, n)[::hop]
    spec = np.fft.rfft(frames * win, axis=1)
    power = (spec.real * spec.real + spec.imag * spec.imag) + 1e-20
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    core = power[:, (freqs > 300) & (freqs < 4000)].sum(1)
    loud = core > np.percentile(core, w["quiet_percentile"])
    if loud.sum() >= 6:
        power = power[loud]
    db = 10.0 * np.log10(power)
    half = int(w["neighbour_hz"] / (sr / n))
    # O(1)-per-bin 2D prefix-sum box filter, algebraically identical to convolve(..., ones(2*half+1)/(2*half+1), "same")
    width_k = 2 * half + 1
    if half > 0:
        pad = np.pad(db, ((0, 0), (half, half)), mode="constant")
        cs = np.empty((pad.shape[0], pad.shape[1] + 1), dtype=np.float64)
        cs[:, 0] = 0.0
        np.cumsum(pad, axis=1, out=cs[:, 1:])
        local = (cs[:, width_k:] - cs[:, :-width_k]) / width_k
    else:
        local = db
    steady = ((db - local) > w["prominence_db"]).mean(0)
    band = np.where((freqs >= w["from_hz"]) & (freqs < w["below_hz"]) & (steady > w["steady_share"]))[0]
    notches = []
    for i in sorted(band, key=lambda k: -steady[k]):
        hz = int(round(freqs[i]))
        width = max(int(w["min_width_hz"]), int(round(hz * w["width_share"])))
        if all(abs(hz - h) > max(width, wd) for h, wd in notches):
            notches.append((hz, width))
        if len(notches) >= w["max_notches"]:
            break
    return notches


def decode(path, cfg):
    import numpy as np
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-map", "0:a:0", "-ac", "1", "-ar", str(cfg["whine"]["sample_rate"]),
                          "-f", "f32le", "-"], capture_output=True, timeout=120).stdout
    return np.frombuffer(raw, dtype=np.float32)


def chain(notches, cfg):
    passes = int(cfg["whine"].get("notch_passes", 1))  # each notch cascaded: one pass left a trace (export proof)
    parts = list(cfg["cleanup"]) + ["bandreject=f=%d:width_type=h:w=%d" % (hz, wd) for hz, wd in notches for _ in range(passes)]
    return ",".join(parts)


def clean(path, clip=None):
    """The ffmpeg filters for one clip's sound, with a trailing comma; empty when there is no definition or no sound.
    Imported footage (kind "footage") is the user's own recording and keeps its sound as it is."""
    cfg = config()
    if not cfg or not path or (clip or {}).get("kind") == "footage":
        return ""
    try:
        key = (path, os.path.getmtime(path))
    except OSError:
        return ""
    if key not in _cache:
        try:
            samples = decode(path, cfg)
            _cache[key] = chain(find_whines(samples, cfg), cfg) if len(samples) else ""
        except (OSError, subprocess.SubprocessError, ImportError, ValueError):
            _cache[key] = chain([], cfg)
    return _cache[key] + "," if _cache[key] else ""

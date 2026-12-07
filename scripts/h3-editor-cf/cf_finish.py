"""The app's per-clip picture finish for Film Studio takes (,, CONVE-2707: one pipeline).

The app finishes every H3 clip with a toe hold and Cinema Clean (server/video-toe-hold.ts through server/video-finish.ts);
Film Studio takes only had a static shadow curve (cf_tone.py). This is the same finish, step for step, from the one
definition native-workflows/video-finish.json (apply.py copies it beside the editor):
  - toe hold: the median toe of the opening half second is the reference; a later frame whose toe sank below it is lifted
    back by its own smoothed curve, never above the approved still curve, never darker; applied only when some frame
    rises by at least min_lift_255 of 255;
  - Cinema Clean: Cinema OLPF roll-off, 5-frame adaptive de-shimmer, 16-bit deband and micro-grain;
  - decode to 16-bit RGB with exact rounding, map, encode (NVENC when present, else libx264), sound copied.
test_cf_finish.py checks the curves against the app's own on the same toes (test/fixtures/toe-hold-curves.json).
"""
import json
import os
import subprocess

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
PLACES = (os.path.join(HERE, "editor", "cf-workflows", "video-finish.json"),          # beside the editor
          os.path.join(HERE, "..", "..", "native-workflows", "video-finish.json"))      # in the repository
BT709 = (0.2126, 0.7152, 0.0722)
_nvenc = {}


def config():
    for path in PLACES:
        try:
            with open(path, encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            continue
    raise RuntimeError("video-finish.json not found")


def _lerp(points, x):
    if x <= points[0][0]:
        return points[0][1]
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        if x <= x1:
            return y1 if x1 == x0 else y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return points[-1][1]


def open_filter(cfg=None):
    """The shadow curve a crushed clip gets first, as an ffmpeg filter (server/video-toe-hold.ts openFilter)."""
    points = " ".join("%s/%s" % (x, y) for x, y in (cfg or config())["open"]["curve"])
    return "format=gbrp16le,curves=master='%s'" % points


def still_cap(x, cfg):
    return max(x, _lerp(cfg["toe"]["still_cap"], x))


def toe_of(luma, cfg):
    """The toe quantiles of one frame's luma (0-1), as server/video-toe-hold.ts toeOf."""
    flat = np.sort(luma.ravel())
    return [float(flat[min(flat.size - 1, int(q * flat.size))]) for q in cfg["toe"]["quantiles"]]


def _median(values):
    ordered = sorted(values)
    return ordered[len(ordered) // 2]


def toe_curves(toes, cfg):
    """Per frame the control points of its lift, smoothed and capped (server/video-toe-hold.ts toeCurves)."""
    n, radius, quantiles = cfg["toe"]["reference_frames"], cfg["toe"]["smooth_radius"], cfg["toe"]["quantiles"]
    reference = [_median([toe[p] for toe in toes[:n]]) for p in range(len(quantiles))]
    curves = []
    for f in range(len(toes)):
        window = toes[max(0, f - radius):f + radius + 1]
        toe = [_median([t[p] for t in window]) for p in range(len(quantiles))]
        points, last_y = [], 0.0
        for p, x in enumerate(toe):
            if points and x <= points[-1][0]:
                continue                                       # equal quantiles (flat black) keep the first
            y = min(still_cap(x, cfg), max(x, reference[p], last_y))
            points.append([x, y])
            last_y = y
        kx, ky = points[-1]
        end = min(1.0, max(kx * 2, kx + 0.1))
        if ky > kx and end > kx:
            points.append([end, end])
        fx, fy = points[0]
        curves.append([[0.0, min(still_cap(0.0, cfg), max(0.0, fy - fx))]] + [pt for pt in points if pt[0] > 0] + [[1.0, 1.0]])
    return curves


def largest_lift(curves):
    return max((y - x for points in curves for x, y in points), default=0.0)


def curve_table(points, cfg):
    """A 16-bit lookup table for one frame's curve: monotone, never below the input (server/video-toe-hold.ts curveTable)."""
    lifted = max((x for x, y in points if y > x), default=0.0)
    end = min(65535, int(np.ceil(min(1.0, max(lifted * 2, lifted + 0.1)) * 65535)))
    xs = np.arange(end + 1, dtype=np.float64) / 65535
    px, py = np.array([p[0] for p in points]), np.array([p[1] for p in points])
    curve = np.interp(xs, px, py)
    cap = np.maximum(xs, np.interp(xs, *map(np.array, zip(*cfg["toe"]["still_cap"]))))
    head = np.maximum.accumulate(np.round(np.maximum(xs, np.minimum(cap, curve)) * 65535)).astype(np.uint16)
    tail = np.maximum(np.arange(end + 1, 65536), int(head[-1])).astype(np.uint16)
    return np.concatenate([head, tail])


def _probe(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate",
                          "-of", "json", path], capture_output=True, check=True).stdout
    stream = json.loads(out)["streams"][0]
    return int(stream["width"]), int(stream["height"]), stream.get("r_frame_rate") or "24"


def measure_toes(path, width, height, cfg):
    small_w = cfg["toe"]["measure_width"]
    small_h = 2 * round(height * small_w / width / 2)
    raw = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-i", path, "-map", "0:v:0", "-vf",
                          "scale=%d:%d:flags=area,format=rgb24" % (small_w, small_h), "-f", "rawvideo", "-"],
                         capture_output=True, check=True).stdout
    frames = np.frombuffer(raw, np.uint8)[: len(raw) // (small_w * small_h * 3) * small_w * small_h * 3]
    frames = frames.reshape(-1, small_h * small_w, 3).astype(np.float32)
    luma = (frames[..., 0] * BT709[0] + frames[..., 1] * BT709[1] + frames[..., 2] * BT709[2]) / 255
    return [toe_of(frame, cfg) for frame in luma]


def _codec(width, height, cfg):
    if os.environ.get("CREATIVEFIELD_DISABLE_NVENC") == "1" or not (256 <= width <= 4096 and 256 <= height <= 4096):
        return cfg["encode"]["libx264"]
    if "ok" not in _nvenc:
        probe = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-f", "lavfi", "-i", "color=s=256x256:d=0.04:r=25",
                                "-frames:v", "1", "-c:v", "h264_nvenc", "-f", "null", "-"], capture_output=True)
        _nvenc["ok"] = probe.returncode == 0
    return cfg["encode"]["nvenc"] if _nvenc["ok"] else cfg["encode"]["libx264"]


def finish_file(source, output, cfg=None):
    """Writes the finished clip to output. Returns {"lift": largest lift in 1/255, "held": bool, "frames": n}."""
    cfg = cfg or config()
    width, height, rate = _probe(source)
    toes = measure_toes(source, width, height, cfg)
    curves = toe_curves(toes, cfg) if len(toes) > cfg["toe"]["reference_frames"] else None
    lift = largest_lift(curves) if curves else 0.0
    held = lift >= cfg["toe"]["min_lift_255"] / 255
    vf = "%s,scale=flags=%s,format=yuv420p" % (cfg["cinema_clean"], cfg["exact_sws"])
    tail = ["-pix_fmt", "yuv420p", "-color_range", "tv", "-c:a", "copy", "-movflags", "+faststart", output]
    codec = _codec(width, height, cfg)
    if not held:
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-nostdin", "-i", source, "-map", "0:v:0", "-map", "0:a?",
                        *codec, "-vf", vf, *tail], capture_output=True, check=True)
    else:
        decode = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-i", source, "-map", "0:v:0", "-vf",
                                   "scale=flags=%s,format=rgb48le" % cfg["exact_sws"], "-f", "rawvideo", "-"], stdout=subprocess.PIPE)
        encode = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb48le",
                                   "-s", "%dx%d" % (width, height), "-r", rate, "-i", "-", "-i", source, "-map", "0:v:0", "-map", "1:a?",
                                   *codec, "-vf", vf, *tail], stdin=subprocess.PIPE)
        size, index = width * height * 3 * 2, 0
        try:
            while True:
                frame = decode.stdout.read(size)
                if len(frame) < size:
                    break
                pixels = np.frombuffer(frame, "<u2")
                encode.stdin.write(curve_table(curves[min(index, len(curves) - 1)], cfg)[pixels].astype("<u2").tobytes())
                index += 1
        finally:
            encode.stdin.close()
            decode.wait()
            encode.wait()
        if decode.returncode or encode.returncode:
            raise RuntimeError("finish ffmpeg exited %s/%s" % (decode.returncode, encode.returncode))
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-i", output, "-f", "null", "-"], capture_output=True, check=True)
    return {"lift": round(lift * 2550) / 10, "held": held, "frames": len(toes)}

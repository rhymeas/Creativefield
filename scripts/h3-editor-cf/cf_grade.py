"""CreativeField grading for the H3 Editor: a project look (a .cube LUT with a strength, exposure, contrast,
saturation, warmth, grain, a soft finish), per-clip corrections, and matching every clip to a reference shot.

State lives in the project file, so every change is an editor operation with a revision:
  project["grade"] = {"look": asset or None, "look_strength", "exposure", "contrast", "saturation", "warmth", "grain", "soft",
                      "match": {"reference": clip id, "strength"} or None}
  clip["grade"]    = {"match_lut": asset or None, "exposure", "contrast", "saturation", "warmth", "skip_look": bool,
                      "skip_match": bool (the clip keeps its own colours when matching)}
A clip value is added to the project's (exposure, warmth) or multiplies it (contrast, saturation).
Applied at export, per clip in this order: match LUT, look LUT, exposure, contrast and saturation, warmth; then over
the whole cut the soft finish (on by default) and grain last. Installed beside the editor by scripts/h3-editor-cf/apply.py (GPL-3.0, like the editor).
"""
import hashlib
import os

try:
    import numpy as np
except ImportError:      # the export works without numpy; only matching needs it
    np = None

OPS = ("set_grade", "update_clip_grade")
LIMITS = {"look_strength": (0.0, 1.0), "exposure": (-1.5, 1.5), "contrast": (0.5, 1.5), "saturation": (0.0, 2.0),
          "warmth": (-1.0, 1.0), "grain": (0.0, 1.0), "soft": (0.0, 0.3), "film": (0.0, 1.0), "lift": (0.0, 0.15)}
NEUTRAL = {"look_strength": 1.0, "exposure": 0.0, "contrast": 1.0, "saturation": 1.0, "warmth": 0.0, "grain": 0.0}
PROJECT_FIELDS = ("look", "match") + tuple(LIMITS)
# The soft finish (user, 2026-11-26): a super subtle denoise, a faint mist (a blurred copy screened over the picture,
# which lifts the shadows and softens skin) and a subtle sharpen after it, so edges and lettering stay crisp. Chosen by
# eye over "as is" and over a plain blur on three finals; clearly better on faces, a little flatter on dark low-key
# shots, where it can be turned down or off (0). A project that never set it gets SOFT_DEFAULT.
SOFT_DEFAULT = 0.10
CLIP_FIELDS = ("match_lut", "exposure", "contrast", "saturation", "warmth", "skip_look", "skip_match")
LUT_SIZE = 33
CUBE_LIMIT = 65


# ---- cleaning -------------------------------------------------------------------------------------------------------

def _number(fields, key, limits):
    value = fields[key]
    low, high = limits
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
        raise ValueError("%s is a number from %g to %g" % (key, low, high))
    return round(float(value), 3)


def _asset(value, what):
    if value is None:
        return None
    if not isinstance(value, dict) or not isinstance(value.get("file"), str) or not value["file"].lower().endswith(".cube"):
        raise ValueError("%s is a .cube LUT uploaded to the project: {file, subfolder}" % what)
    out = {"file": os.path.basename(value["file"])}
    if isinstance(value.get("subfolder"), str) and value["subfolder"]:
        out["subfolder"] = value["subfolder"].replace("\\", "/")
    if isinstance(value.get("name"), str) and value["name"].strip():
        out["name"] = value["name"].strip()[:60]    # the file name the user uploaded, to show
    for key in ("take", "reference_take"):         # a match LUT's measured takes (settings, match_current)
        if isinstance(value.get(key), str) and value[key]:
            out[key] = value[key]
    return out


def _unknown(fields, allowed):
    extra = sorted(set(fields) - set(allowed))
    if extra:
        raise ValueError("unknown grade fields: %s (use %s)" % (", ".join(extra), ", ".join(allowed)))


def clean_project_grade(fields, clip_ids):
    _unknown(fields, PROJECT_FIELDS)
    out = {}
    for key in LIMITS:
        if key in fields:
            out[key] = _number(fields, key, LIMITS[key])
    if "look" in fields:
        out["look"] = _asset(fields["look"], "look")
    if "match" in fields:
        match = fields["match"]
        if match is None:
            out["match"] = None
        else:
            if not isinstance(match, dict) or match.get("reference") not in clip_ids:
                raise ValueError("match is {reference: a clip of this project, strength: 0 to 1}")
            out["match"] = {"reference": match["reference"],
                            "strength": _number({"strength": match.get("strength", 0.8)}, "strength", (0.0, 1.0))}
    return out


def clean_clip_grade(fields):
    _unknown(fields, CLIP_FIELDS)
    out = {}
    for key in ("exposure", "warmth"):
        if key in fields:
            out[key] = _number(fields, key, LIMITS[key])
    for key in ("contrast", "saturation"):
        if key in fields:
            out[key] = _number(fields, key, LIMITS[key])
    for key in ("skip_look", "skip_match"):
        if key in fields:
            if not isinstance(fields[key], bool):
                raise ValueError("%s is true or false" % key)
            out[key] = fields[key]
    if "match_lut" in fields:
        out["match_lut"] = _asset(fields["match_lut"], "match_lut")
    return out


def apply_op(project, op, resolve):
    """set_grade {fields} changes the project look; update_clip_grade {clip, fields} one clip's corrections."""
    fields = op.get("fields")
    if not isinstance(fields, dict):
        raise ValueError("%s needs fields" % op["op"])
    clips = {c["id"]: c for c in project.get("clips", [])}
    if op["op"] == "set_grade":
        grade = {**NEUTRAL, "look": None, "match": None, **(project.get("grade") or {})}
        grade.update(clean_project_grade(fields, clips))
        project["grade"] = grade
        return {"grade": grade}
    clip_id = resolve(op.get("clip"), "clip")
    if clip_id not in clips:
        raise KeyError("no clip %s" % clip_id)
    grade = dict(clips[clip_id].get("grade") or {})
    grade.update(clean_clip_grade(fields))
    clips[clip_id]["grade"] = {k: v for k, v in grade.items() if v is not None}
    return {"clip": clip_id}


# ---- export ---------------------------------------------------------------------------------------------------------

def output_file(asset):
    import folder_paths   # ComfyUI's; only present inside the worker
    base = os.path.realpath(folder_paths.get_output_directory())
    path = os.path.realpath(os.path.join(base, asset.get("subfolder") or "", os.path.basename(asset["file"])))
    if not path.startswith(base + os.sep):
        raise ValueError("that LUT is outside the output folder")
    return path


def graph_path(path):
    """A file path as an ffmpeg filter graph reads it inside quotes (checked with ffmpeg 7.1 on Windows)."""
    return path.replace("\\", "/").replace(":", "\\:").replace("'", "")


_IDENT_CACHE = {}


def _ident_grid(size):
    grid = _IDENT_CACHE.get(size)
    if grid is None:
        axis = np.linspace(0.0, 1.0, size)
        b, g, r = np.meshgrid(axis, axis, axis, indexing="ij")
        grid = np.stack([r, g, b], -1).reshape(-1, 3)
        _IDENT_CACHE[size] = grid
    return grid


def _read_cube_array(text):
    size = None
    lines = text.splitlines()
    data_lines = []
    fast_tried = False
    for idx, line in enumerate(lines):
        s = line.strip()
        if not s or s[0] == "#":
            continue
        head = s.split(None, 1)[0]
        if head in ("TITLE", "DOMAIN_MIN", "DOMAIN_MAX"):
            continue
        if head == "LUT_1D_SIZE":
            raise ValueError("that is a 1D LUT; use a 3D .cube LUT")
        if head == "LUT_3D_SIZE":
            size = int(s.split()[1])
            continue
        if np is not None and not fast_tried:
            fast_tried = True
            if not size or not 2 <= size <= CUBE_LIMIT:
                raise ValueError("a .cube LUT names LUT_3D_SIZE from 2 to %d" % CUBE_LIMIT)
            arr = np.fromstring("\n".join(lines[idx:]), sep=" ", dtype=np.float64)
            if arr.size == size ** 3 * 3 and np.all(np.isfinite(arr)):
                return size, arr.reshape(-1, 3)
        data_lines.append(s)
    if not size or not 2 <= size <= CUBE_LIMIT:
        raise ValueError("a .cube LUT names LUT_3D_SIZE from 2 to %d" % CUBE_LIMIT)
    if np is not None:
        arr = np.fromstring("\n".join(data_lines), sep=" ", dtype=np.float64)
        if arr.size != size ** 3 * 3 or not np.all(np.isfinite(arr)):
            raise ValueError("the LUT has %d rows; LUT_3D_SIZE %d needs %d" % (arr.size // 3, size, size ** 3))
        return size, arr.reshape(-1, 3)
    rows = [[float(v) for v in ln.split()] for ln in data_lines if len(ln.split()) == 3]
    if len(rows) != size ** 3:
        raise ValueError("the LUT has %d rows; LUT_3D_SIZE %d needs %d" % (len(rows), size, size ** 3))
    return size, rows


def read_cube(text):
    """(size, rows) of a 3D .cube LUT; rows are [r, g, b] with red changing fastest. Raises on anything else."""
    size, rows = _read_cube_array(text)
    return size, (rows.tolist() if np is not None and isinstance(rows, np.ndarray) else rows)


def write_cube(size, rows, title="CreativeField"):
    header = 'TITLE "%s"\nLUT_3D_SIZE %d\n' % (title, size)
    if np is not None:
        arr = np.clip(np.asarray(rows, dtype=np.float64), 0.0, 1.0).reshape(-1, 3)
        flat = arr.ravel().tolist()
        step = 4096 * 3
        parts = [header]
        row_fmt = "%.6f %.6f %.6f\n"
        for i in range(0, len(flat), step):
            chunk = flat[i:i + step]
            parts.append((row_fmt * (len(chunk) // 3)) % tuple(chunk))
        return "".join(parts)
    lines = ['TITLE "%s"' % title, "LUT_3D_SIZE %d" % size]
    lines += ["%.6f %.6f %.6f" % tuple(min(1.0, max(0.0, v)) for v in row) for row in rows]
    return "\n".join(lines) + "\n"


def blended(path, strength):
    """The LUT at path mixed with no change by strength, cached beside it. strength 1 is the file itself."""
    if strength >= 0.999:
        return path
    target = "%s.cf%03d.cube" % (os.path.splitext(path)[0], int(round(strength * 100)))
    if not os.path.exists(target) or os.path.getmtime(target) < os.path.getmtime(path):
        with open(path, encoding="utf-8", errors="replace") as f:
            size, rows = _read_cube_array(f.read())
        if np is not None:
            ident = _ident_grid(size)
            out = ident + (rows - ident) * strength
        else:
            out = []
            for index, row in enumerate(rows):
                r, g, b = index % size, (index // size) % size, index // (size * size)
                ident = (r / (size - 1.0), g / (size - 1.0), b / (size - 1.0))
                out.append([ident[c] + (row[c] - ident[c]) * strength for c in range(3)])
        with open(target, "w", encoding="utf-8") as f:
            f.write(write_cube(size, out, "blend %d%%" % int(round(strength * 100))))
    return target


def settings(project, clip):
    """The grade one clip gets: the project's values with the clip's corrections on top."""
    base = dict(NEUTRAL, **{k: v for k, v in (project.get("grade") or {}).items() if k in NEUTRAL})
    own = clip.get("grade") or {}
    return {
        "exposure": base["exposure"] + own.get("exposure", 0.0),
        "contrast": base["contrast"] * own.get("contrast", 1.0),
        "saturation": base["saturation"] * own.get("saturation", 1.0),
        "warmth": max(-1.0, min(1.0, base["warmth"] + own.get("warmth", 0.0))),
        "look": None if own.get("skip_look") else (project.get("grade") or {}).get("look"),
        "look_strength": base["look_strength"],
        "match_lut": own.get("match_lut") if (project.get("grade") or {}).get("match") and not own.get("skip_match")
                     and match_current(project, clip, own.get("match_lut")) else None,
    }


def _active_id(clip):
    """The id of the take a clip shows: its chosen take, or its newest (as the editor's active_take)."""
    takes = (clip or {}).get("takes") or []
    chosen = [t for t in takes if t.get("id") == (clip or {}).get("active")]
    return (chosen or takes[-1:] or [{}])[0].get("id")


def match_current(project, clip, lut):
    """Whether a clip's match LUT still fits: it was measured on the take the clip shows now, against the take the
    reference shows now. A LUT carried over to a new take moved a draft's colours onto a final with other light and
    burned it (The Last Crossing finals, 2026-11-27); stale, the clip shows as rendered until Finish runs again.
    A LUT from before takes were recorded still applies."""
    if not lut or "take" not in lut:
        return bool(lut)
    if lut["take"] != _active_id(clip):
        return False
    reference = ((project.get("grade") or {}).get("match") or {}).get("reference")
    other = next((c for c in project.get("clips", []) if c.get("id") == reference), None)
    return lut.get("reference_take") in (None, _active_id(other))


def finish_needed(data, active_take):
    """Whether an export should Finish first: a project never graded gets the house finish, and one that was
    finished but shows a take its match was not measured on (a new final, a new reference take) gets it again.
    A project graded by hand without matching is left as it is."""
    grade = data.get("grade")
    if not grade:
        return True
    match = grade.get("match")
    if not match:
        return False
    clips = {c["id"]: c for c in data.get("clips", [])}
    for item in data.get("timeline", []):
        clip = clips.get(item["clip"])
        if not clip or clip["id"] == match.get("reference") or not active_take(clip) or (clip.get("grade") or {}).get("skip_match"):
            continue
        lut = (clip.get("grade") or {}).get("match_lut")
        if not lut or not match_current(data, clip, lut):
            return True
    return False


def item_filters(project, clip, locate=output_file):
    """ffmpeg filters for one clip, to follow its trim and speed; empty when it has no grade."""
    if not project.get("grade") and not clip.get("grade"):
        return ""
    s, chain = settings(project, clip), []
    for asset, strength in ((s["match_lut"], 1.0), (s["look"], s["look_strength"])):
        if asset and strength > 0:
            path = locate(asset)
            if os.path.exists(path):
                chain.append("lut3d=file='%s':interp=tetrahedral" % graph_path(blended(path, strength)))
    if abs(s["exposure"]) > 0.001:
        chain.append("exposure=exposure=%.3f" % s["exposure"])
    if abs(s["contrast"] - 1) > 0.001 or abs(s["saturation"] - 1) > 0.001:
        chain.append("eq=contrast=%.3f:saturation=%.3f" % (s["contrast"], s["saturation"]))
    if abs(s["warmth"]) > 0.001:
        # 6500 K leaves the picture as it is; lower is warmer (checked: 3500 K turns grey orange).
        chain.append("colortemperature=temperature=%d" % int(round(6500 - 3000 * s["warmth"])))
    return "".join("," + f for f in chain)


def item_chain(project, clip, locate=output_file):
    """The grade as the export lays it on a clip: after the clip's frame rate, size and time base (the editor's finish
    chain), then back to yuv420p for the join. With lut3d before fps, the worker's ffmpeg 7.1 dropped every graded
    shot's last frame, so the sound ran ahead of the picture by a frame per cut (, 2026-11-29)."""
    filters = item_filters(project, clip, locate)
    return filters + ",format=yuv420p" if filters else ""


def grain_graph(source, target, width, height, grain, fps=24):
    """Filter-graph pieces that lay film grain over [source] as [target]. The grain is a grey plate with noise, drawn at
    a third of the size and changed every second frame, laid on with overlay so the colours stay: it looks like film
    grain and keeps the file about two times its size instead of six to eight (measured on the heist cut, crf 16)."""
    if grain <= 0:
        return []
    plate = max(2, int(width) // 3 // 2 * 2)
    # The plate's half-rate round trip ends a frame early or late depending on the ffmpeg version: it is padded with its
    # last frame and the blend ends with the picture, so the grain never changes the cut's length.
    return ["[%s]split[%sa][%sb]" % (source, target, target),
            "[%sb]fps=%d,scale=%d:-2,lutyuv=y=128:u=128:v=128,noise=c0s=24:c0f=t,fps=%d,scale=%d:%d:flags=bicubic,"
            "tpad=stop_mode=clone:stop=%d[%sn]" % (target, max(1, fps // 2), plate, fps, width, height, fps, target),
            "[%sa][%sn]blend=c0_mode=overlay:c0_opacity=%.3f:c1_expr=A:c2_expr=A:shortest=1[%s]" % (target, target, 0.5 * grain, target)]


def soft_amount(project):
    """The project's soft finish, SOFT_DEFAULT when it never set one."""
    value = (project.get("grade") or {}).get("soft")
    return SOFT_DEFAULT if value is None else float(value)


def soft_graph(source, target, width, soft):
    """Filter-graph pieces for the soft finish over [source] as [target]: denoise, mist at strength soft, sharpen.
    The mist's blur follows the picture's width (sigma 18 at 1920), so a still or a smaller export looks the same."""
    if soft <= 0:
        return []
    sigma = max(1.0, 18.0 * int(width) / 1920.0)
    # Float RGB: an 8-bit RGB round trip alone took SH060's pure black from 4.4 to 7.4 %, and ffmpeg's screen blend is
    # wrong in 16-bit (opacity 0.1 lifted luma by 17); float matches 8-bit's blend without the crush (2026-11-27).
    return ["[%s]hqdn3d=1.5:1.5:3:3,format=gbrpf32le,split[%sa][%sb]" % (source, target, target),
            "[%sb]gblur=sigma=%.1f[%sm]" % (target, sigma, target),
            "[%sa][%sm]blend=all_mode=screen:all_opacity=%.3f,format=yuv420p,unsharp=5:5:0.45:5:5:0[%s]"
            % (target, target, soft, target)]


def film_graph(source, target, width, film, height=None):
    """Film detail over [source] as [target] (user 2026-11-26: subtle cinematographic detail): halation, a warm glow
    bled from the brightest parts as film does, and a gentle vignette; film 0 is off, 1 the most. The glow follows the
    picture's width, so a smaller export looks the same."""
    if film <= 0:
        return []
    sigma = max(1.0, 22.0 * int(width) / 1920.0)
    angle = 0.10 + 0.20 * film   # radians; ffmpeg's own default (PI/5) is strong; 0.18+0.32f pushed shadows to black (2026-11-27)
    if int(width) >= 640 and height:
        blur = "scale=trunc(iw/4):trunc(ih/4):flags=area,gblur=sigma=%.2f" % (sigma / 4.0)
        return ["[%s]split[%sa][%sb]" % (source, target, target),
                "[%sb]format=gbrp16le,curves=all='0/0 0.72/0 1/1',%s,colorchannelmixer=rr=1:gg=0.45:bb=0.22,scale=%d:%d:flags=bilinear,format=gbrpf32le[%sh]"
                % (target, blur, int(width), int(height), target),
                "[%sa]format=gbrpf32le[%sc]" % (target, target),
                # The vignette works on the YUV picture: on 8-bit RGB it doubled SH060's pure black (2026-11-27).
                "[%sc][%sh]blend=all_mode=screen:all_opacity=%.3f,format=yuv420p,vignette=angle=%.3f[%s]" % (target, target, 0.55 * film, angle, target)]
    return ["[%s]split[%sa][%sb]" % (source, target, target),
            "[%sb]format=gbrp16le,curves=all='0/0 0.72/0 1/1',gblur=sigma=%.1f,colorchannelmixer=rr=1:gg=0.45:bb=0.22,format=gbrpf32le[%sh]" % (target, sigma, target),
            "[%sa]format=gbrpf32le[%sc]" % (target, target),
            # The vignette works on the YUV picture: on 8-bit RGB it doubled SH060's pure black (2026-11-27).
            "[%sc][%sh]blend=all_mode=screen:all_opacity=%.3f,format=yuv420p,vignette=angle=%.3f[%s]" % (target, target, 0.55 * film, angle, target)]


def lift_graph(source, target, lift):
    """A shadow lift over [source] as [target]: black rises to lift and the curve meets the picture again by the
    mid-tones, highlights untouched. Float RGB like the other finishing blends. The user found Finish's blacks still
    too deep (2026-11-27); on The Last Crossing 0.03 to 0.05 opened coats, hair and wood without going milky and 0.07
    turned grey, so Finish uses 0.04."""
    if lift <= 0:
        return []
    points = "0/%.3f 0.1/%.3f 0.25/%.3f 0.5/0.5 1/1" % (lift, 0.1 + 0.6 * lift, 0.25 + 0.2 * lift)
    return ["[%s]format=gbrpf32le,curves=all='%s',format=yuv420p[%s]" % (source, points, target)]


def finish_video(project, chains, video, width=1920, height=1088):
    """The shadow lift, the soft finish, film detail, then grain, over the whole cut, after the VFX clips. Returns the
    label of the picture to map."""
    lift = lift_graph(video, "cflift", float((project.get("grade") or {}).get("lift") or 0.0))
    if lift:
        chains.extend(lift)
        video = "cflift"
    soft = soft_graph(video, "cfsoft", width, soft_amount(project))
    if soft:
        chains.extend(soft)
        video = "cfsoft"
    film = film_graph(video, "cffilm", width, float((project.get("grade") or {}).get("film") or 0.0), height=height)
    if film:
        chains.extend(film)
        video = "cffilm"
    grain = float((project.get("grade") or {}).get("grain") or 0.0)
    pieces = grain_graph(video, "cfgrain", width, height, grain)
    if not pieces:
        return video
    chains.extend(pieces)
    return "cfgrain"


# ---- matching -------------------------------------------------------------------------------------------------------
# Every clip gets a LUT that moves its colour statistics onto the reference's in Lab (Reinhard et al. 2001): the mean
# and spread of lightness and of the two colour axes. strength mixes the result with no change, so a night shot keeps
# some of its night.

def _lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


_M = None


def _matrices():
    global _M
    if _M is None:
        to_xyz = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
        _M = (to_xyz, np.linalg.inv(to_xyz), np.array([0.95047, 1.0, 1.08883]))
    return _M


def rgb_to_lab(rgb):
    to_xyz, _, white = _matrices()
    xyz = _lin(rgb) @ to_xyz.T / white
    f = np.where(xyz > 216 / 24389.0, np.cbrt(xyz), (24389 / 27.0 * xyz + 16) / 116.0)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def lab_to_rgb(lab):
    _, to_rgb, white = _matrices()
    fy = (lab[..., 0] + 16) / 116.0
    f = np.stack([fy + lab[..., 1] / 500.0, fy, fy - lab[..., 2] / 200.0], -1)
    xyz = np.where(f ** 3 > 216 / 24389.0, f ** 3, (116 * f - 16) / (24389 / 27.0)) * white
    return _srgb(xyz @ to_rgb.T)


def stats(pixels):
    """Mean and spread of Lab over pixels (an N x 3 array of 0..255 RGB), ignoring the outer 1 % of lightness."""
    arr = np.asarray(pixels, dtype=np.float64).reshape(-1, 3)
    if len(arr) == 0:
        raise ValueError("empty frame sample")
    lab = rgb_to_lab(arr / 255.0)
    low, high = np.percentile(lab[:, 0], [1, 99])
    keep = lab[(lab[:, 0] >= low) & (lab[:, 0] <= high)]
    if len(keep) < 16:
        keep = lab
    return keep.mean(0).tolist(), np.maximum(keep.std(0), 1e-3).tolist()


SHADOW_GUARD_L = 30.0   # Lab lightness below which a match darkens less and less, quadratically, nothing at black
_L_GRID = None


def match_cube(source, reference, strength, size=LUT_SIZE, colour=1.0, spread_max=2.0, spread_min=0.5):
    """A .cube that moves a clip with Lab stats source onto reference, with monotone shadow-guarded lightness."""
    global _L_GRID
    (ms, ss), (mr, sr) = source, reference
    ms, ss, mr, sr = (np.array(v) for v in (ms, ss, mr, sr))
    scale = np.clip(sr / ss, spread_min, spread_max)
    rgb = _ident_grid(size)
    lab = rgb_to_lab(rgb)
    move = ((lab - ms) * scale + mr - lab) * np.array([1.0, colour, colour])
    near_black = np.clip(lab[:, 0] / SHADOW_GUARD_L, 0, 1) ** 2
    if _L_GRID is None:
        _L_GRID = np.linspace(0.0, 100.0, 257)
    g_move = ((_L_GRID - ms[0]) * scale[0] + mr[0] - _L_GRID) * strength
    g_guard = np.clip(_L_GRID / SHADOW_GUARD_L, 0.0, 1.0) ** 2
    g_out = _L_GRID + np.where(g_move < 0.0, g_move * g_guard, g_move)
    g_mono = np.maximum(0.0, np.maximum.accumulate(g_out))
    l_out = np.interp(np.clip(lab[:, 0], 0.0, 100.0), _L_GRID, g_mono)
    ab_out = lab[:, 1:] + move[:, 1:] * (near_black[:, None] * strength)
    out = lab_to_rgb(np.column_stack([l_out, ab_out]))
    return write_cube(size, out, "match %d%%" % int(round(strength * 100)))


def typical(measured):
    """The clip whose Lab mean lies nearest the median of all clips' means: the shot most like the film as a whole,
    which Finish takes as its reference when none is chosen. measured is {clip: (mean, spread)}."""
    ids = list(measured)
    means = np.array([measured[i][0] for i in ids])
    return ids[int(np.argmin(((means - np.median(means, 0)) ** 2).sum(1)))]


def cube_name(clip_id, reference, strength, take, colour=1.0, spread_max=2.0, spread_min=0.5):
    key = "%s|%s|%.3f|%s|guard" % (clip_id, reference, strength, take) + ("" if colour == 1.0 else "|colour %.3f" % colour) \
        + ("" if spread_max == 2.0 else "|spread %.2f" % spread_max) + ("" if spread_min == 0.5 else "|floor %.2f" % spread_min)
    return "match_%s.cube" % hashlib.sha1(key.encode()).hexdigest()[:12]

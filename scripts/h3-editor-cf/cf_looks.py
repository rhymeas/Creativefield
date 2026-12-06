"""CreativeField house looks: grading LUTs the Film Studio brings with it, so a film can be finished without a LUT
from elsewhere (user 2026-11-27: "what about the LUTs?"). Each look is computed, not copied, so it carries no
third-party licence; the Grade dialog offers them beside an uploaded .cube, and Finish (cf_api.finish) uses NATURAL.

Every look works on the display picture (sRGB, 0..1) and keeps hue: a tone curve on lightness, saturation around
lightness (skin hues kept closer to their own), then a faint split tone (one tint in the shadows, one in the
highlights). They are deliberately small moves, after the Natural Epic rules: motivated light, natural colour,
no stock-photo saturation; the match LUT has already made the shots agree before the look is laid on.
"""
try:
    from . import cf_grade
except ImportError:      # the tests import the modules from the folder itself
    import cf_grade

np = cf_grade.np

# name: (title, toe lift, contrast, shoulder, saturation, skin keeps, shadow tint RGB, highlight tint RGB)
LOOKS = {
    "natural": ("Natural", 0.012, 0.18, 0.10, 0.90, 0.6, (-0.006, 0.0, 0.010), (0.010, 0.004, -0.008)),
    "night": ("Night", 0.006, 0.22, 0.12, 0.78, 0.5, (-0.012, 0.0, 0.018), (0.004, 0.004, 0.0)),
    "golden": ("Golden", 0.014, 0.14, 0.12, 0.95, 0.6, (0.004, -0.002, -0.008), (0.016, 0.007, -0.011)),
    "faded": ("Faded", 0.050, 0.06, 0.16, 0.82, 0.5, (-0.004, 0.0, 0.006), (0.006, 0.004, 0.0)),
}
NATURAL = "natural"


def _curve(y, toe, contrast, shoulder):
    """Lightness 0..1 through a gentle S: contrast around the middle, a lifted toe and a rolled-off shoulder."""
    s = y + contrast * (y - 0.5) * (1 - np.abs(2 * y - 1))          # more contrast in the mids, none at the ends
    s = np.where(s > 0.75, 0.75 + (s - 0.75) * (1 - shoulder * (s - 0.75) / 0.25), s)   # highlights roll off
    return toe + (1 - toe) * np.clip(s, 0, 1)


def _skin(rgb):
    """0..1, how close each colour is to a skin hue (orange, 15 to 50 degrees) with some saturation."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    high, low = rgb.max(-1), rgb.min(-1)
    chroma = high - low
    hue = np.degrees(np.arctan2(np.sqrt(3) * (g - b), 2 * r - g - b)) % 360
    near = np.clip(1 - np.abs(hue - 32) / 22, 0, 1)
    return near * np.clip(chroma / 0.12, 0, 1) * (r >= g)


_LOOK_CUBE_CACHE = {}


def _look_array(name, size=cf_grade.LUT_SIZE):
    if np is None:
        raise ValueError("house looks need numpy in the worker")
    _, toe, contrast, shoulder, saturation, keeps, low_tint, high_tint = LOOKS[name]
    rgb = cf_grade._ident_grid(size)
    y = rgb @ np.array([0.2126, 0.7152, 0.0722])
    toned = _curve(y, toe, contrast, shoulder)
    ratio = np.where(y > 1e-4, toned / np.maximum(y, 1e-4), 1.0)[:, None]
    out = np.where(y[:, None] > 1e-4, rgb * ratio, toned[:, None] + 0 * rgb)
    amount = saturation + (1 - saturation) * keeps * _skin(rgb)   # skin keeps more of its own colour
    out = toned[:, None] + (out - toned[:, None]) * amount[:, None]
    out = out + np.array(low_tint) * ((1 - toned) ** 2)[:, None] + np.array(high_tint) * (toned ** 2)[:, None]
    return np.clip(out, 0, 1)


def look_rows(name, size=cf_grade.LUT_SIZE):
    """The look's .cube rows, red changing fastest."""
    return _look_array(name, size).tolist()


def look_cube(name):
    """The look as .cube text, titled with its name."""
    if name not in LOOKS:
        raise ValueError("look is one of %s" % ", ".join(LOOKS))
    cached = _LOOK_CUBE_CACHE.get(name)
    if cached is None:
        cached = cf_grade.write_cube(cf_grade.LUT_SIZE, _look_array(name), "CreativeField " + LOOKS[name][0])
        _LOOK_CUBE_CACHE[name] = cached
    return cached


def file_name(name):
    return "cf_look_%s.cube" % name

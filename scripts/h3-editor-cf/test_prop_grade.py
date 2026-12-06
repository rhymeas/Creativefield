"""Property-based tests for cf_grade and cf_looks (BUG-7.1, 7.2, grade bounds & monotonicity)."""
import os
import tempfile
import numpy as np
import pytest
import cf_grade
import cf_looks
from _prop import floats, given, ints, lists, sampled_from


@given(ints(2, 5), lists(floats(-0.5, 1.5), min_len=24, max_len=24), seed=0x42)
def test_prop_cube_roundtrip_and_bounds(size, seed_vals):
    """write_cube clamps to [0, 1] and read_cube parses exact row count within %.6f rounding."""
    n = size ** 3
    arr = np.clip(np.resize(np.asarray(seed_vals, dtype=np.float64), (n, 3)), 0.0, 1.0)
    text = cf_grade.write_cube(size, arr.tolist())
    got_size, got_rows = cf_grade.read_cube(text)
    assert got_size == size
    assert len(got_rows) == n
    got_arr = np.asarray(got_rows, dtype=np.float64)
    assert np.all((got_arr >= 0.0) & (got_arr <= 1.0))
    assert np.max(np.abs(got_arr - arr)) < 2e-6


def test_prop_cube_rejects_malformed_and_empty_stats():
    """read_cube rejects 1D/bad counts; stats([]) raises ValueError cleanly."""
    with pytest.raises(ValueError):
        cf_grade.read_cube("LUT_1D_SIZE 4\n0 0 0\n")
    with pytest.raises(ValueError):
        cf_grade.read_cube("LUT_3D_SIZE 2\n0 0 0\n")
    with pytest.raises(ValueError):
        cf_grade.stats([])


@given(floats(0.0, 1.0))
def test_prop_blended_linear_interpolation(strength):
    """blended(path, s) interpolates linearly between identity LUT and source LUT in [0, 1]."""
    size = 3
    ident = cf_grade._ident_grid(size)
    src = np.clip(1.0 - ident, 0.0, 1.0)
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "inv.cube")
        with open(path, "w", encoding="utf-8") as f:
            f.write(cf_grade.write_cube(size, src))
        out_path = cf_grade.blended(path, strength)
        if strength >= 0.999:
            assert out_path == path
        else:
            with open(out_path, encoding="utf-8") as f:
                _, got = cf_grade.read_cube(f.read())
            expected = ident + (src - ident) * strength
            assert np.max(np.abs(np.asarray(got) - expected)) < 2e-5


@given(
    floats(15.0, 85.0), floats(5.0, 30.0),
    floats(5.0, 85.0), floats(5.0, 30.0),
    floats(0.0, 1.0),
)
def test_prop_match_cube_monotone_and_shadow_guard(ms_l, ss_l, mr_l, sr_l, strength):
    """BUG-7.2 & shadow guard: match_cube preserves neutral monotonicity and protects crushed blacks."""
    text = cf_grade.match_cube(([ms_l, 0.0, 0.0], [ss_l, 8.0, 8.0]), ([mr_l, 0.0, 0.0], [sr_l, 8.0, 8.0]), strength, size=9)
    size, rows = cf_grade.read_cube(text)
    arr = np.asarray(rows, dtype=np.float64).reshape(size, size, size, 3)
    assert np.all((arr >= 0.0) & (arr <= 1.0))
    # Neutral ramp: arr[i, i, i] corresponds to input r=g=b=i/(size-1)
    neutral = np.array([arr[i, i, i] for i in range(size)])
    luma_out = cf_grade.rgb_to_lab(neutral)[:, 0]
    assert np.all(np.diff(luma_out) >= -0.05)  # monotone non-decreasing lightness up to 6-digit LUT rounding
    ident_ramp = np.linspace(0.0, 1.0, size)[:, None] * np.ones((1, 3))
    luma_in = cf_grade.rgb_to_lab(ident_ramp)[:, 0]
    dark = luma_in < 10.0
    assert np.all(luma_out[dark] >= luma_in[dark] - 2.5)


@given(floats(0.0, 0.3), floats(0.0, 1.0), floats(0.0, 0.15), floats(0.0, 1.0), sampled_from([320, 640, 1920]))
def test_prop_finish_graphs_bug_6_1_7_1_7_2(soft, film, lift, grain, width):
    """BUG-6.1, 7.1 & 7.2: float RGB soft/lift/film graphs, 4x halation downscale for >=640, tpad+shortest grain."""
    s_g = cf_grade.soft_graph("v", "s", width, soft)
    if soft <= 0:
        assert s_g == []
    else:
        assert "gbrpf32le" in s_g[0]
        assert "yuv420p" in s_g[-1]
    height = max(240, width * 9 // 16)
    f_g = cf_grade.film_graph("v", "f", width, film, height=height)
    if film > 0:
        joined = ";".join(f_g)
        assert "vignette=" in joined and "yuv420p" in joined
        assert "scale2ref" not in joined
        if width >= 640:
            assert "iw/4" in joined and f"scale={width}:{height}:flags=bilinear" in joined
    l_g = cf_grade.lift_graph("v", "l", lift)
    if lift > 0:
        assert "[cflift]" in cf_grade.lift_graph("v", "cflift", lift)[0]
    g_g = cf_grade.grain_graph("v", "g", width, height, grain)
    if grain > 0:
        assert "tpad=stop_mode=clone" in ";".join(g_g) and "shortest=1" in ";".join(g_g)


@given(sampled_from(list(cf_looks.LOOKS)))
def test_prop_house_looks_cached_and_bounded(name):
    """House look cubes are strictly in [0, 1] and memoized consistently."""
    c1 = cf_looks.look_cube(name)
    c2 = cf_looks.look_cube(name)
    assert c1 is c2
    size, rows = cf_grade.read_cube(c1)
    assert size == cf_grade.LUT_SIZE
    arr = np.asarray(rows)
    assert np.all((arr >= 0.0) & (arr <= 1.0))

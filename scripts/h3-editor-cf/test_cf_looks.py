"""House looks (cf_looks) and Finish's reference choice (cf_grade.typical). Run: python test_cf_looks.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cf_grade  # noqa: E402
import cf_looks  # noqa: E402

np = cf_grade.np
SIZE = cf_grade.LUT_SIZE


def at(rows, r, g, b):
    """The looked-up colour of grid point (r, g, b), red changing fastest."""
    return np.array(rows[r + g * SIZE + b * SIZE * SIZE])


def saturation(c):
    return float(c.max() - c.min())


def test_every_look_is_a_valid_cube():
    for name in cf_looks.LOOKS:
        size, rows = cf_grade.read_cube(cf_looks.look_cube(name))
        assert size == SIZE and len(rows) == SIZE ** 3, name


def test_greys_stay_grey_and_get_brighter_in_order():
    for name in cf_looks.LOOKS:
        rows = cf_looks.look_rows(name)
        greys = [at(rows, i, i, i) for i in range(SIZE)]
        lightness = [float(c @ [0.2126, 0.7152, 0.0722]) for c in greys]
        assert all(b > a for a, b in zip(lightness, lightness[1:])), name + " is not monotone"
        assert max(saturation(c) for c in greys) < 0.03, name + " tints the greys too much"
        assert 0.0 < lightness[0] < 0.06, name + " black"            # the toe lifts black a little, never to grey
        assert 0.9 < lightness[-1] <= 1.0, name + " white"           # the shoulder rolls white off a little


def test_natural_is_a_small_move():
    rows = np.array(cf_looks.look_rows("natural"))
    axis = np.linspace(0, 1, SIZE)
    b, g, r = np.meshgrid(axis, axis, axis, indexing="ij")
    ident = np.stack([r, g, b], -1).reshape(-1, 3)
    assert float(np.abs(rows - ident).mean()) < 0.05


def test_skin_keeps_more_of_its_colour_than_a_blue():
    rows = cf_looks.look_rows("natural")
    skin_in, blue_in = (24, 17, 13), (10, 15, 24)          # grid points: a warm skin tone and a sky blue
    skin_out, blue_out = at(rows, *skin_in), at(rows, *blue_in)
    keep = lambda before, after: saturation(after) / saturation(np.array(before) / (SIZE - 1.0))
    assert keep(skin_in, skin_out) > keep(blue_in, blue_out)


def test_unknown_look_is_refused():
    try:
        cf_looks.look_cube("teal-orange")
    except ValueError as error:
        assert "natural" in str(error)
    else:
        raise AssertionError("an unknown look was accepted")


def test_typical_takes_the_shot_nearest_the_middle():
    measured = {"dark": ([20, 0, -5], [9, 3, 3]), "middle": ([45, 2, 2], [12, 4, 4]), "bright": ([70, 4, 8], [10, 4, 4]),
                "middle2": ([48, 3, 3], [12, 4, 4])}
    assert cf_grade.typical(measured) in ("middle", "middle2")
    assert cf_grade.typical({"only": ([50, 0, 0], [10, 2, 2])}) == "only"


def test_finish_match_keeps_a_shots_own_colour():
    warm, blue = ([45, 12, 22], [14, 6, 8]), ([50, -4, -12], [16, 4, 6])      # a lamp-lit face, a blue deck
    full = np.array(cf_grade.read_cube(cf_grade.match_cube(warm, blue, 1.0))[1])
    kept = np.array(cf_grade.read_cube(cf_grade.match_cube(warm, blue, 1.0, colour=0.0))[1])
    skin = (24 + 17 * SIZE + 13 * SIZE * SIZE)                                  # a warm skin tone's grid point
    lab = lambda rows: cf_grade.rgb_to_lab(rows[skin])
    source = cf_grade.rgb_to_lab(np.array([24, 17, 13]) / (SIZE - 1.0))
    assert lab(full)[2] < source[2] - 10, "a full match should cool the skin"
    assert abs(lab(kept)[1] - source[1]) < 3 and abs(lab(kept)[2] - source[2]) < 3, "colour 0 keeps the skin's colour"
    assert abs(lab(kept)[0] - lab(full)[0]) < 1.0, "lightness matches either way"
    assert cf_grade.cube_name("c", "r", 0.6, "t") != cf_grade.cube_name("c", "r", 0.6, "t", 0.4)


def test_finish_match_never_burns_shadows_or_adds_contrast():
    flat, contrasty = ([60, 4, 10], [8, 3, 4]), ([45, 0, -6], [20, 6, 9])      # a soft bright shot, a hard reference
    rows = np.array(cf_grade.read_cube(cf_grade.match_cube(flat, contrasty, 1.0, spread_max=1.0))[1])
    axis = np.linspace(0, 1, SIZE)
    b, g, r = np.meshgrid(axis, axis, axis, indexing="ij")
    ident = np.stack([r, g, b], -1).reshape(-1, 3)
    l_in, l_out = cf_grade.rgb_to_lab(ident)[:, 0], cf_grade.rgb_to_lab(rows)[:, 0]
    dark = l_in < 10
    assert (l_out[dark] >= l_in[dark] - 2.5).all(), "a match burned the shadows"
    assert (l_out[l_in < 3] >= l_in[l_in < 3] - 0.5).all(), "a match moved black"
    greys = [at(rows, i, i, i) for i in range(SIZE)]
    spread_in = np.std(axis); spread_out = np.std([float(c @ [0.2126, 0.7152, 0.0722]) for c in greys])
    assert spread_out <= spread_in * 1.02, "Finish's match added contrast"
    pale = np.array(cf_grade.read_cube(cf_grade.match_cube(contrasty, flat, 1.0, spread_min=0.85, spread_max=1.0))[1])
    spread_pale = np.std([float(at(pale, i, i, i) @ [0.2126, 0.7152, 0.0722]) for i in range(SIZE)])
    assert spread_pale >= spread_in * 0.8, "Finish's match flattened a shot"


def test_match_lut_only_fits_the_takes_it_was_measured_on():
    lut = {"file": "m.cube", "take": "t1", "reference_take": "r1"}
    shot = {"id": "c", "takes": [{"id": "t1"}], "grade": {"match_lut": lut}}
    ref = {"id": "r", "takes": [{"id": "r1"}]}
    project = {"grade": {"match": {"reference": "r", "strength": 0.35}}, "clips": [shot, ref]}
    assert cf_grade.settings(project, shot)["match_lut"] == lut
    shot["takes"].append({"id": "t2"})                       # a final lands and is shown: the draft's LUT is stale
    assert cf_grade.settings(project, shot)["match_lut"] is None
    shot["active"] = "t1"                                    # back on the measured take
    assert cf_grade.settings(project, shot)["match_lut"] == lut
    ref["takes"].append({"id": "r2"})                        # the reference changed under it
    assert cf_grade.settings(project, shot)["match_lut"] is None
    old = {"id": "o", "takes": [{"id": "x"}], "grade": {"match_lut": {"file": "old.cube"}}}
    assert cf_grade.settings(project, old)["match_lut"] == {"file": "old.cube"}
    assert cf_grade._asset(lut, "match_lut") == {"file": "m.cube", "take": "t1", "reference_take": "r1"}


def test_export_finishes_when_needed():
    active = lambda clip: (clip.get("takes") or [None])[-1]
    shot = {"id": "c", "takes": [{"id": "t1"}], "grade": {"match_lut": {"file": "m.cube", "take": "t1", "reference_take": "r1"}}}
    ref = {"id": "r", "takes": [{"id": "r1"}]}
    project = {"grade": {"match": {"reference": "r", "strength": 0.35}}, "clips": [shot, ref],
               "timeline": [{"clip": "c"}, {"clip": "r"}]}
    assert not cf_grade.finish_needed(project, active)
    shot["takes"].append({"id": "t2"})                                   # a final landed
    assert cf_grade.finish_needed(project, active)
    assert cf_grade.finish_needed({"clips": [], "timeline": []}, active)  # never graded: the house finish
    assert not cf_grade.finish_needed({"grade": {"look_strength": 0.5}, "clips": [shot], "timeline": [{"clip": "c"}]}, active)


def test_finish_lifts_shadows_and_leaves_highlights():
    assert cf_grade.lift_graph("a", "b", 0) == []
    piece = cf_grade.lift_graph("a", "b", 0.04)[0]
    assert "format=gbrpf32le" in piece and "0/0.040" in piece and "0.5/0.5 1/1" in piece
    chains = []
    assert cf_grade.finish_video({"grade": {"lift": 0.04, "soft": 0.1}}, chains, "v") == "cfsoft"
    assert chains[0].startswith("[v]") and "[cflift]" in chains[0] and chains[1].startswith("[cflift]")   # lift first
    assert cf_grade.clean_project_grade({"lift": 0.04}, set())["lift"] == 0.04


def test_finishing_filters_blend_in_float_rgb():
    for graph in (cf_grade.soft_graph("a", "s", 1920, 0.1), cf_grade.film_graph("a", "f", 1920, 0.2)):
        text = ";".join(graph)
        assert "format=gbrp," not in text and "format=gbrp[" not in text, text
    assert ";".join(cf_grade.film_graph("a", "f", 1920, 0.2)).index("format=yuv420p") < ";".join(cf_grade.film_graph("a", "f", 1920, 0.2)).index("vignette")


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)

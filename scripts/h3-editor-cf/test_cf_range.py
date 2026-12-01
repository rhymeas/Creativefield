"""The ruler's In and Out set the export range (cf_api.export_range). Run with any Python 3:
python scripts/h3-editor-cf/test_cf_range.py"""
import os
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

# cf_api imports the editor's package modules; only export_range is tested here, so it is read on its own.
source = open(os.path.join(HERE, "cf_api.py"), encoding="utf-8").read()
start = source.index("def export_range(project, store):")
end = source.index("\nasync def export_nle", start)
space = {}
exec(source[start:end], space)
export_range = space["export_range"]


class Store:
    """scene_end and slice_project as the editor has them, reduced to what the range needs."""
    sliced = None

    @staticmethod
    def scene_end(project):
        return max((i["start"] + i["out"] - i["in"] for i in project["timeline"]), default=0)

    @classmethod
    def slice_project(cls, project, first, last):
        cls.sliced = (first, last)
        return dict(project, timeline=[], sliced=(first, last))


def project(**more):
    return dict({"timeline": [{"start": 0, "in": 0, "out": 100}, {"start": 100, "in": 0, "out": 50}]}, **more)


def test_no_range_or_the_whole_cut_exports_as_it_is():
    p = project()
    assert export_range(p, Store) is p
    whole = project(cf_export_range={"in": 0, "out": 150})
    assert export_range(whole, Store) is whole


def test_in_and_out_cut_the_project_and_the_range_is_gone_after():
    part = export_range(project(cf_export_range={"in": 24, "out": 120}), Store)
    assert part["sliced"] == (24, 120) and "cf_export_range" not in part
    assert export_range(part, Store) is part   # applying it twice changes nothing


def test_a_missing_end_follows_the_cut_and_out_never_passes_it():
    assert export_range(project(cf_export_range={"out": 60}), Store)["sliced"] == (0, 60)
    assert export_range(project(cf_export_range={"in": 30}), Store)["sliced"] == (30, 150)
    assert export_range(project(cf_export_range={"in": 30, "out": 999}), Store)["sliced"] == (30, 150)


def test_an_empty_or_broken_range_exports_the_whole_cut():
    for broken in ({"in": 80, "out": 80}, {"in": 90, "out": 10}, {"in": "x"}, "nonsense"):
        p = project(cf_export_range=broken)
        assert export_range(p, Store) is p, broken


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)

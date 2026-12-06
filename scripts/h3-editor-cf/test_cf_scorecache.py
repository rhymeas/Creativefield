"""Scores kept across worker restarts (cf_scorecache.py). Run: python -m pytest scripts/h3-editor-cf/test_cf_scorecache.py"""
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cf_scorecache  # noqa: E402

KEY = ("/renders/Film_v1/clips/c1_t1.mp4", 1796345395.1234567, 88, "/renders/c2_t2.mp4", 1796345396.5, 0)


def test_a_restarted_worker_finds_the_scores_it_had():
    with tempfile.TemporaryDirectory() as folder:
        first = cf_scorecache.Store("cut", folder)
        first[KEY] = {"score": 0.8123, "judge": "smooth", "move": (0.1, -0.2, 0.0)}
        first[("cut",) + KEY] = [{"at": 3, "drop": 0.4}]
        again = cf_scorecache.Store("cut", folder)
        assert KEY in again and again[KEY]["score"] == 0.8123 and again[KEY]["move"] == [0.1, -0.2, 0.0]
        assert again[("cut",) + KEY] == [{"at": 3, "drop": 0.4}]


def test_numpy_numbers_are_kept_and_strange_values_stay_in_memory_only():
    class Number:   # what a numpy float looks like to the store
        def item(self):
            return 0.25
    with tempfile.TemporaryDirectory() as folder:
        store = cf_scorecache.Store("sound", folder)
        store[("a", 1.0)] = {"score": Number()}
        store[("b", 2.0)] = {"score": object()}
        assert ("b", 2.0) in store
        again = cf_scorecache.Store("sound", folder)
        assert again[("a", 1.0)] == {"score": 0.25} and ("b", 2.0) not in again


def test_a_cut_short_line_is_skipped_and_the_file_is_trimmed():
    with tempfile.TemporaryDirectory() as folder:
        old = cf_scorecache.LIMIT
        cf_scorecache.LIMIT = 3
        try:
            store = cf_scorecache.Store("fine", folder)
            for i in range(10):
                store[("clip", i)] = {"fine": i}
            with open(store.path, "a", encoding="utf-8") as file:
                file.write('[["clip", 99], {"fine"')
            again = cf_scorecache.Store("fine", folder)
            assert len(again) <= 3 and again[("clip", 9)] == {"fine": 9} and ("clip", 99) not in again
            with open(store.path, encoding="utf-8") as file:
                assert sum(1 for _ in file) <= 2 * 3 + 2
        finally:
            cf_scorecache.LIMIT = old


def test_cf_api_uses_dict_assignment_on_stats_cache():
    text = open(os.path.join(HERE, "cf_api.py"), encoding="utf-8").read()
    assert "_STATS_CACHE.put(" not in text
    assert "_STATS_CACHE[cache_key] = result" in text

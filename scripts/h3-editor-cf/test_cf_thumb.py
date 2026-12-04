"""Tile thumbnails for the Film Studio (cf_thumb.py). Run: python -m pytest scripts/h3-editor-cf/test_cf_thumb.py"""
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cf_thumb  # noqa: E402
from PIL import Image  # noqa: E402


def picture(folder, name, size, mode="RGB"):
    path = os.path.join(folder, name)
    Image.new(mode, size, (200, 80, 40, 128) if mode == "RGBA" else (200, 80, 40)).save(path)
    return path


def test_widths_round_up_to_a_kept_size():
    assert [cf_thumb.width_for(w) for w in (1, 256, 300, 512, 900, 5000, None, "x")] == [256, 256, 512, 512, 1024, 1024, 1024, 1024]


def test_a_large_picture_gets_a_small_cached_webp_and_keeps_transparency():
    with tempfile.TemporaryDirectory() as out:
        source = picture(out, "fjord.png", (4096, 2304), "RGBA")
        made = cf_thumb.thumb_path(source, 256, out)
        assert made.endswith(".webp") and os.path.dirname(os.path.dirname(made)).endswith(cf_thumb.CACHE)
        with Image.open(made) as thumb:
            assert thumb.size == (256, 144) and thumb.mode == "RGBA"
        stamp = os.stat(made).st_mtime_ns
        assert cf_thumb.thumb_path(source, 256, out) == made and os.stat(made).st_mtime_ns == stamp


def test_a_changed_picture_gets_a_new_thumbnail_and_a_small_one_is_served_as_it_is():
    with tempfile.TemporaryDirectory() as out:
        source = picture(out, "captain.png", (2000, 3000))
        first = cf_thumb.thumb_path(source, 512, out)
        os.utime(source, ns=(os.stat(source).st_atime_ns, os.stat(source).st_mtime_ns + 10**9))
        assert cf_thumb.thumb_path(source, 512, out) != first
        small = picture(out, "icon.png", (200, 120))
        assert cf_thumb.thumb_path(small, 256, out) == small


def test_only_pictures():
    with tempfile.TemporaryDirectory() as out:
        clip = os.path.join(out, "c1.mp4")
        open(clip, "wb").write(b"0")
        try:
            cf_thumb.thumb_path(clip, 256, out)
        except ValueError:
            return
        raise AssertionError("a video got a thumbnail")

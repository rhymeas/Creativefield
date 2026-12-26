"""apply.py on the real pinned H3 Editor: applies completely, twice is once, and a source that does not fit is left
exactly as it was. The source is fetched once from the pinned commit; offline the test says so and skips.
CREATIVEFIELD_H3_SOURCE=<folder with that commit> uses a local copy instead.
Run: python -m pytest scripts/h3-editor-cf/test_apply_source.py"""
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import urllib.request

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import apply  # noqa: E402


def pin():
    with open(os.path.join(HERE, "..", "..", "engine", "engine-manifest.json"), encoding="utf-8") as file:
        return json.load(file)["filmStudio"]["editor"]


@pytest.fixture(scope="module")
def source(tmp_path_factory):
    local = os.environ.get("CREATIVEFIELD_H3_SOURCE")
    if local:
        return local
    editor = pin()
    url = editor["repo"].replace("https://github.com/", "https://codeload.github.com/") + "/tar.gz/" + editor["commit"]
    try:
        data = urllib.request.urlopen(url, timeout=60).read()
    except OSError as error:
        pytest.skip(f"the pinned H3 Editor could not be fetched ({error}); set CREATIVEFIELD_H3_SOURCE")
    folder = tmp_path_factory.mktemp("source")
    with tarfile.open(fileobj=io.BytesIO(data)) as archive:
        archive.extractall(folder, filter="data")
    return str(next(folder.iterdir()))


def snapshot(folder):
    found = {}
    for base, dirs, files in os.walk(folder):
        dirs[:] = [d for d in dirs if d not in (".git", "__pycache__")]
        for name in files:
            path = os.path.join(base, name)
            with open(path, "rb") as file:
                found[os.path.relpath(path, folder).replace(os.sep, "/")] = file.read()
    return found


def copy(source, tmp_path):
    return shutil.copytree(source, tmp_path / "editor", ignore=shutil.ignore_patterns(".git", "__pycache__"))


def test_the_pin_is_a_full_commit():
    assert len(pin()["commit"]) == 40


def test_applies_completely_and_only_once(source, tmp_path):
    editor = str(copy(source, tmp_path))
    assert apply.apply(editor)
    first = snapshot(editor)
    assert b"CreativeField embed" in first["editor/index.html"]
    assert apply.apply(editor) == []
    assert snapshot(editor) == first


def test_windows_line_endings_give_the_same_editor(source, tmp_path):
    plain = str(copy(source, tmp_path / "a"))
    windows = str(copy(source, tmp_path / "b"))
    for name, data in snapshot(windows).items():
        if name.endswith((".py", ".js", ".css", ".html")):
            with open(os.path.join(windows, name), "wb") as file:
                file.write(data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n"))
    apply.apply(plain)
    apply.apply(windows)
    one, two = snapshot(plain), snapshot(windows)
    assert one.keys() == two.keys()
    assert [n for n in one if one[n].replace(b"\r\n", b"\n") != two[n].replace(b"\r\n", b"\n")] == []


def test_a_source_that_does_not_fit_is_left_untouched(source, tmp_path):
    editor = str(copy(source, tmp_path))
    path = os.path.join(editor, "editor", "editor.js")
    with open(path, encoding="utf-8") as file:
        text = file.read()
    with open(path, "w", encoding="utf-8") as file:
        file.write(text[: len(text) // 2])
    before = snapshot(editor)
    run = subprocess.run([sys.executable, "-B", os.path.join(HERE, "apply.py"), editor], capture_output=True, text=True)
    assert run.returncode != 0
    assert "Nothing was changed" in run.stdout + run.stderr
    assert snapshot(editor) == before

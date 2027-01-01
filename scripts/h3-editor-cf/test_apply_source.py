"""apply.py on the real pinned H3 Editor: applies completely, twice is once, and a source that does not fit is left
exactly as it was. The source is fetched once from the pinned commit; offline the test says so and skips, or fails when a release asks
(CREATIVEFIELD_H3_REQUIRED=1). CREATIVEFIELD_H3_SOURCE=<folder with that commit> uses a local copy instead; a release
takes only a git checkout of exactly that commit, without changes.
Run: python -m pytest scripts/h3-editor-cf/test_apply_source.py"""
import importlib
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import types
import urllib.request

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import apply  # noqa: E402


def pin():
    with open(os.path.join(HERE, "..", "..", "engine", "engine-manifest.json"), encoding="utf-8") as file:
        return json.load(file)["filmStudio"]["editor"]


def check_pinned(folder, commit):
    """Stops unless the folder is a git checkout of the pinned commit with nothing changed in it."""
    def git(*arguments):
        try:
            done = subprocess.run(["git", "-C", folder, *arguments], capture_output=True, text=True)
        except OSError:
            return None
        return done.stdout.strip() if done.returncode == 0 else None
    # --show-prefix is empty only at the top of a checkout: a folder inside another repository does not count.
    if git("rev-parse", "--show-prefix") != "" or git("rev-parse", "HEAD") != commit or git("status", "--porcelain") != "":
        pytest.fail(f"CREATIVEFIELD_H3_SOURCE is not the pinned H3 Editor: it must be a git checkout of commit {commit} with nothing changed.")


@pytest.fixture(scope="module")
def source(tmp_path_factory):
    local = os.environ.get("CREATIVEFIELD_H3_SOURCE")
    editor = pin()
    if local:
        if os.environ.get("CREATIVEFIELD_H3_REQUIRED"):
            check_pinned(local, editor["commit"])
        return local
    url = editor["repo"].replace("https://github.com/", "https://codeload.github.com/") + "/tar.gz/" + editor["commit"]
    try:
        data = urllib.request.urlopen(url, timeout=60).read()
    except OSError as error:
        stop = pytest.fail if os.environ.get("CREATIVEFIELD_H3_REQUIRED") else pytest.skip
        stop(f"the pinned H3 Editor could not be fetched ({error}); set CREATIVEFIELD_H3_SOURCE")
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


def patched_project(source, tmp_path):
    """The patched editor's project.py, imported as the package ComfyUI loads it as."""
    editor = str(copy(source, tmp_path))
    apply.apply(editor, lambda line: None)
    name = "h3_patched_%s" % tmp_path.name
    package = types.ModuleType(name)
    package.__path__ = [editor]
    sys.modules[name] = package
    return importlib.import_module(name + ".project")


def test_a_prompt_only_clip_renders_on_the_fl2va_without_a_ref2va(source, tmp_path):
    project = patched_project(source, tmp_path)
    fl2va = "minimax_h3_fl2va_pruned_int8_convrot.safetensors"
    there = {fl2va, "qwen3vl_32b_minimax_h3_int8_convrot.safetensors", "minimax_h3_video_vae_fp16.safetensors",
             "minimax_h3_audio_vae_fp32.safetensors"}
    film = project.new_project("Film")
    clip = {"id": "c1", "name": "Clip 1", "action": "A car on a coast road.", "seconds": 2}
    film["clips"] = [clip]
    graph = project.render_graph(film, "Film", clip, "t1", "draft", 1, available=there)
    assert graph["1"]["inputs"]["unet_name"] == fl2va
    assert graph["10"]["inputs"]["checkpoint"] == "fl2va"
    assert project.project_profile(film, there, clip)[0] == "h3"
    pictured = dict(clip, first={"file": "start.png", "subfolder": "", "type": "input"})
    with pytest.raises(ValueError, match="reference model \\(ref2va\\)"):
        project.render_graph(film, "Film", pictured, "t2", "draft", 1, available=there)


def run_on_patched_editor(source, tmp_path, script, modules, arguments):
    """Runs a .mjs of this folder on the patched editor.js, with copies of its modules."""
    editor = str(copy(source, tmp_path))
    apply.apply(editor, lambda line: None)
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    module = tmp_path / "cf"
    module.mkdir()
    (module / "package.json").write_text('{"type":"module"}', encoding="utf-8")
    for name in modules:
        shutil.copy(os.path.join(editor, "editor", name), module / name)
    run = subprocess.run([node, os.path.join(HERE, script), os.path.join(editor, "editor", "editor.js"), str(arguments(module))],
                         capture_output=True, text=True, timeout=60)
    assert run.returncode == 0, run.stdout + run.stderr


def test_footage_swapped_while_an_effect_renders_leaves_the_take_out_of_date(source, tmp_path):
    pytest.importorskip("aiohttp")
    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg is not installed")
    editor = str(copy(source, tmp_path))
    apply.apply(editor, lambda line: None)
    run = subprocess.run([sys.executable, "-B", os.path.join(HERE, "check_cf_effect_stamp.py"), editor, str(tmp_path / "data")],
                         capture_output=True, text=True, timeout=120)
    assert run.returncode == 0, run.stdout + run.stderr


def test_a_project_zip_keeps_the_whole_cut_and_opens_under_a_given_name(source, tmp_path):
    pytest.importorskip("aiohttp")
    editor = str(copy(source, tmp_path))
    apply.apply(editor, lambda line: None)
    run = subprocess.run([sys.executable, "-B", os.path.join(HERE, "check_cf_archive.py"), editor, str(tmp_path / "data")],
                         capture_output=True, text=True, timeout=120)
    assert run.returncode == 0, run.stdout + run.stderr


def test_the_patched_editor_neither_renders_twice_nor_leaves_unsaved_work(source, tmp_path):
    run_on_patched_editor(source, tmp_path, "test_cf_problem_editor.mjs", ("cf-problem.js", "cf-words.js"),
                          lambda module: module / "cf-problem.js")


def test_no_place_uses_the_open_project_after_a_wait_without_asking(source, tmp_path):
    run_on_patched_editor(source, tmp_path, "test_cf_owner_audit.mjs", (), lambda module: "")


def test_a_late_answer_never_changes_the_project_now_open(source, tmp_path):
    run_on_patched_editor(source, tmp_path, "test_cf_switch_editor.mjs", ("cf-problem.js", "cf-words.js", "cf-owner.js"),
                          lambda module: module)


def test_a_shot_without_a_take_has_the_draft_as_its_main_button(source, tmp_path):
    editor = copy(source, tmp_path)
    apply.apply(str(editor), log=lambda line: None)
    with open(os.path.join(editor, "editor", "editor.js"), encoding="utf-8") as file:
        assert 'const cfMain = clip.takes.length ? "final" : "draft";' in file.read()

"""The V2 picture track's export side (cf_v2, hooks_v2, cf_nle's V2 track). Run with any Python 3:

    python scripts/h3-editor-cf/test_cf_v2.py

The pure tests always run. When the installed editor is found (CREATIVEFIELD_H3_EDITOR, or
CREATIVEFIELD_H3_WORKER/custom_nodes/comfyui-h3-editor, or the usual folder beside this checkout), its Python files are
copied to a temp folder, hooks_v2 is applied there, and the patched export is compared with the unpatched one and run
with ffmpeg on generated clips (CREATIVEFIELD_FFMPEG, imageio-ffmpeg's binary, or ffmpeg on PATH). Nothing is written
to the editor folder.
"""
import array
import importlib.util
import math
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cf_nle  # noqa: E402
import cf_v2  # noqa: E402
import hooks_v2  # noqa: E402


class Store:
    """The few project.py names cf_v2 uses, with project.py's behaviour."""
    FPS = 24
    SOUND_FORMAT = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo"

    class cf_grade:
        @staticmethod
        def item_chain(project, clip):
            return ",lut3d=file='%s.cube',format=yuv420p" % clip["id"] if clip.get("grade") else ""

    @staticmethod
    def clean_speed(value):
        return 1.0 if value in (None, "") else float(value)

    @classmethod
    def item_length(cls, item):
        return max(1, int(round((item["out"] - item["in"]) / cls.clean_speed(item.get("speed")))))

    @staticmethod
    def tempo_chain(speed):
        return "" if speed == 1.0 else "atempo=%.5f" % speed

    @staticmethod
    def active_take(clip):
        takes = (clip or {}).get("takes") or []
        return takes[-1] if takes else None


FINISH = "fps=24,scale=64:36:force_original_aspect_ratio=increase,crop=64:36,setsar=1,format=yuv420p,settb=1/24"


def project_with(v2):
    clips = [{"id": c, "takes": [{"id": "t", "quality": "draft"}]} for c in ("a", "b", "c")]
    clips.append({"id": "d"})       # no take
    clips[1]["grade"] = {"exposure": 0.2}
    return {"clips": clips, "timeline": [{"id": "i1", "clip": "a", "start": 0, "in": 0, "out": 48}], "cf_v2": v2}


def test_a_v2_item_is_trimmed_graded_and_placed_on_whole_frames():
    chain = cf_v2.picture_chain(3, {"start": 10, "in": 2, "out": 14}, 1.0, FINISH, ",grade", 12)
    assert chain == ("[3:v]trim=start_frame=2:end_frame=14,setpts=(PTS-STARTPTS)/1.00000," + FINISH +
                     ",grade,trim=end_frame=12,setpts=PTS-STARTPTS+10[cf2v3]")
    assert cf_v2.overlay_chain("k1v", 3, 10, 12, 24) == \
        "[k1v][cf2v3]overlay=eof_action=pass:enable='between(t,0.39583,0.89583)',settb=1/24[cf2o3]"


def test_a_v2_sound_is_trimmed_like_a_timeline_item_and_delayed_in_samples():
    chain = cf_v2.sound_chain(3, {"start": 10, "in": 24, "out": 48}, "atempo=2.00000", 12, 24, "SND")
    assert chain == ("[3:a]atrim=start=1.00000:end=2.00000,asetpts=PTS-STARTPTS,atempo=2.00000,atrim=end=0.50000,SND,"
                     "adelay=20000S:all=1[cf2a3]")


def test_lay_cuts_at_the_end_skips_missing_takes_and_mutes():
    v2 = [{"id": "x", "clip": "b", "start": 10, "in": 0, "out": 12},
          {"id": "y", "clip": "c", "start": 40, "in": 0, "out": 24, "muted": True},     # runs 16 frames past the end
          {"id": "z", "clip": "d", "start": 20, "in": 0, "out": 5},                     # no take
          {"id": "w", "clip": "a", "start": 48, "in": 0, "out": 5}]                     # starts where the cut ends
    args, chains = [], []
    video, sounds, inputs = cf_v2.lay(project_with(v2), Store, args, chains, {"a": "A", "b": "B", "c": "C"}, "k0v", 48, FINISH, 2)
    assert args == ["-i", "B", "-i", "C"] and inputs == 2
    assert video == "cf2o3" and sounds == ["cf2a2"]       # the muted one gets no sound
    assert "lut3d=file='b.cube'" in chains[0] and "trim=end_frame=12," in chains[0]
    assert chains[1].startswith("[k0v][cf2v2]overlay") and chains[2].startswith("[2:a]")
    assert "trim=end_frame=8,setpts=PTS-STARTPTS+40[cf2v3]" in chains[3]          # cut at frame 48
    assert chains[4].startswith("[cf2o2][cf2v3]overlay") and len(chains) == 5


def test_no_v2_adds_nothing():
    for v2 in (None, []):
        args, chains = ["ffmpeg"], ["x"]
        assert cf_v2.lay(project_with(v2), Store, args, chains, {"a": "A"}, "k0v", 48, FINISH, 1) == ("k0v", [], 0)
        assert args == ["ffmpeg"] and chains == ["x"]
        assert cf_v2.plan(project_with(v2), Store, 48) == {}
    assert cf_v2.items({"cf_v2": [{"clip": "a", "start": "x", "in": 0, "out": 2}, "junk", {"clip": "a", "start": 0, "in": 3, "out": 3}]}) == []


def test_plan_counts_clips_drafts_and_missing_takes():
    v2 = [{"clip": "b", "start": 10, "in": 0, "out": 12}, {"clip": "d", "start": 20, "in": 0, "out": 5},
          {"clip": "c", "start": 60, "in": 0, "out": 5}]       # after the end: not in the export
    assert cf_v2.plan(project_with(v2), Store, 48) == {"v2": 1, "v2_drafts": 1, "v2_missing": 1}


def test_a_range_keeps_its_v2_items_trimmed():
    v2 = [{"clip": "b", "start": 10, "in": 0, "out": 20}, {"clip": "c", "start": 50, "in": 0, "out": 5}]
    assert cf_v2.slice_items(project_with(v2), Store, 15, 25) == [{"clip": "b", "start": 0, "in": 5, "out": 15}]


def test_hooks_carry_a_unique_marked_line():
    seen = set()
    for file, name, old, new in hooks_v2.HOOKS:
        sign = next(line for line in new.splitlines() if "CreativeField:" in line and line not in old.splitlines())
        assert (file, sign) not in seen, name
        seen.add((file, sign))


def test_nle_puts_v2_on_track_two_and_vfx_on_track_three():
    clips = [{"name": "A", "path": "/m/a.mp4", "frames": 48, "start": 0, "in": 0, "out": 48, "speed": 1.0, "has_audio": True}]
    effects = [{"name": "FX", "path": "/m/fx.mp4", "frames": 4, "start": 16, "length": 4}]
    before = cf_nle.build({}, "T", clips, [], effects)
    assert before == cf_nle.build({}, "T", clips, [], effects, v2=[])
    v2 = [{"name": "B", "path": "/m/b.mp4", "frames": 36, "start": 40, "in": 0, "out": 36, "speed": 1.0, "has_audio": True}]
    xml = cf_nle.build({}, "T", clips, [], effects, v2=v2)
    video = xml.split("<video><format>")[1].split("<audio><numOutputChannels>")[0]
    tracks = video.split("<track>")[1:]
    assert len(tracks) == 3 and 'id="clip-1"' in tracks[0] and 'id="v2-1"' in tracks[1] and 'id="vfx-1"' in tracks[2]
    assert "<start>40</start><end>48</end><in>0</in><out>8</out>" in tracks[1]       # cut where V1 ends
    audio = xml.split("<audio><numOutputChannels>2</numOutputChannels>")[1].split("<track>")[1:]
    assert len(audio) == 2 and 'id="v2-1-a"' in audio[1] and "<trackindex>2</trackindex>" in tracks[1]


# ---- the hooked export, run for real ------------------------------------------------------------------------------

def editor_folder():
    for path in (os.environ.get("CREATIVEFIELD_H3_EDITOR"),
                 os.path.join(os.environ.get("CREATIVEFIELD_H3_WORKER") or "-", "custom_nodes", "comfyui-h3-editor"),
                 os.path.join(HERE, "..", "..", "..", "..", "..", "AI", "CreativeField", "HyperFlowWorker", "worker", "custom_nodes", "comfyui-h3-editor")):
        if path and os.path.exists(os.path.join(path, "project.py")):
            return path
    return None


def ffmpeg_exe():
    if os.environ.get("CREATIVEFIELD_FFMPEG"):
        return os.environ["CREATIVEFIELD_FFMPEG"]
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        return shutil.which("ffmpeg")


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def patched_editor(folder, work):
    """The editor's Python files in work, project.py with hooks_v2 applied (as project.py) and without (as original.py)."""
    for name in os.listdir(folder):
        if name.endswith(".py"):
            shutil.copyfile(os.path.join(folder, name), os.path.join(work, name))
    shutil.copyfile(os.path.join(HERE, "cf_v2.py"), os.path.join(work, "cf_v2.py"))
    text = original = open(os.path.join(folder, "project.py"), encoding="utf-8").read()
    for file, name, old, new in hooks_v2.HOOKS:
        if new in original:                 # the editor already has it: take it back out for the baseline
            original = original.replace(new, old)
        else:
            assert text.count(old) == 1, "%s: anchor found %d times" % (name, text.count(old))
            text = text.replace(old, new)
    for name, body in (("project.py", text), ("original.py", original)):
        with open(os.path.join(work, name), "w", encoding="utf-8", newline="\n") as handle:
            handle.write(body)


def generate(ffmpeg, path, colour, tone, seconds):
    subprocess.run([ffmpeg, "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=%s:s=64x36:r=24:d=%s" % (colour, seconds),
                    "-f", "lavfi", "-i", "sine=frequency=%d:sample_rate=48000:duration=%s" % (tone, seconds),
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path], check=True)


def tone_level(samples, frequency, rate=48000):
    """Goertzel power of one frequency, per sample, so windows of any length compare."""
    k = 2 * math.cos(2 * math.pi * frequency / rate)
    a = b = 0.0
    for x in samples:
        a, b = x + k * a - b, a
    return (a * a + b * b - k * a * b) / max(1, len(samples)) ** 2


def colour_of(pixel):
    names = {"red": (255, 0, 0), "blue": (0, 0, 255), "green": (0, 128, 0), "white": (255, 255, 255), "black": (0, 0, 0)}
    return min(names, key=lambda n: sum((a - b) ** 2 for a, b in zip(pixel, names[n])))


def test_the_hooked_export_lays_v2_frame_exact_under_the_vfx_with_its_sound():
    folder, ffmpeg = editor_folder(), ffmpeg_exe()
    if not folder or not ffmpeg:
        print("skip: no installed editor or no ffmpeg")
        return
    work = tempfile.mkdtemp(prefix="cf-v2-")
    try:
        patched_editor(folder, work)
        sys.path.insert(0, work)
        try:
            store, original = load("project", os.path.join(work, "project.py")), load("original", os.path.join(work, "original.py"))
        except ImportError as error:       # cf_grade needs numpy
            print("skip: the editor's modules do not import here (%s)" % error)
            return
        files = {n: os.path.join(work, n + ".mp4") for n in ("a", "b", "c", "fx", "snd")}
        generate(ffmpeg, files["a"], "red", 440, 2)
        generate(ffmpeg, files["b"], "blue", 1000, 1)
        generate(ffmpeg, files["c"], "green", 3000, 1.5)
        generate(ffmpeg, files["fx"], "white", 200, 1)
        generate(ffmpeg, files["snd"], "black", 200, 1)
        take = lambda: {"id": "t", "file": "x", "quality": "final", "size": [64, 36], "frames": 48}
        project = {"grade": {"soft": 0}, "clips": [{"id": c, "takes": [take()], "active": "t"} for c in ("a", "b", "c")],
                   "timeline": [{"id": "i1", "clip": "a", "start": 0, "in": 0, "out": 48}],
                   "sounds": [{"id": "s1", "start": 30, "offset": 0, "frames": 6, "gain": 0.5}],
                   "effects": [{"id": "fx1", "start": 15, "frames": 4, "takes": [dict(take(), frames=4)], "active": "t"}]}
        paths = {c: files[c] for c in ("a", "b", "c")}
        out = os.path.join(work, "out.mp4")
        command = lambda module, data: module.export_command(data, paths, out, sound_paths={"s1": files["snd"]},
                                                             effect_paths={"fx1": files["fx"]})
        # No V2, or an empty one: the command is the one the editor makes today, byte for byte.
        for v2 in (None, []):
            data = dict(project, **({} if v2 is None else {"cf_v2": v2}))
            assert command(store, data) == command(original, data)
        assert store.export_plan(project) == original.export_plan(project)
        project["cf_v2"] = [{"id": "x", "clip": "b", "start": 10, "in": 0, "out": 12},
                            {"id": "y", "clip": "c", "start": 40, "in": 0, "out": 24, "muted": True}]
        plan = store.export_plan(project)
        assert (plan["v2"], plan["v2_missing"], plan["frames"]) == (2, 0, 48)
        args = command(store, project)
        graph = args[args.index("-filter_complex") + 1]
        assert args[args.index("-i", args.index(files["snd"]) + 1) + 1] == files["b"]
        # Inputs: 0 the V1 clip, 1 the extra sound, 2 and 3 the V2 items, 4 the VFX clip, laid over the V2 picture.
        assert "[2:v]" in graph and "[3:v]" in graph and "[4:v]" in graph and "[cf2o3][e4]overlay" in graph
        subprocess.run([ffmpeg] + args[1:], check=True)

        raw = subprocess.run([ffmpeg, "-v", "error", "-i", out, "-vf", "scale=4:4", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                             check=True, capture_output=True).stdout
        frames = [raw[i:i + 48] for i in range(0, len(raw), 48)]
        seen = [colour_of([sum(f[j::3]) // 16 for j in range(3)]) for f in frames]
        # The VFX clip starts on frame 15, whose time prints exactly (0.62500): the editor's VFX overlay prints its start
        # rounded to 5 decimals, and at frame 16 (0.66667 > 16/24) it began a frame late. V2 places on whole frames.
        expected = ["red"] * 10 + ["blue"] * 5 + ["white"] * 4 + ["blue"] * 3 + ["red"] * 18 + ["green"] * 8
        print("  frames:", "".join(c[0] for c in seen), "(r red, b blue, w white VFX, g green)")
        assert seen == expected, seen

        pcm = subprocess.run([ffmpeg, "-v", "error", "-i", out, "-ac", "1", "-ar", "48000", "-f", "f32le", "-"],
                             check=True, capture_output=True).stdout
        samples = array.array("f")
        samples.frombytes(pcm[:len(pcm) // 4 * 4])
        window = lambda a, b: samples[a * 2000:b * 2000]       # frames a..b at 2000 samples a frame
        inside, before, after = window(12, 20), window(1, 8), window(24, 28)
        level = lambda part, f: tone_level(part, f)
        print("  1000 Hz inside/before/after V2: %.2e %.2e %.2e; 440 Hz under V2 %.2e; 3000 Hz (muted) %.2e" % (
            level(inside, 1000), level(before, 1000), level(after, 1000), level(inside, 440), level(window(41, 47), 3000)))
        assert level(inside, 1000) > 100 * max(level(before, 1000), level(after, 1000))
        assert level(inside, 440) > 0.25 * level(before, 440)            # V1's sound plays on underneath
        assert level(window(41, 47), 3000) < 0.01 * level(inside, 1000)   # the muted V2 item adds no sound
    finally:
        if work in sys.path:
            sys.path.remove(work)
        shutil.rmtree(work, ignore_errors=True)


def test_a_vfx_stamp_names_the_v2_clips_under_it():
    project = {"clips": [{"id": "c1", "takes": [{"id": "t1"}], "active": "t1"}],
               "cf_v2": [{"id": "v", "clip": "c1", "start": 100, "in": 0, "out": 73}, {"id": "w", "clip": "c1", "start": 300, "in": 0, "out": 10}]}
    take = lambda clip: next((t for t in clip.get("takes", []) if t["id"] == clip.get("active")), None)
    length = lambda item: int(item["out"]) - int(item["in"])
    speed = lambda value: 1.0 if value in (None, "") else float(value)
    rows = cf_v2.below_rows(project, {"start": 80, "frames": 120}, take, length, speed)
    assert rows == [["c1", "t1", 100, 0, 73, 1.0, "v2", None]]
    assert cf_v2.below_rows({"clips": []}, {"start": 0, "frames": 10}, take, length, speed) == []   # no V2: stamps unchanged



def test_hidden_lines_leave_the_export_and_change_the_vfx_stamp():
    project = {"clips": [{"id": "c1", "takes": [{"id": "t1"}], "active": "t1"}], "cf_v2": [{"id": "v", "clip": "c1", "start": 0, "in": 0, "out": 10}]}
    assert len(cf_v2.items(project)) == 1
    assert cf_v2.items(dict(project, cf_hide_v2=True)) == []
    take = lambda clip: clip.get("takes", [None])[0]
    rows = cf_v2.below_rows(dict(project, cf_hide_v1=True), {"start": 0, "frames": 5}, take, lambda i: 10, lambda v: 1.0 if v is None else float(v))
    assert rows[-1] == ["v1", None, 0, 0, 0, 1.0, "hidden", None]


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)

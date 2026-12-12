"""Word search helper (concepts.py) against a stand-in that speaks sam3serve's protocol: a picture is read once, a
silent helper is ended and replaced (the stall rule), and a missing helper answers None."""
import base64, os, sys, tempfile, textwrap
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import concepts

STAND_IN = textwrap.dedent('''
    import json, os, sys, time
    log = sys.argv[1]
    print("@@" + json.dumps({"ok": True, "ready": True}), flush=True)
    for line in sys.stdin:
        open(log, "a").write(line)
        cmd = line.split()
        if cmd[0] == "encode":
            print("@@" + json.dumps({"ok": True, "width": 4, "height": 4, "ms": 1}), flush=True)
        elif cmd[0] == "text":
            words = " ".join(cmd[3:])
            if words == "hang":
                time.sleep(30)
            path = os.path.join(cmd[2], "0.png")
            open(path, "wb").write(b"png:" + words.encode())
            print("noise from the model", flush=True)
            print("@@" + json.dumps({"ok": True, "ms": 1, "found": [{"score": 0.9, "box": [0, 0, 4, 4], "mask": path}]}), flush=True)
''')


def stand_in(folder):
    script, log = os.path.join(folder, "helper.py"), os.path.join(folder, "log.txt")
    open(script, "w").write(STAND_IN)
    return [sys.executable, script, log], log


def test_reads_a_picture_once_and_answers_each_word():
    folder = tempfile.mkdtemp()
    command, log = stand_in(folder)
    words = concepts.Concepts(folder, command=command)
    first = words.ask(b"picture-a", ["person", "wheel"])
    assert [row["prompt"] for row in first] == ["person", "wheel"]
    assert base64.b64decode(first[1]["found"][0]["mask"]) == b"png:wheel"
    words.ask(b"picture-a", ["door"])
    words.ask(b"picture-b", ["door"])
    sent = [line.split()[0] for line in open(log)]
    assert sent == ["encode", "text", "text", "text", "encode", "text"]
    words._stop("test end")


def test_a_silent_helper_is_ended_and_the_next_question_starts_a_new_one():
    folder = tempfile.mkdtemp()
    command, _log = stand_in(folder)
    words = concepts.Concepts(folder, command=command)
    words.word_timeout = 1.0
    assert words.ask(b"picture", ["hang"]) is None
    assert words.process is None
    again = words.ask(b"picture", ["person"])
    assert again and again[0]["found"]
    words._stop("test end")


def test_no_helper_installed_means_no_answer():
    folder = tempfile.mkdtemp()
    words = concepts.Concepts(folder, explicit=folder)
    assert not words.available()
    assert words.ask(b"picture", ["person"]) is None


def test_answer_lines():
    assert concepts.parse_answer("loading model") is None
    assert concepts.parse_answer('@@{"ok":true}') == {"ok": True}
    assert concepts.parse_answer("@@{oops")["ok"] is False


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)


def test_warm_starts_the_helper_and_reads_a_blank_picture_that_is_nobodys():
    folder = tempfile.mkdtemp()
    command, log = stand_in(folder)
    words = concepts.Concepts(folder, command=command)
    assert words.warm() == "ready"
    assert words.warm() == "ready"  # already running: nothing is sent again
    words.ask(b"picture-a", ["person"])
    sent = [line.split()[0] for line in open(log)]
    assert sent == ["encode", "encode", "text"]
    words._stop("test end")


def test_the_blank_picture_is_a_valid_png():
    from PIL import Image
    import io
    picture = Image.open(io.BytesIO(concepts.blank_png(8)))
    assert picture.size == (8, 8) and picture.getpixel((3, 3)) == (128, 128, 128)

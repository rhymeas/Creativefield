"""First frames for The Last Crossing from the Blender blockout: MiniMax H3 Image with references draws each blockout
still as a real photograph, keeping its camera, framing, positions, poses and sizes, with the cast sheets for
identity and the ferry sheet for the ship, in the project's colour card.

    python scripts/blockout/keyframes_from_blockout.py <blockout folder> <out folder> [SH020 SH030 ...]
"""
import json
import os
import sys
import time
import urllib.request
import uuid

HOST = "http://127.0.0.1:8309"
# The HyperFlow worker's ComfyUI folder (outputs, custom nodes); set HYPERFLOW_WORKER_DIR to yours.
WORKER_DIR = os.environ.get("HYPERFLOW_WORKER_DIR", "worker").rstrip("/\\") + "/"
PROJECT = "The_Last_Crossing"
ASSETS = WORKER_DIR + "output/h3take_projects/%s/assets/" % PROJECT
WF = os.path.join(os.path.dirname(__file__), "..", "..", "native-workflows", "minimax-h3-image-edit")
sys.path.insert(0, WORKER_DIR + "custom_nodes/comfyui-h3-editor")
import cf_colour  # noqa: E402  the same colour words every shot prompt gets

INGRID = ("Ingrid", "captain.png", "the woman in the navy pea coat")
JONAS = ("Jonas", "deckhand.png", "the young man in the mustard-yellow rain jacket")
FERRY = ("the ferry", "ferry.png", "the ship")
WHEELHOUSE = ("the wheelhouse", "wheelhouse.png", "")
MASTER_FILE = os.path.join(os.path.dirname(__file__), "..", "..", "output", "fjord-ferry", "keyframes2", "WH_MASTER.png")
MASTER = ("the master wheelhouse", MASTER_FILE, "")
CARDECK = ("the car deck", "cardeck.png", "")

# shot: (what happens, who is in it, clip whose colour beat applies)
SHOTS = {
    "WH_MASTER": ("The empty wheelhouse seen whole from its back corner, nobody in it: an enclosed steel room with a low dark ceiling overhead and walls all round, no open sky inside; the storm is only outside, beyond the windows.", [WHEELHOUSE], "wheelhouse"),
    "SH020": ("Inside the dark wheelhouse in a storm, seen from behind the captain's right shoulder: the black desk chart lamp on its two-part flexible arm swings on the console in the foreground, rain and spray stream down the outside of the closed front windows.", [INGRID, MASTER], "wheelhouse"),
    "SH030": ("Ingrid stands at the wooden wheel inside the wheelhouse fighting the roll of the ship, the black desk lamp swinging on the console beside her; through the rain-streaked front windows a dark rocky shore with breaking surf is close.", [INGRID, MASTER], "wheelhouse"),
    "SH032": ("Looking steeply down from inside the wheelhouse through the rain-streaked front windows: far below, the long open car deck with its yellow lane lines runs forward to the raised steel bow ramp; a grey wave breaks over the ramp and floods the deck, and the heavy lashing chain that holds the ramp snaps and whips loose across the steel.", [FERRY, MASTER], "wheelhouse"),
    "SH035": ("Ingrid, a woman of 63 with short iron-grey hair, seen face-on from outside through the wet wheelhouse window, her pale grey eyes wide with alarm; rain runs down the glass in front of her face.", [INGRID, MASTER], "wheelhouse"),
    "SH040": ("Close on Ingrid's weathered hands on the worn wooden wheel, wrenching it hard round, spray against the window beyond.", [INGRID, MASTER], "wheelhouse"),
    "SH066": ("A huge breaking wave crashes over the starboard bulwark straight down onto Jonas: he is buried in white water up to his chest, only his head, his mustard-yellow shoulders and his hands on the lashing chain still showing.", [JONAS, FERRY], "deck"),
    "SH067": ("Ingrid behind the wet wheelhouse window, seen from outside, looks down in panic at something below her.", [INGRID, MASTER], "wheelhouse"),
    "SH068": ("From inside the wheelhouse past Ingrid's head: through the rain-streaked front windows a black rocky shore with exploding surf is right ahead of the bow, far too close.", [INGRID, MASTER], "wheelhouse"),
    "SH069": ("Seen from the rocks: the ferry heels hard over as it turns away, surf exploding on the black rocks a few metres from its hull, the storm sea white around it.", [FERRY], "outside"),
    "SH071": ("On the steeply tilted wet car deck Jonas is thrown against the starboard bulwark, half over the rail above the sea, clinging on with one hand.", [JONAS, FERRY], "deck"),
    "SH075": ("Seen from low behind Jonas's shoulder on the car deck: soaked, he looks up at the lit windows of the wheelhouse high above at the far end of the deck, where a small figure stands behind the rain-streaked glass.", [JONAS, FERRY], "deck"),
    "SH078": ("Over Ingrid's shoulder from inside the wheelhouse, looking down through the wet front window at Jonas small on the car deck below, kneeling at the lashing chain by the bow ramp.", [INGRID, JONAS, MASTER], "wheelhouse"),
}

# User 2026-11-27: the first try copied the blocks ("zu woertlich"): the wheel became a pole, the wheelhouse an office.
# The previs goes in blurred and is named a layout only; the real set is described in words and by its sheet.
LAYOUT = ("<Picture 1> is only a coarse colour-blob position sketch, not an image to copy: it tells where the camera stands, "
          "roughly which way it looks and where each person is in the frame (navy blob: Ingrid, mustard-yellow blob: Jonas). "
          "Compose the real shot freely as a frame from a feature film, with natural depth, real proportions and real objects; "
          "never reproduce the sketch's flat shapes, edges or empty surfaces. ")
ATMOS = {
    "inside": ("Storm at dusk: rain drums on and streams down the outside of the windows in sheets, spray bursts against the glass, outside "
               "thick fog and low cloud drag over a heaving sea; inside the wheelhouse is dim, lit only by the grey storm light from the "
               "windows, the small amber glow of the lamp and the faint glow of the instruments. "),
    "outside": ("Storm at dusk: thick fog and low cloud dragging over the water and the mountains, rain driving sideways in sheets, "
                "spray torn off the waves, everything wet and streaming. "),
}
SETS = {
    "wheelhouse": ("The place: the enclosed wheelhouse of a 1980s Norwegian car ferry, a steel room with a low ceiling: a long dark-grey instrument console with radar screens, "
                   "dials and switches under five slanted, heavily framed front windows streaming with rain, a classic wooden ship's "
                   "wheel with turned spokes on a pedestal, and one black desk lamp on a two-part flexible arm clamped to the console. "),
    "deck": ("The place: the open steel car deck of the ferry: off-white steel bulwarks with vertical stiffeners and rust streaks, "
             "painted yellow lane lines, heavy lashing chains on deck rings, caged deck lamps, the raised steel bow ramp. "),
    "outside": ("The place: a small old white car ferry in a storm on a Norwegian fjord, snow-streaked mountains, black rocks, white breaking sea. "),
}



def upload(path, name):
    boundary = uuid.uuid4().hex
    data = open(path, "rb").read()
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{name}\"\r\nContent-Type: image/png\r\n\r\n").encode() + data + \
           (f"\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"subfolder\"\r\n\r\ncf_blockout\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"overwrite\"\r\n\r\ntrue\r\n--{boundary}--\r\n").encode()
    req = urllib.request.Request(HOST + "/upload/image", body, {"Content-Type": "multipart/form-data; boundary=" + boundary})
    made = json.loads(urllib.request.urlopen(req).read())
    return (made["subfolder"] + "/" if made.get("subfolder") else "") + made["name"]


def run(shot, blockout, out, seed=4242):
    action, who, place = SHOTS[shot]
    project = json.load(urllib.request.urlopen(HOST + "/h3take/api/project/" + PROJECT))
    clip = None
    look = cf_colour.style(project, clip)
    from PIL import Image, ImageFilter
    soft = os.path.join(out, shot + "_layout.png")
    # User 2026-11-27, twice "too literal": the previs goes in as a coarse blob map (48 px wide, enlarged smooth), so
    # only positions and masses survive, no edges or surfaces the model could copy.
    im = Image.open(blockout + "/" + shot + ".png").convert("RGB")
    im.resize((48, 27), Image.BOX).resize(im.size, Image.BICUBIC).filter(ImageFilter.GaussianBlur(14)).save(soft)
    refs = [(soft, "previs")] + [(f if os.path.isabs(f) or f.startswith("..") or os.sep in f or "/" in f else ASSETS + f, n) for n, f, _ in who][:3]
    def role(i, n, d):
        if n == "the ferry":
            return "<Picture %d> gives only the ferry's design: hull, white bulwarks, superstructure and wheelhouse, never its framing. " % i
        if n == "the master wheelhouse":
            return "<Picture %d> is this exact wheelhouse: keep its console, instruments, wheel, lamp, window frames, walls and colours exactly as they are, seen from this shot's camera. " % i
        if n in ("the wheelhouse", "the car deck"):
            return "<Picture %d> gives only %s's equipment, materials and colours, never its framing or camera. " % (i, n)
        return "<Picture %d> gives only %s's identity, face, hair and clothes (%s in the previs), never its pose or framing. " % (i, n, d)
    roles = "".join(role(i + 2, n, d) for i, (n, _, d) in enumerate(who[:3]))
    prompt = LAYOUT + roles + SETS[place] + action + " " + ATMOS["inside" if place == "wheelhouse" else "outside"] + look + "."
    g = json.load(open(os.path.join(WF, "template.api.json")))
    g["5"]["inputs"]["prompt"] = prompt
    g["1"]["inputs"].update({"aspect_ratio": "16:9 (Widescreen)", "megapixels": 4})
    g["7"]["inputs"]["noise_seed"] = g["7y"]["inputs"]["noise_seed"] = seed
    for i, node in enumerate(("10", "11", "12", "13")):
        if i < len(refs):
            g[node]["inputs"]["image"] = upload(refs[i][0], "%s_%d.png" % (shot, i))
        else:
            g.pop(node)
            g["5"]["inputs"].pop("images.image_%d" % (i + 1))
    g["9"]["inputs"]["filename_prefix"] = "cf_blockout/" + shot
    pid = json.loads(urllib.request.urlopen(urllib.request.Request(HOST + "/prompt", json.dumps({"prompt": g}).encode(), {"Content-Type": "application/json"})).read())["prompt_id"]
    t0 = time.time()
    while True:
        time.sleep(2)
        h = json.loads(urllib.request.urlopen(HOST + "/history/" + pid).read()).get(pid)
        if h and h.get("outputs", {}).get("9"):
            im = h["outputs"]["9"]["images"][0]
            src = WORKER_DIR + "output/" + im["subfolder"] + "/" + im["filename"]
            dst = os.path.join(out, shot + ".png")
            open(dst, "wb").write(open(src, "rb").read())
            json.dump({"prompt": prompt, "seed": seed, "refs": [r[1] for r in refs]}, open(os.path.join(out, shot + ".json"), "w"), indent=1)
            return dst, round(time.time() - t0)
        if h and h.get("status", {}).get("status_str") == "error":
            raise SystemExit(json.dumps(h["status"])[:800])


if __name__ == "__main__":
    blockout, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    for shot in sys.argv[3:] or SHOTS:
        print(shot, *run(shot, blockout, out), flush=True)

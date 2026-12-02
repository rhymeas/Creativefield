"""The storyboard of The Last Crossing from the Blender blockout (user 2026-11-27: "3D blockout, storyboard, draft,
final: that is the order"). Each blockout still is redrawn by FLUX 3 Klein edit as a panel in the editor's storyboard
style (cf-board.js BOARD_STYLE), keeping its framing and positions; the words say what happens.

    python scripts/blockout/storyboard_from_blockout.py <blockout folder> <out folder> [SH010 ...]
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
WF = os.path.join(os.path.dirname(__file__), "..", "..", "native-workflows", "flux2-klein-edit")
BOARD_STYLE = ("Rough storyboard frame, loose grey marker and pencil sketch on white paper, film storyboard panel, 16:9, simple shapes, "
               "strong composition, no text, no captions.")   # = editor/cf-board.js BOARD_STYLE
STORM = "A heavy storm: driving rain, spray, fog and a wild sea."
PEOPLE = ("Ingrid is a sturdy, broad-shouldered woman of 63 with short iron-grey hair and no hat, in a dark navy pea coat over a cream "
          "roll-neck. Jonas is a lanky young man of 19 with unruly dark-blond hair, in a mustard-yellow rain jacket; he appears once.")
DENOISE = 0.78   # img2img from the blockout (user 2026-11-27: the blockout is a guideline, the prompt defines the scene):
                 # 0.75-0.85 keeps camera and layout and draws the scene new; edit models traced the blocks

STORY = [
    ("SH010", "A small car ferry crosses a wild fjord between steep mountains, black rocks close to its course."),
    ("SH020", "Inside the wheelhouse the desk lamp swings on the console, Ingrid behind it at the wheel, rain on the windows."),
    ("SH030", "Inside the wheelhouse Ingrid fights the upright wooden ship's wheel with spokes, which stands in front of her like a car's steering wheel; through the windows a rocky shore with surf is close."),
    ("SH032", "From inside the wheelhouse looking down through the window at the empty open car deck far below, no people on it: a wave breaks over the raised bow ramp and its lashing chain snaps loose."),
    ("SH035", "Ingrid's face behind the wet window, eyes wide with alarm."),
    ("SH050", "On the car deck Jonas runs bent through the spray toward the loose chain."),
    ("SH060", "Close on the loose lashing chain on the empty wet steel deck, its ring and shackle, water washing over it; no people."),
    ("SH065", "Jonas's hand grabs the heavy chain."),
    ("SH066", "A huge wave crashes over the bulwark and buries Jonas, he clings to the chain."),
    ("SH067", "Ingrid behind the window looks down in panic."),
    ("SH068", "From behind Ingrid: through the windows the rocks are right ahead of the bow."),
    ("SH040", "Close on Ingrid's hands wrenching the upright wooden ship's wheel with spokes hard round, inside the wheelhouse."),
    ("SH069", "The ferry heels hard over as it turns away, surf exploding on the rocks beside the hull."),
    ("SH071", "On the tilted deck Jonas is thrown against the rail, half over it, holding on with one hand."),
    ("SH075", "Over Jonas's shoulder: he looks up at the lit wheelhouse windows high above."),
    ("SH078", "Over Ingrid's shoulder from inside the high wheelhouse: through the window, far below and small on the open car deck, Jonas holds the chain; she nods."),
    ("SH080", "Jonas stands up on the deck and raises one arm high toward the wheelhouse."),
    ("SH090", "The ferry rounds a headland in the dark fjord."),
    ("SH095", "The ferry rests at the small quay of a village with lit windows."),
]


def upload(path, name):
    boundary = uuid.uuid4().hex
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{name}\"\r\nContent-Type: image/png\r\n\r\n").encode() + open(path, "rb").read() + \
           (f"\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"subfolder\"\r\n\r\ncf_board\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"overwrite\"\r\n\r\ntrue\r\n--{boundary}--\r\n").encode()
    made = json.loads(urllib.request.urlopen(urllib.request.Request(HOST + "/upload/image", body, {"Content-Type": "multipart/form-data; boundary=" + boundary})).read())
    return (made["subfolder"] + "/" if made.get("subfolder") else "") + made["name"]


def panel(shot, words, blockout, out):
    g = json.load(open(os.path.join(WF, "template.api.json")))
    # The previs goes in softened (160 px wide, blurred): a storyboard artist works from the layout, not the blocks
    # (first try kept the mannequins and the lumpy wave, 2026-11-27).
    from PIL import Image, ImageFilter
    im = Image.open(os.path.join(blockout, shot + ".png")).convert("RGB")
    soft = os.path.join(out, shot + "_layout.png")
    im.resize((160, 90), Image.BOX).resize(im.size, Image.BICUBIC).filter(ImageFilter.GaussianBlur(5)).save(soft)
    g["28"]["inputs"]["value"] = ("A storyboard artist's drawing made from this rough layout: keep the camera angle, the framing and where each "
                                  "person and object is, but draw real people with real faces, hands and clothes, the real ship, the real sea; "
                                  "nothing of the layout's blocky shapes. The navy figure is Ingrid, the mustard-yellow figure Jonas. "
                                  + BOARD_STYLE + " " + words + " " + STORM)
    g["133"]["inputs"]["image"] = upload(soft, shot + ".png")
    g["145:138"]["inputs"]["megapixels"] = 0.6
    g["127:116"]["inputs"]["switch"] = False          # the words as written, no prompt rewriting
    g["128:107"]["inputs"]["seed"] = 4242
    g["9"]["inputs"]["filename_prefix"] = "cf_board/" + shot
    pid = json.loads(urllib.request.urlopen(urllib.request.Request(HOST + "/prompt", json.dumps({"prompt": g}).encode(), {"Content-Type": "application/json"})).read())["prompt_id"]
    t0 = time.time()
    while True:
        time.sleep(1)
        h = json.loads(urllib.request.urlopen(HOST + "/history/" + pid).read()).get(pid)
        if h and h.get("outputs", {}).get("9"):
            im = h["outputs"]["9"]["images"][0]
            src = WORKER_DIR + "output/" + im["subfolder"] + "/" + im["filename"]
            open(os.path.join(out, shot + ".png"), "wb").write(open(src, "rb").read())
            return round(time.time() - t0)
        if h and h.get("status", {}).get("status_str") == "error":
            raise SystemExit(json.dumps(h["status"])[:800])


CAST = {"SH020": ["captain.png"], "SH030": ["captain.png"], "SH035": ["captain.png"], "SH040": ["captain.png"], "SH067": ["captain.png"],
        "SH068": ["captain.png"], "SH078": ["captain.png", "deckhand.png"], "SH050": ["deckhand.png"], "SH065": ["deckhand.png"],
        "SH066": ["deckhand.png"], "SH071": ["deckhand.png"], "SH075": ["deckhand.png"], "SH080": ["deckhand.png"]}
ASSETS = WORKER_DIR + "output/h3take_projects/The_Last_Crossing/assets/"
H3 = os.path.join(os.path.dirname(__file__), "..", "..", "native-workflows", "minimax-h3-image-edit")


def panel_h3(shot, words, blockout, out):
    """The same panel through MiniMax H3 Image with references: it reads a softened layout as a layout, and the cast
    sheets keep Ingrid and Jonas themselves (Klein kept the blocks and put a captain's cap on both)."""
    from PIL import Image, ImageFilter
    im = Image.open(os.path.join(blockout, shot + ".png")).convert("RGB")
    soft = os.path.join(out, shot + "_layout.png")
    im.resize((160, 90), Image.BOX).resize(im.size, Image.BICUBIC).filter(ImageFilter.GaussianBlur(6)).save(soft)
    sheets = CAST.get(shot, [])
    who = {"captain.png": "Ingrid, a woman of 63 in a navy pea coat", "deckhand.png": "Jonas in a mustard-yellow rain jacket"}
    roles = "".join("<Picture %d> gives only %s's identity, never pose or framing. " % (i + 2, who[f]) for i, f in enumerate(sheets))
    prompt = ("<Picture 1> is a rough layout: keep only its camera angle, framing and where each person and object is; never its "
              "blocky shapes. " + roles + BOARD_STYLE + " Real people, a real ship, drawn by a storyboard artist. " + words + " " + STORM)
    g = json.load(open(os.path.join(H3, "template.api.json")))
    g["5"]["inputs"]["prompt"] = prompt
    g["1"]["inputs"].update({"aspect_ratio": "16:9 (Widescreen)", "megapixels": 4})
    g["7"]["inputs"]["noise_seed"] = g["7y"]["inputs"]["noise_seed"] = 4242
    files = [soft] + [ASSETS + f for f in sheets]
    for i, node in enumerate(("10", "11", "12", "13")):
        if i < len(files):
            g[node]["inputs"]["image"] = upload(files[i], "%s_board_%d.png" % (shot, i))
        else:
            g.pop(node)
            g["5"]["inputs"].pop("images.image_%d" % (i + 1))
    g["9"]["inputs"]["filename_prefix"] = "cf_board/" + shot
    pid = json.loads(urllib.request.urlopen(urllib.request.Request(HOST + "/prompt", json.dumps({"prompt": g}).encode(), {"Content-Type": "application/json"})).read())["prompt_id"]
    t0 = time.time()
    while True:
        time.sleep(2)
        h = json.loads(urllib.request.urlopen(HOST + "/history/" + pid).read()).get(pid)
        if h and h.get("outputs", {}).get("9"):
            img = h["outputs"]["9"]["images"][0]
            open(os.path.join(out, shot + ".png"), "wb").write(open(WORKER_DIR + "output/" + img["subfolder"] + "/" + img["filename"], "rb").read())
            return round(time.time() - t0)
        if h and h.get("status", {}).get("status_str") == "error":
            raise SystemExit(json.dumps(h["status"])[:800])


def panel_i2i(shot, words, blockout, out):
    """The panel drawn from the blockout as a noisy start (FLUX 3 Klein text to image, denoise DENOISE): the noise keeps only
    the camera, the masses and where things are; everything else comes from the words."""
    g = json.load(open(os.path.join(os.path.dirname(WF), "flux2-klein-t2i", "template.api.json")))
    who = [w for w in ("Ingrid", "Jonas") if w in words]
    people = " ".join(sentence + "." for sentence in PEOPLE.split(". ") if any(sentence.strip().startswith(w) for w in who)).replace("..", ".")
    g["28"]["inputs"]["value"] = BOARD_STYLE + " " + words + " " + people + " " + STORM + " Real people with real faces and clothes. Nobody else is on board; no other ships."
    g["127:116"]["inputs"]["switch"] = False
    g["19"]["inputs"].update({"aspect_ratio": "16:9 (Widescreen)", "megapixels": 0.6})
    g["900"] = {"class_type": "LoadImage", "inputs": {"image": upload(os.path.join(blockout, shot + ".png"), shot + "_i2i.png")}}
    g["901"] = {"class_type": "ImageScale", "inputs": {"image": ["900", 0], "upscale_method": "lanczos", "width": ["19", 0], "height": ["19", 1], "crop": "center"}}
    g["902"] = {"class_type": "VAEEncode", "inputs": {"pixels": ["901", 0], "vae": ["128:103", 0]}}
    g["128:107"]["inputs"].update({"latent_image": ["902", 0], "denoise": DENOISE, "seed": 4242})
    g["9"]["inputs"]["filename_prefix"] = "cf_board/" + shot
    pid = json.loads(urllib.request.urlopen(urllib.request.Request(HOST + "/prompt", json.dumps({"prompt": g}).encode(), {"Content-Type": "application/json"})).read())["prompt_id"]
    t0 = time.time()
    while True:
        time.sleep(1)
        h = json.loads(urllib.request.urlopen(HOST + "/history/" + pid).read()).get(pid)
        if h and h.get("outputs", {}).get("9"):
            img = h["outputs"]["9"]["images"][0]
            open(os.path.join(out, shot + ".png"), "wb").write(open(WORKER_DIR + "output/" + img["subfolder"] + "/" + img["filename"], "rb").read())
            return round(time.time() - t0)
        if h and h.get("status", {}).get("status_str") == "error":
            raise SystemExit(json.dumps(h["status"])[:800])


if __name__ == "__main__":
    blockout, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    only = set(sys.argv[3:])
    for shot, words in STORY:
        if not only or shot in only:
            print(shot, {"h3": panel_h3, "edit": panel}.get(os.environ.get("BOARD_MODEL"), panel_i2i)(shot, words, blockout, out), "s", flush=True)

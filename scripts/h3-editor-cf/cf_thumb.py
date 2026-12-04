"""CreativeField: small pictures for the Film Studio's tiles (user 2026-12-03, "make the film editor as fast as possible").

The References panel, the cast picks in a clip, person cards and the catalog showed every reference picture at full
size: opening The_Last_Crossing downloaded six 7-10 MB PNGs (48 MB) to draw six small tiles, and they held the
browser's connections while the timeline waited. A tile now asks for a thumbnail (editor.js thumbUrl, apply.py
hooks_speed.py), made once from the picture and kept beside the project files; the picture itself is unchanged and
still what renders, uploads and pixel tools read.

thumb_path(source, width)   the cached thumbnail of one picture at one width, made when it is missing or older than
                            the picture. WebP keeps a cut-out's transparency.
"""
import hashlib
import os

WIDTHS = (256, 512, 1024)      # a tile, a card, a portrait in a dialog
CACHE = "h3take_thumbs"        # under ComfyUI's output folder, beside h3take_projects
PICTURES = (".png", ".jpg", ".jpeg", ".webp")


def width_for(asked):
    """The smallest kept width at least as wide as asked (unknown or larger asks get the largest)."""
    try:
        asked = int(asked)
    except (TypeError, ValueError):
        return WIDTHS[-1]
    return next((w for w in WIDTHS if w >= asked), WIDTHS[-1])


def thumb_path(source, width, output_dir):
    """The thumbnail of source at width (made if missing or stale); source itself when it is no larger than width."""
    from PIL import Image
    if os.path.splitext(source)[1].lower() not in PICTURES:
        raise ValueError("only pictures have thumbnails")
    stat = os.stat(source)
    key = hashlib.sha1(("%s|%d|%d|%d" % (os.path.realpath(source), stat.st_size, stat.st_mtime_ns, width)).encode()).hexdigest()
    target = os.path.join(output_dir, CACHE, key[:2], key + ".webp")
    if os.path.exists(target):
        return target
    with Image.open(source) as image:
        if max(image.size) <= width:
            return source
        image.draft("RGB", (width, width))      # JPEG decodes at a fraction of its size; other formats ignore it
        image = image.convert("RGBA" if image.mode in ("RGBA", "LA", "P") else "RGB")
        image.thumbnail((width, width), Image.LANCZOS)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        part = target + ".part"
        image.save(part, "WEBP", quality=85, method=4)
    os.replace(part, target)
    return target

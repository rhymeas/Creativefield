"""Builds a smaller copy of an int8 file in its own process, so a crash in native code ends only that process.

    slim_copy(src, suffix, plan)
      copy there, source gone (the finished file was downloaded, or Install's source was deleted) --> the copy
      copy there and newer than the source ----------------------------------------------> the copy
      no room on the drive ---------------------------------------------------------------> the int8 file (bigger, same picture)
      build in a child process: done -----------------------------------------------------> the copy
        ended or crashed, or no growth for 10 minutes (stopped) --> once more --> done ---> the copy
                                                                              --> failed --> the int8 file until ComfyUI restarts

    <ComfyUI's Python> slim_build.py <source> <copy> <plan> [<half-built file>]      the child process; also run by the app's Install

A source that Install downloaded only to build the copy carries a marker file (<source>.creativefield). Once the
copy is complete, source and marker are deleted; a source without the marker belongs to the person and stays.

Seen 2026-12 on a first run: an access violation in torch_cpu during the build took ComfyUI down with it.
"""
from __future__ import annotations

import json
import logging
import os
import shutil
import struct
import subprocess
import sys
import threading
import time

SILENT_SECONDS = 600       # no growth of the half-built file for this long: the child is stopped
SPARE_BYTES = 5 * 10**9    # room left on the drive after the copy
TRIES = 2
MARKER = ".creativefield"  # beside a source that Install downloaded only to build the copy
CHILD = os.path.abspath(__file__)
_GAVE_UP: set[str] = set()


def fresh(src: str, dest: str) -> bool:
    return os.path.isfile(dest) and (not os.path.isfile(src) or os.path.getmtime(dest) >= os.path.getmtime(src))


def complete(path: str) -> bool:
    """A whole safetensors file: its header reads, and the file is exactly as long as the header says."""
    try:
        with open(path, "rb") as fh:
            size = struct.unpack("<Q", fh.read(8))[0]
            if not 2 <= size <= min(100_000_000, os.path.getsize(path) - 8):
                return False
            header = json.loads(fh.read(size))
        ends = [entry["data_offsets"][1] for name, entry in header.items() if name != "__metadata__"]
        return bool(ends) and all(type(end) is int and end >= 0 for end in ends) and 8 + size + max(ends) == os.path.getsize(path)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, IndexError, struct.error):
        return False


def lent_folders(argv: list[str]) -> list[str]:
    """The model folders the person only lent to CreativeField ("use my models"): the `found` section of the engine's
    extra-model-paths file (server/engine/extra-models.ts). Nothing is written or deleted inside them."""
    folders: list[str] = []
    for flag, value in zip(argv, argv[1:]):
        if flag != "--extra-model-paths-config":
            continue
        try:
            import yaml  # ComfyUI has it
            with open(value, encoding="utf-8") as fh:
                found = (yaml.safe_load(fh) or {}).get("found") or {}
            folders += [line for lines in found.values() for line in str(lines).split("\n") if line.strip()]
        except (ImportError, OSError, ValueError, AttributeError) as error:
            logging.warning("[CreativeField] Slim: could not read %s (%s)", value, error)
    return folders


def lent(path: str, argv: list[str] | None = None) -> bool:
    """Whether the file sits in a lent folder: read only."""
    def plain(value: str) -> str:
        return os.path.normcase(os.path.realpath(value))

    real = plain(path)
    return any(real.startswith(plain(folder).rstrip(os.sep) + os.sep) for folder in lent_folders(sys.argv if argv is None else argv))


def drop_source(src: str, dest: str) -> None:
    """Delete the source Install downloaded only for this copy. A file still open (Windows) is tried again on the next use."""
    marker = src + MARKER
    if not os.path.isfile(marker) or not complete(dest) or lent(src):
        return
    try:
        if os.path.isfile(src):
            os.remove(src)
        os.remove(marker)
        logging.info("[CreativeField] Slim: removed %s, the smaller copy replaces it", os.path.basename(src))
    except OSError as error:
        logging.info("[CreativeField] Slim: could not remove %s yet (%s)", os.path.basename(src), error)


def _run_child(src: str, dest: str, plan: str) -> bool:
    """One build. True when the finished copy is there."""
    part = f"{dest}.{os.getpid()}.part"  # named here: a venv's python.exe starts a second process with another id
    command = [sys.executable, "-s", CHILD, src, dest, plan, part]
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    child = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, creationflags=flags)
    tail: list[bytes] = []

    def drain() -> None:  # an unread pipe would block the child
        for line in child.stderr:
            tail.append(line)
            del tail[:-30]

    reader = threading.Thread(target=drain, daemon=True)
    reader.start()
    size, moved = -1, time.monotonic()
    try:
        while child.poll() is None:
            time.sleep(0.5)
            now = os.path.getsize(part) if os.path.isfile(part) else -1
            if now != size:
                size, moved = now, time.monotonic()
            elif time.monotonic() - moved > SILENT_SECONDS:
                logging.warning("[CreativeField] Slim: the build stood still for %d minutes and was stopped", SILENT_SECONDS // 60)
                break
    finally:
        if child.poll() is None:
            child.kill()
        code = child.wait()
        reader.join(5)
        child.stderr.close()
        try:
            os.remove(part)  # a crashed or stopped child cannot tidy up
        except OSError:
            pass
    if code == 0 and fresh(src, dest):
        return True
    logging.warning("[CreativeField] Slim: building %s ended with code %s\n%s", os.path.basename(dest), hex(code & 0xFFFFFFFF),
                    b"".join(tail).decode("utf-8", "replace"))
    return False


def slim_copy(src: str, suffix: str, plan: str, free_memory=None) -> str:
    """The smaller copy beside an int8 file, built once (and again when the int8 file is newer); the int8 file itself
    when no copy can be made here."""
    dest = os.path.join(os.path.dirname(src), os.path.splitext(os.path.basename(src))[0] + suffix)
    # ComfyUI lists even interrupted downloads. Never hand a cut-off copy
    # to the native loader, including when it is newer than the source.
    usable = fresh(src, dest) and complete(dest)
    if not usable and not os.path.isfile(src):
        raise FileNotFoundError("The model copy is incomplete. Open Models and press Install again.")
    if lent(src):  # read only: a copy that is there is used, none is made and nothing is deleted
        return dest if usable else src
    if usable:
        drop_source(src, dest)
        return dest
    if dest in _GAVE_UP:
        return src
    if shutil.disk_usage(os.path.dirname(dest)).free < os.path.getsize(src) * 0.65 + SPARE_BYTES:
        logging.warning("[CreativeField] Slim: no room to build %s, using %s", os.path.basename(dest), os.path.basename(src))
        return src
    logging.info("[CreativeField] Slim: building %s once from %s", os.path.basename(dest), os.path.basename(src))
    for attempt in range(TRIES):
        if attempt and free_memory:
            free_memory()
        if _run_child(src, dest, plan):
            drop_source(src, dest)
            return dest
    _GAVE_UP.add(dest)
    logging.warning("[CreativeField] Slim: %s could not be built, using %s until ComfyUI restarts", os.path.basename(dest), os.path.basename(src))
    return src


def main() -> int:
    source, copy, plan, part = [*sys.argv[1:5], None][:4]
    logging.basicConfig(level=logging.INFO)
    sys.path.insert(0, os.path.dirname(CHILD))  # the portable ComfyUI's Python leaves the script's folder out
    from quant import convert_picture_network  # beside this file; needs torch and comfy_kitchen, not ComfyUI

    convert_picture_network(source, copy, plan, part)
    if not complete(copy):
        raise ValueError("The smaller model copy is incomplete. The original has been kept.")
    drop_source(source, copy)
    return 0


if __name__ == "__main__":
    sys.exit(main())

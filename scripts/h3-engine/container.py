"""The .h3delta file: one engine stored as an exact delta on another engine's safetensors file.

Layout (little endian):
  8 bytes  magic b"H3DELTA\\0"
  8 bytes  u64 container version (1)
  ...      data sections, each starting on a 4096-byte boundary (mmap friendly, never compressed in version 1)
  ...      header JSON (utf-8)
  24 bytes trailer: u64 header offset, u64 header length, magic b"H3DTAIL\\0"

The header is written last so the packer can stream: it never holds more than one tensor pair in memory.
Header keys: format, version, base / target (engine, file name, size, sha256 of the safetensors header), chunk,
tensors {name: {codec, dtype, shape, n, ..., base_probe, sections {name: [offset, length]}}}, identical [names].
A reader picks the apply path from each tensor's `codec`; a later entropy-coded trunk is a new codec value
(and container version 2 only if the layout itself changes), so the node's apply path does not change.
"""
from __future__ import annotations

import hashlib
import json
import struct

import numpy as np

MAGIC = b"H3DELTA\0"
TAIL = b"H3DTAIL\0"
VERSION = 1
ALIGN = 4096
FORMAT = "creativefield-h3-engine-delta"


def probe(raw: np.ndarray) -> str:
    """Fingerprint of a tensor's raw bytes: sha256 of its first and last 4 KiB and its length."""
    raw = raw.reshape(-1).view(np.uint8)
    h = hashlib.sha256()
    h.update(struct.pack("<Q", raw.size))
    h.update(np.ascontiguousarray(raw[:4096]).tobytes())
    h.update(np.ascontiguousarray(raw[-4096:]).tobytes())
    return h.hexdigest()


def safetensors_header(path: str) -> tuple[dict, int, str]:
    """(header dict, data start offset, sha256 of the header bytes)."""
    with open(path, "rb") as f:
        n = struct.unpack("<Q", f.read(8))[0]
        raw = f.read(n)
    return json.loads(raw), 8 + n, hashlib.sha256(raw).hexdigest()


class Writer:
    def __init__(self, path: str):
        self.path = path
        self.f = open(path, "wb")
        self.f.write(MAGIC + struct.pack("<Q", VERSION))
        self.tensors: dict = {}
        self.meta: dict = {}

    def _align(self):
        pos = self.f.tell()
        pad = (-pos) % ALIGN
        if pad:
            self.f.write(b"\0" * pad)
        return pos + pad

    def section(self, arr: np.ndarray) -> list:
        arr = np.ascontiguousarray(arr).reshape(-1).view(np.uint8)
        off = self._align()
        if arr.size:
            arr.tofile(self.f)
        return [off, int(arr.size)]

    def add(self, name: str, entry: dict, sections: dict) -> None:
        entry = dict(entry)
        entry["sections"] = {k: self.section(v) for k, v in sections.items()}
        self.tensors[name] = entry

    def close(self, meta: dict) -> int:
        header = dict(meta)
        header.update({"format": FORMAT, "version": VERSION, "tensors": self.tensors})
        raw = json.dumps(header, separators=(",", ":")).encode("utf-8")
        off = self._align()
        self.f.write(raw)
        self.f.write(struct.pack("<QQ", off, len(raw)) + TAIL)
        size = self.f.tell()
        self.f.close()
        return size


class Reader:
    """Read-only, memory-mapped view of a .h3delta file. Sections are numpy views into the mapping (no copies,
    no private memory: the OS keeps the pages in its file cache)."""

    def __init__(self, path: str):
        self.path = path
        self.mm = np.memmap(path, dtype=np.uint8, mode="r")
        if bytes(self.mm[:8]) != MAGIC or bytes(self.mm[-8:]) != TAIL:
            raise ValueError(f"{path}: not an .h3delta file")
        version = struct.unpack("<Q", bytes(self.mm[8:16]))[0]
        if version != VERSION:
            raise ValueError(f"{path}: container version {version}, this reader knows {VERSION}")
        off, n = struct.unpack("<QQ", bytes(self.mm[-24:-8]))
        self.header = json.loads(bytes(self.mm[off:off + n]).decode("utf-8"))
        if self.header.get("format") != FORMAT:
            raise ValueError(f"{path}: format {self.header.get('format')!r} is not {FORMAT!r}")
        self.tensors = self.header["tensors"]

    def section(self, name: str, key: str, dtype=np.uint8) -> np.ndarray:
        off, n = self.tensors[name]["sections"][key]
        return self.mm[off:off + n].view(dtype)

    def sections(self, name: str) -> dict:
        return {k: self.section(name, k) for k in self.tensors[name]["sections"]}

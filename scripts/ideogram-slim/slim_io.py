"""Reads and writes safetensors for the Slim build without memory-mapping and without holding a whole model in RAM.

safe_open maps the file copy-on-write: on Windows the whole 21 GB source counts against the commit limit, and a page that
cannot be read or committed ends the process with an access violation instead of a Python error. Plain reads fail with an
OSError or MemoryError, which the build can handle. The writer puts each large tensor on the disk as soon as it is made.
"""
from __future__ import annotations

import json
import os

import torch

_DTYPES = {"F64": torch.float64, "F32": torch.float32, "F16": torch.float16, "BF16": torch.bfloat16, "I64": torch.int64,
           "I32": torch.int32, "I16": torch.int16, "I8": torch.int8, "U8": torch.uint8, "BOOL": torch.bool,
           "F8_E4M3": torch.float8_e4m3fn, "F8_E5M2": torch.float8_e5m2, "U16": torch.uint16, "U32": torch.uint32, "U64": torch.uint64}
_NAMES = {dtype: name for name, dtype in _DTYPES.items()}
_HEADER_LIMIT = 100_000_000  # the format's own limit
_STREAM_FROM = 1 << 20       # smaller tensors wait in memory and are written last, largest element first


class Reader:
    """The part of safe_open the build uses: metadata(), keys(), get_tensor()."""

    def __init__(self, path: str) -> None:
        self._file = open(path, "rb")
        try:
            size = os.path.getsize(path)
            length = int.from_bytes(self._file.read(8), "little")
            if not 2 <= length <= min(_HEADER_LIMIT, size - 8):
                raise ValueError(f"{os.path.basename(path)} is not a complete model file")
            header = json.loads(self._file.read(length))
            self.header_bytes = length
            self._meta = header.pop("__metadata__", None)
            self._start = 8 + length
            self._entries = header
            if self._start + max((e["data_offsets"][1] for e in header.values()), default=0) != size:
                raise ValueError(f"{os.path.basename(path)} is not a complete model file")
        except BaseException:
            self._file.close()
            raise

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self._file.close()

    def metadata(self):
        return self._meta

    def keys(self):
        return self._entries.keys()

    def get_tensor(self, name: str) -> torch.Tensor:
        entry = self._entries[name]
        begin, end = entry["data_offsets"]
        dtype = _DTYPES[entry["dtype"]]
        if begin == end:
            return torch.empty(entry["shape"], dtype=dtype)
        data = bytearray(end - begin)
        self._file.seek(self._start + begin)
        if self._file.readinto(data) != len(data):
            raise OSError(f"{name} could not be read")
        return torch.frombuffer(data, dtype=dtype).reshape(entry["shape"])


class Writer:
    """Writes tensors one by one; the header goes into the space kept free at the front when close() is called.
    A dict-like `writer[name] = tensor`. The file is valid only after close()."""

    def __init__(self, path: str, header_room: int) -> None:
        self._room = header_room + -header_room % 8
        self._file = open(path, "wb")
        self._file.seek(8 + self._room)
        self._at = 0
        self._entries: dict[str, dict] = {}
        self._small: dict[str, torch.Tensor] = {}

    def __contains__(self, name: str) -> bool:
        return name in self._entries or name in self._small

    def __setitem__(self, name: str, tensor: torch.Tensor) -> None:
        if name in self:
            raise ValueError(f"{name} is written twice")
        tensor = tensor.detach().cpu().contiguous()
        size = tensor.numel() * tensor.element_size()
        # Every tensor must start at a multiple of its element size, without gaps: large ones in whole 8-byte steps.
        if size >= _STREAM_FROM and size % 8 == 0:
            self._write(name, tensor)
        else:
            self._small[name] = tensor.clone()

    def _write(self, name: str, tensor: torch.Tensor) -> None:
        size = tensor.numel() * tensor.element_size()
        if size:
            self._file.write(memoryview(tensor.reshape(-1).view(torch.uint8).numpy()))
        self._entries[name] = {"dtype": _NAMES[tensor.dtype], "shape": list(tensor.shape), "data_offsets": [self._at, self._at + size]}
        self._at += size

    def close(self, metadata: dict[str, str]) -> None:
        for name, tensor in sorted(self._small.items(), key=lambda item: -item[1].element_size()):
            self._write(name, tensor)
        header = json.dumps({"__metadata__": metadata, **self._entries}, separators=(",", ":")).encode()
        if len(header) > self._room:
            raise RuntimeError("the model file's table of contents did not fit")
        self._file.flush()
        self._file.seek(0)
        self._file.write(self._room.to_bytes(8, "little") + header.ljust(self._room))
        self._file.flush()
        os.fsync(self._file.fileno())
        self._file.close()

    def abort(self) -> None:
        self._file.close()

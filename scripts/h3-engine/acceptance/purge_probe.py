"""Try to drop one file from the Windows standby cache without admin rights, and show whether it worked.

NTFS purges a file's cached pages when a non-cached handle (FILE_FLAG_NO_BUFFERING) is opened while no mapped view
of the file exists. We read 1 GB buffered (warm), open+close a no-buffering handle, read the same 1 GB again: if the
second read runs at disk speed instead of RAM speed, the file is cold for the next ComfyUI load.
usage: purge_probe.py FILE [--purge-only]
"""
import ctypes
import sys
import time
from ctypes import wintypes

GENERIC_READ, OPEN_EXISTING = 0x80000000, 3
FILE_SHARE_READ, FILE_SHARE_WRITE = 1, 2
FILE_FLAG_NO_BUFFERING = 0x20000000
k32 = ctypes.WinDLL("kernel32", use_last_error=True)
k32.CreateFileW.restype = wintypes.HANDLE
k32.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID, wintypes.DWORD,
                            wintypes.DWORD, wintypes.HANDLE]


def purge(path):
    h = k32.CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING,
                        FILE_FLAG_NO_BUFFERING, None)
    if h in (None, wintypes.HANDLE(-1).value):
        raise OSError(ctypes.get_last_error(), "CreateFileW failed")
    k32.CloseHandle(h)


def read_gbps(path, offset=4 << 30, size=1 << 30):
    buf = bytearray(64 << 20)
    t0 = time.perf_counter()
    with open(path, "rb", buffering=0) as f:
        f.seek(offset)
        left = size
        while left:
            n = f.readinto(memoryview(buf)[:min(left, len(buf))])
            left -= n
    return round(size / (time.perf_counter() - t0) / 1e9, 2)


if __name__ == "__main__":
    path = sys.argv[1]
    if "--purge-only" in sys.argv:
        purge(path)
        print("purged")
        raise SystemExit
    warm1 = read_gbps(path)
    warm2 = read_gbps(path)
    purge(path)
    after = read_gbps(path)
    print({"warm_read_GBps": warm2, "first_read_GBps": warm1, "after_purge_GBps": after})

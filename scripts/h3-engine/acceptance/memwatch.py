"""Sample the :8329 ComfyUI process: working set, private bytes, system available RAM, every 0.5 s -> CSV."""
import sys, time, psutil
out = sys.argv[1]
procs = [p for p in psutil.process_iter(["cmdline"]) if p.info["cmdline"] and "worker-loopback.py" in " ".join(p.info["cmdline"])
            and "8329" in " ".join(p.info["cmdline"])]
proc = max(procs, key=lambda p: p.memory_info().rss)
with open(out, "w", buffering=1) as f:
    f.write("t,ws_gb,private_gb,avail_gb\n")
    while proc.is_running():
        try:
            m = proc.memory_info()
        except psutil.Error:
            break
        f.write(f"{time.time():.1f},{m.rss/1e9:.2f},{m.private/1e9:.2f},{psutil.virtual_memory().available/1e9:.2f}\n")
        time.sleep(0.5)

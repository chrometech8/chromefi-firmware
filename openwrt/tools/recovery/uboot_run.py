#!/usr/bin/env python3
"""Type U-Boot commands through a running serial_bridge.py, one at a time, waiting
for the `ath>` prompt after each. Every arg is "command@timeout_seconds".

    python uboot_run.py --dir work "printenv@10" "setenv serverip 10.0.0.50@5"

Stops (exit 1) if a command doesn't return to the prompt in time, so a long
erase/write is never followed by the next command too early.
"""
import argparse, os, sys, time

ap = argparse.ArgumentParser()
ap.add_argument("--dir", default=".")
ap.add_argument("steps", nargs="+")
a = ap.parse_args()
LOG = os.path.join(a.dir, "serial.log")

for step in a.steps:
    cmd, _, t = step.rpartition("@")
    timeout = float(t)
    start = os.path.getsize(LOG)
    with open(os.path.join(a.dir, "tx.txt"), "w") as fh:
        fh.write(cmd + "\n")
    t0, seg = time.time(), b""
    while time.time() - t0 < timeout:
        time.sleep(1)
        with open(LOG, "rb") as fh:
            fh.seek(start)
            seg = fh.read()
        if b"ath>" in seg.split(cmd.encode(), 1)[-1] and cmd.encode() in seg:
            break
    print(f"--- {cmd}  ({time.time() - t0:.0f}s)")
    print(seg.decode("latin-1").split("]\n", 1)[-1].strip())
    if not (cmd.encode() in seg and b"ath>" in seg.split(cmd.encode(), 1)[-1]):
        sys.exit("!! no prompt yet: stopping here")

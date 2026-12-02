#!/usr/bin/env python3
"""Dump the CF-EW71's SPI flash through U-Boot's `md.b` over the serial console.
Slow (~12 KB/s of hex at 121400 baud: ~45 min for the firmware area, ~1.5-2 h for
all 16 MB) but needs nothing except the UART. Resumable: re-run the same command
and finished chunks are skipped.

Stop the serial bridge first (this script owns the port). The unit must already be
sitting at the `ath>` prompt (interrupt autoboot with the bridge, then stop it).

    python uboot_dump.py COM4 full.bin                     # whole 16 MB chip
    python uboot_dump.py COM4 fw.bin --start 0x9f020000 --length 0xfd0000

Each 64 KiB chunk is read with `md.b`, every line's address and byte count are
checked, and each byte is cross-checked against md.b's ASCII column, so a
garbled line is caught and the chunk re-read.
"""
import argparse, os, re, sys, time
import serial

ap = argparse.ArgumentParser()
ap.add_argument("port")
ap.add_argument("out")
ap.add_argument("--baud", type=int, default=121400)
ap.add_argument("--start", type=lambda v: int(v, 0), default=0x9F000000)
ap.add_argument("--length", type=lambda v: int(v, 0), default=0x1000000)
ap.add_argument("--chunk", type=lambda v: int(v, 0), default=0x10000)
a = ap.parse_args()

s = serial.Serial(a.port, a.baud, timeout=0.5)
# e.g. "9f020000: 27 05 19 56 ... 79    '..VLbq&j..A.).y" (exactly 4 spaces before ASCII)
LINE = re.compile(rb"^([0-9a-f]{8}):((?: [0-9a-f]{2}){1,16})    (.*)$")
done_map = a.out + ".done"
done = set(open(done_map).read().split()) if os.path.exists(done_map) else set()
mode = "r+b" if os.path.exists(a.out) else "w+b"
out = open(a.out, mode)
if mode == "w+b":
    out.truncate(a.length)


def read_until_prompt(limit):
    buf, t0 = b"", time.time()
    while time.time() - t0 < limit:
        buf += s.read(65536)
        if buf.rstrip().endswith(b"ath>"):
            return buf
    return buf


def read_chunk(addr, n):
    s.reset_input_buffer()
    s.write(f"md.b {addr:x} {n:x}\r".encode())
    text = read_until_prompt(n / 1000 + 30)
    got = {}
    for raw in text.replace(b"\r", b"").split(b"\n"):
        m = LINE.match(raw)
        if not m:
            continue
        a0 = int(m.group(1), 16)
        bs = bytes(int(x, 16) for x in m.group(2).split())
        asc = m.group(3)
        if len(asc) < len(bs):
            return None
        for i, b in enumerate(bs):  # md.b prints '.' for non-printables
            want = chr(b).encode() if 0x20 <= b < 0x7F else b"."
            if asc[i:i + 1] != want:
                return None
        got[a0] = bs
    data = b""
    for off in range(0, n, 16):
        line = got.get(addr + off)
        if line is None or len(line) != min(16, n - off):
            return None
        data += line
    return data


s.write(b"\x03\r")
read_until_prompt(3)
chunks = range(a.start, a.start + a.length, a.chunk)
t0 = time.time()
for i, addr in enumerate(chunks):
    key = f"{addr:08x}"
    if key in done:
        continue
    for attempt in range(5):
        data = read_chunk(addr, min(a.chunk, a.start + a.length - addr))
        if data is not None:
            break
        print(f"  chunk {key}: bad read, retry {attempt + 1}", flush=True)
    else:
        sys.exit(f"chunk {key} failed 5 times; check wiring/baud and re-run to resume")
    out.seek(addr - a.start)
    out.write(data)
    out.flush()
    done.add(key)
    with open(done_map, "a") as fh:
        fh.write(key + "\n")
    print(f"  {key} ok  ({len(done)}/{len(chunks)}, {time.time() - t0:.0f}s)", flush=True)
print(f"done: {a.out}")

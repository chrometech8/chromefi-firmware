#!/usr/bin/env python3
"""Serial console bridge for the CF-EW71 UART (needs: pip install pyserial).

    python serial_bridge.py COM4 121400 --dir work

Everything received is appended to <dir>/serial.log. Control it by dropping files
into <dir> (each is deleted once applied):
    tx.txt    lines to type; each line is sent followed by CR
    raw.txt   bytes sent exactly as written (no CR added)
    baud.txt  switch speed live, e.g. "115200"
    spam.txt  while this file exists, send Ctrl-C + space every 20 ms
              (use it to catch U-Boot's 1-second autoboot window)
    stop.txt  exit
It also interrupts autoboot by itself when it reads "Hit any key to stop autoboot",
and reopens the port if the USB adapter is unplugged and plugged back in.

CF-EW71 v2 facts: U-Boot (and early kernel) talk at ~121400 baud, not 115200
(the board's clock makes U-Boot's divisor ~5% off); the Linux console is 115200.
"""
import argparse, os, time
import serial

ap = argparse.ArgumentParser()
ap.add_argument("port")
ap.add_argument("baud", type=int, nargs="?", default=121400)
ap.add_argument("--dir", default=".")
a = ap.parse_args()
D = os.path.abspath(a.dir)
os.makedirs(D, exist_ok=True)
F = lambda n: os.path.join(D, n)
baud = a.baud


def open_port(log):
    while not os.path.exists(F("stop.txt")):
        try:
            sp = serial.Serial(a.port, baud, timeout=0.05)
            log.write(f"\n=== {a.port} opened {time.ctime()} @{baud} ===\n".encode())
            return sp
        except serial.SerialException:
            time.sleep(1)
    return None


def take(name, mode="rb"):
    try:
        with open(F(name), mode) as fh:
            v = fh.read()
        os.remove(F(name))
        return v
    except OSError:
        return None


tail, interrupted_at = b"", 0.0
with open(F("serial.log"), "ab", buffering=0) as log:
    log.write(f"\n=== bridge started {time.ctime()} {a.port}@{baud} ===\n".encode())
    s = open_port(log)
    while s is not None and not os.path.exists(F("stop.txt")):
        try:
            data = s.read(4096)
            if data:
                log.write(data)
                tail = (tail + data)[-400:]
                if b"hit any key" in tail.lower() and time.time() - interrupted_at > 5:
                    for _ in range(30):
                        s.write(b"\x03 ")
                        time.sleep(0.02)
                    interrupted_at, tail = time.time(), b""
                    log.write(b"\n[bridge: sent autoboot interrupt]\n")
            if os.path.exists(F("spam.txt")):
                s.write(b"\x03 ")
                time.sleep(0.02)
            nb = take("baud.txt", "r")
            if nb and nb.strip().isdigit():
                baud = int(nb.strip())
                s.baudrate = baud
                log.write(f"\n[bridge: baud -> {baud}]\n".encode())
            raw = take("raw.txt")
            if raw:
                s.write(raw)
                log.write(b"\n[bridge: raw " + repr(raw).encode() + b"]\n")
            tx = take("tx.txt")
            if tx:
                for line in tx.replace(b"\r\n", b"\n").split(b"\n"):
                    if line:
                        s.write(line + b"\r")
                        time.sleep(0.3)
                log.write(b"\n[bridge: sent " + tx.strip()[:200] + b"]\n")
        except serial.SerialException:
            log.write(f"\n=== {a.port} lost {time.ctime()}, waiting for it ===\n".encode())
            try:
                s.close()
            except Exception:
                pass
            s = open_port(log)
    log.write(b"\n=== bridge stopped ===\n")

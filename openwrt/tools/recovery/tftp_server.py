#!/usr/bin/env python3
"""Minimal TFTP server for antenna recovery and flash backups (RFC 1350, 512-byte blocks).

  Serve one file to U-Boot (any requested name gets this file):
      python tftp_server.py 10.0.0.50 --serve chromefi-sysupgrade.bin

  Receive uploads (e.g. `tftp -p -l /tmp/mtd2.bin -r mtd2.bin <pc-ip>` on the antenna):
      python tftp_server.py 192.168.10.50 --receive backups\\ew71-unit1

Both can be given at once. Option negotiation (blksize etc.) is ignored on purpose:
clients then fall back to plain 512-byte blocks, which U-Boot 1.1.4 and busybox handle.
Windows: python.exe needs an inbound firewall allow rule (it usually has one already
for Public networks; check with Get-NetFirewallApplicationFilter).
"""
import argparse, os, socket, struct, time

ap = argparse.ArgumentParser()
ap.add_argument("bind_ip")
ap.add_argument("--serve", help="file to send for any read request")
ap.add_argument("--receive", help="folder to store uploaded files in")
a = ap.parse_args()
if not a.serve and not a.receive:
    ap.error("give --serve and/or --receive")
data = open(a.serve, "rb").read() if a.serve else None
if a.receive:
    os.makedirs(a.receive, exist_ok=True)

sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
sock.bind((a.bind_ip, 69))
print(f"TFTP on {a.bind_ip}:69  serve={a.serve} ({len(data) if data else 0} bytes)  receive={a.receive}", flush=True)


def err(s, peer, code, msg):
    s.sendto(struct.pack("!HH", 5, code) + msg.encode() + b"\0", peer)


def send_file(peer, name):
    x = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    x.bind((a.bind_ip, 0))
    x.settimeout(1.0)
    t0 = time.time()
    for n in range(1, len(data) // 512 + 2):
        pkt = struct.pack("!HH", 3, n & 0xFFFF) + data[(n - 1) * 512:n * 512]
        for _ in range(12):
            x.sendto(pkt, peer)
            try:
                while True:
                    ack, src = x.recvfrom(64)
                    if src == peer and struct.unpack("!HH", ack[:4]) == (4, n & 0xFFFF):
                        break
                break
            except socket.timeout:
                continue
        else:
            print(f"  send {name!r}: gave up at block {n}", flush=True)
            return
    print(f"  sent {len(data)} bytes as {name!r} in {time.time() - t0:.1f}s", flush=True)


def recv_file(peer, name):
    safe = os.path.basename(name.replace("\\", "/")) or "upload.bin"
    path = os.path.join(a.receive, safe)
    x = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    x.bind((a.bind_ip, 0))
    x.settimeout(5.0)
    x.sendto(struct.pack("!HH", 4, 0), peer)
    expect, total, t0 = 1, 0, time.time()
    with open(path + ".part", "wb") as fh:
        while True:
            try:
                pkt, src = x.recvfrom(600)
            except socket.timeout:
                print(f"  receive {safe!r}: timed out after {total} bytes (kept {path}.part)", flush=True)
                return
            if src != peer or len(pkt) < 4:
                continue
            op, blk = struct.unpack("!HH", pkt[:4])
            if op != 3:
                continue
            if blk == (expect & 0xFFFF):
                fh.write(pkt[4:])
                total += len(pkt) - 4
                expect += 1
            x.sendto(struct.pack("!HH", 4, blk), peer)  # ack (re-ack duplicates)
            if blk == ((expect - 1) & 0xFFFF) and len(pkt) - 4 < 512:
                break
    os.replace(path + ".part", path)
    print(f"  received {safe!r}: {total} bytes in {time.time() - t0:.1f}s -> {path}", flush=True)


while True:
    pkt, peer = sock.recvfrom(1500)
    op = struct.unpack("!H", pkt[:2])[0]
    name = pkt[2:].split(b"\0")[0].decode(errors="replace")
    if op == 1:
        print(f"RRQ {name!r} from {peer}", flush=True)
        send_file(peer, name) if data else err(sock, peer, 1, "no file served")
    elif op == 2:
        print(f"WRQ {name!r} from {peer}", flush=True)
        recv_file(peer, name) if a.receive else err(sock, peer, 2, "uploads disabled")

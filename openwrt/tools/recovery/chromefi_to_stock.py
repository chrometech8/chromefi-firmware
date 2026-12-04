#!/usr/bin/env python3
"""Put a ChromeFi router (COMFAST CF-EW71 v2) back on COMFAST stock firmware, over SSH.

    python chromefi_to_stock.py D:\\Desktop\\chrometech\\comfast-backups\\CF-EW71-stock-PUYA.bin
    python chromefi_to_stock.py <image> --dry-run      # every check, upload and sysupgrade -T; writes nothing

This WIPES ChromeFi from the router: license, settings, rates, vouchers, sales. Staff use only, on the bench,
with the PC wired to the router's LAN side. It needs a router that boots ChromeFi with SSH on. For a bricked
unit use the U-Boot + TFTP appendix in README.md.

What it does:
  1. Checks the image: the known-good SHA-256, uImage header, `de ad c0 de` end marker, fits the firmware area.
  2. Logs in as root@10.0.0.1 (password from CHROMEFI_ROOT_PASS or a prompt; never stored).
  3. Checks the router: board comfast,cf-ew71-v2, /proc/mtd layout (u-boot, art, firmware 0xfd0000),
     free RAM. Records the MAC and the MD5 of u-boot and ART.
  4. Asks you to type the router's MAC to confirm.
  5. Uploads the image to /tmp, checks its SHA-256 there, runs `sysupgrade -T -F -n`, then `sysupgrade -F -n`.
     sysupgrade only writes the firmware area (from 0x20000). U-Boot, ART (MACs, radio calibration) and
     nvram are never touched, so the unit keeps its own MACs.
  6. Waits for stock at 192.168.10.1 and checks it answers with the same MAC. The PC needs an address in
     192.168.10.0/24 for this (e.g. 192.168.10.50); without one it tells you how to check by hand.

Writes a log per unit to work/to-stock/<MAC>-<time>.log (work/ is gitignored).
Needs: pip install paramiko
"""
import argparse, datetime, getpass, hashlib, os, re, socket, subprocess, sys, time

try:
    import paramiko
except ImportError:
    sys.exit("needs paramiko: pip install paramiko")

# CF-EW71-stock-PUYA.bin: stock V2.6.1.6 dumped from factory-fresh Puya unit 8C3D160A5925 on 2026-12-04,
# built by make_stock_image.py. Tested ChromeFi -> stock on that unit the same day.
KNOWN_SHA256 = "f4fd14ade009248429be6ebac623a3d98e7723c19f03c6547c4e265e34ffbd6f"
BOARD = "comfast,cf-ew71-v2"
FIRMWARE_SIZE = 0xFD0000
STOCK_IP = "192.168.10.1"
REMOTE_PATH = "/tmp/stock.bin"

ap = argparse.ArgumentParser(description="ChromeFi -> COMFAST stock over SSH (CF-EW71 v2)")
ap.add_argument("image", help="CF-EW71-stock-PUYA.bin")
ap.add_argument("--host", default="10.0.0.1", help="router LAN address (default 10.0.0.1)")
ap.add_argument("--user", default="root")
ap.add_argument("--sha256", default=KNOWN_SHA256, help="expected image SHA-256 (default: the tested image)")
ap.add_argument("--dry-run", action="store_true", help="check, upload and test only; write nothing")
ap.add_argument("--yes", action="store_true", help="skip the typed confirmation")
ap.add_argument("--wait", type=int, default=300, help="seconds to wait for stock to answer (default 300)")
ap.add_argument("--log-dir", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "work", "to-stock"))
a = ap.parse_args()

log_lines = []


def say(msg=""):
    print(msg, flush=True)
    log_lines.append(msg)


def fail(msg):
    say(f"STOP: {msg}")
    save_log("failed")
    sys.exit(1)


unit = "unknown"


def save_log(result):
    os.makedirs(a.log_dir, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    path = os.path.join(a.log_dir, f"{unit}-{stamp}-{result}.log")
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(log_lines) + "\n")
    print(f"log: {path}")


# 1. The image
say(f"== image {a.image}")
data = open(a.image, "rb").read()
sha = hashlib.sha256(data).hexdigest()
say(f"   {len(data)} bytes  sha256 {sha}")
if sha != a.sha256.lower():
    fail(f"SHA-256 is not the expected {a.sha256}. Wrong or damaged file.")
if data[:4] != b"\x27\x05\x19\x56":
    fail("no uImage header at the start: not a COMFAST stock image")
if data[-4:] != b"\xde\xad\xc0\xde":
    fail("no de ad c0 de end marker: not built by make_stock_image.py")
if len(data) > FIRMWARE_SIZE:
    fail("image is larger than the firmware area")
say("   uImage header, end marker, size: OK")

# 2. Log in
say(f"== connecting to {a.user}@{a.host}")
cli = paramiko.SSHClient()
cli.set_missing_host_key_policy(paramiko.AutoAddPolicy())  # host keys change on every reflash; bench use
from_env = os.environ.get("CHROMEFI_ROOT_PASS")
for attempt in range(1 if from_env else 3):
    password = from_env or getpass.getpass(f"{a.user}@{a.host} password: ")
    if any(ord(c) < 32 for c in password):
        # Ctrl+V at a hidden prompt in Windows PowerShell types ^V instead of pasting.
        say("   that contained an invisible control character: Ctrl+V doesn't paste here. Right-click to paste, or type it.")
        continue
    try:
        cli.connect(a.host, username=a.user, password=password, timeout=10, look_for_keys=False, allow_agent=False)
        break
    except paramiko.AuthenticationException:
        say("   wrong password" + ("" if from_env else " (right-click pastes; Ctrl+V doesn't)"))
    except Exception as e:
        fail(f"cannot reach {a.host}: {e}. Is the PC wired to the router's LAN side and on 10.0.0.x, with SSH on?")
else:
    fail("SSH login failed. Check the root password (CHROMEFI_ROOT_PASS, if set, is used as is).")
hk = cli.get_transport().get_remote_server_key()
say(f"   host key {hk.get_name()} {hk.fingerprint}")


def run(cmd, timeout=60):
    _, out, err = cli.exec_command(cmd, timeout=timeout)
    o = out.read().decode(errors="replace")
    e = err.read().decode(errors="replace")
    return out.channel.recv_exit_status(), o.strip(), e.strip()


# 3. The router
say("== checking the router")
_, board, _ = run("cat /tmp/sysinfo/board_name 2>/dev/null")
say(f"   board {board or '?'}")
if board != BOARD:
    fail(f"board is {board!r}, expected {BOARD!r}")
_, mtd, _ = run("cat /proc/mtd")
parts = {m.group(3): (int(m.group(1)), int(m.group(2), 16)) for m in re.finditer(r'mtd(\d+): ([0-9a-f]+) [0-9a-f]+ "([^"]+)"', mtd)}
for name, size in (("u-boot", 0x10000), ("art", 0x10000), ("firmware", FIRMWARE_SIZE)):
    if name not in parts or parts[name][1] != size:
        fail(f"/proc/mtd has no {name!r} of size {size:#x}; layout is not what this tool knows:\n{mtd}")
say("   partitions u-boot 64K, art 64K, firmware 0xfd0000: OK")
_, mac, _ = run("cat /sys/class/net/eth0/address")
mac = mac.lower()
if not re.fullmatch(r"([0-9a-f]{2}:){5}[0-9a-f]{2}", mac):
    fail(f"could not read the MAC (got {mac!r})")
unit = mac.replace(":", "").upper()
_, sums, _ = run(f"md5sum /dev/mtd{parts['u-boot'][0]} /dev/mtd{parts['art'][0]}")
md5 = [l.split()[0] for l in sums.splitlines()]
if len(md5) != 2:
    fail(f"could not read u-boot/ART checksums: {sums}")
_, rel, _ = run(". /etc/openwrt_release 2>/dev/null; echo \"$DISTRIB_DESCRIPTION\"")
_, flash, _ = run("dmesg | grep -m1 -iE 'spi-nor|m25p80'")
_, avail, _ = run("awk '/MemAvailable/ {print $2}' /proc/meminfo")
avail_kb = int(avail or 0)
say(f"   MAC {mac}   firmware {rel}")
say(f"   flash: {flash}")
say(f"   u-boot md5 {md5[0]}   ART md5 {md5[1]}  (both stay as they are)")
say(f"   MemAvailable {avail_kb // 1024} MB")
need_kb = len(data) // 1024 + 2048
if avail_kb < need_kb:
    fail(f"not enough free RAM for the image: {avail_kb} KB available, need {need_kb} KB. Reboot the router and retry.")

# 4. Confirm
if not a.dry_run and not a.yes:
    say("")
    say(f"This erases ChromeFi from {mac}: license, settings, rates, vouchers and sales data.")
    typed = input(f"Type this router's MAC ({mac}) to continue: ").strip().lower()
    if typed != mac:
        fail("confirmation did not match; nothing was changed")

# 5. Upload, verify, test, flash
say(f"== uploading to {REMOTE_PATH}")
stdin, out, err = cli.exec_command(f"cat > {REMOTE_PATH}")
for i in range(0, len(data), 32768):
    stdin.write(data[i:i + 32768])
stdin.channel.shutdown_write()
if out.channel.recv_exit_status() != 0:
    fail(f"upload failed: {err.read().decode(errors='replace')}")
_, rsha, _ = run(f"sha256sum {REMOTE_PATH}")
if rsha.split()[:1] != [sha]:
    run(f"rm -f {REMOTE_PATH}")
    fail(f"SHA-256 on the router does not match ({rsha}); removed the upload")
say("   SHA-256 on the router: OK")
rc, o, e = run(f"sysupgrade -T -F -n {REMOTE_PATH} 2>&1")
say("   sysupgrade -T -F -n: " + (o or e).replace("\n", " | "))
if rc != 0:
    run(f"rm -f {REMOTE_PATH}")
    fail("sysupgrade's test refused the image; removed the upload")

if a.dry_run:
    run(f"rm -f {REMOTE_PATH}")
    say("== dry run: every check passed. Nothing was written; the upload was removed.")
    cli.close()
    save_log("dry-run")
    sys.exit(0)

say("== flashing (sysupgrade -F -n). Do not power off the router.")
run(f"(sleep 1; sysupgrade -F -n {REMOTE_PATH}) >/dev/null 2>&1 </dev/null &", timeout=15)
cli.close()
t0 = time.time()

# 6. Wait for stock and check the MAC
say(f"== waiting up to {a.wait} s for stock at {STOCK_IP}")


def http_up(ip):
    try:
        with socket.create_connection((ip, 80), timeout=3) as s:
            s.sendall(b"GET / HTTP/1.0\r\n\r\n")
            return s.recv(12).startswith(b"HTTP/")
    except OSError:
        return False


def arp_mac(ip):
    cmd = ["arp", "-a", ip] if os.name == "nt" else ["ip", "neigh", "show", ip]
    try:
        o = subprocess.run(cmd, capture_output=True, text=True, timeout=10).stdout
    except Exception:
        return None
    m = re.search(r"([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}", o)
    return m.group(0).replace("-", ":").lower() if m else None


time.sleep(60)  # the write takes ~25 s, then a reboot; 10.0.0.1 and 192.168.10.1 are both silent meanwhile
up = False
while time.time() - t0 < a.wait:
    if http_up(STOCK_IP):
        up = True
        break
    time.sleep(5)
if not up:
    say(f"   no answer from {STOCK_IP} after {a.wait} s.")
    say("   If the PC has no 192.168.10.x address, give it one (e.g. 192.168.10.50/24) and open http://192.168.10.1.")
    say("   If the router never comes back, watch it on serial (README.md); the image may not suit this unit.")
    save_log("unverified")
    sys.exit(2)
say(f"   stock web UI answers after {time.time() - t0:.0f} s")
seen = arp_mac(STOCK_IP)
if seen == mac:
    say(f"   MAC {seen}: same as before (the unit's own ART)")
else:
    say(f"   MAC seen {seen}, expected {mac}. Check the unit before using it.")
    save_log("mac-mismatch")
    sys.exit(3)
say("== done: the router is on COMFAST stock (http://192.168.10.1, admin/admin).")
say("   Stock formats its settings area on first boot; leave it powered for another minute.")
save_log("ok")

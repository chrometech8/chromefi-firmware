"""Chromefi-rts tool: put a ChromeFi router (COMFAST CF-EW71 v2) back on
COMFAST stock firmware over SSH. The same steps as
openwrt/tools/recovery/chromefi_to_stock.py, plus the license guard:

  1. SSH in as root, check the board and flash layout, read the MAC, the
     MD5 of u-boot and ART (both stay untouched), and the router's own
     license key and device ID (the same pair it validates with).
  2. Guard: ChromeFi Manager hands out the stock image only for a router
     whose license is activated on it and active
     (POST /api/downloads/stock/, see chromefi-manager's
     downloads.services.authorize_stock_firmware). A trial machine, or one
     whose license is suspended, expired or revoked, gets nothing.
  3. Check the image (pinned SHA-256, uImage header, end marker, size).
  4. The technician types the router's MAC to confirm.
  5. Upload to /tmp, check the SHA-256 there, `sysupgrade -T -F -n`.
  6. Free the router's license in Manager (POST /api/downloads/stock/release/),
     so the key can be activated on another machine. If that fails, the
     upload is removed and nothing is written.
  7. `sysupgrade -F -n`. sysupgrade writes only the firmware area, so
     U-Boot, ART (MACs, radio calibration) and nvram stay as they are.
  8. Wait for stock at 192.168.10.1 and check it answers with the same MAC.
     If the PC's adapter to the router has a fixed address, the tool adds
     192.168.10.50/24 to it for the run (one UAC prompt) and removes it
     again at the end.

Only Manager accounts with the admin or technician role may use it.
The root password is typed per run and never stored.
"""

import hashlib
import os
import re
import socket
import subprocess
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import paramiko
import requests

# CF-EW71-stock-PUYA.bin: stock V2.6.1.6 dumped from a factory-fresh Puya
# unit (the whole fleet is EW71 v2 Puya). Tested ChromeFi -> stock on two
# units. Anything else from Manager is refused: a different file needs a
# new Flasher build that names it here.
STOCK_SHA256 = "f4fd14ade009248429be6ebac623a3d98e7723c19f03c6547c4e265e34ffbd6f"
BOARD = "comfast,cf-ew71-v2"
FIRMWARE_SIZE = 0xFD0000
STOCK_IP = "192.168.10.1"
REMOTE_PATH = "/tmp/stock.bin"
WAIT_SECONDS = 300

# What Manager's refusal reasons mean to a technician.
_REFUSALS = {
    "not_found": "this router's license key is not activated on this router in ChromeFi Manager.",
    "not_active": "this router's license is {status}, not active.",
}

STOCK_ROLES = ("admin", "technician")


class RtsError(Exception):
    """A stop with a message for the technician. Nothing has been written to
    the router when one of these is raised before the flash step."""


class AuthFailed(RtsError):
    pass


@dataclass
class RouterInfo:
    mac: str  # lower-case, colon-separated (eth0)
    board: str
    release: str
    flash: str
    uboot_md5: str
    art_md5: str
    mem_available_kb: int
    license_key: str
    device_id: str  # what the router validates its license with (license.sh get_device_mac)
    firmware_version: str


def connect(host: str, password: str, user: str = "root") -> paramiko.SSHClient:
    if any(ord(c) < 32 for c in password):
        raise AuthFailed("The password contains an invisible control character. Type it again.")
    cli = paramiko.SSHClient()
    # Host keys change on every reflash, and this is bench use on a cable.
    cli.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    try:
        # Every wait bounded, so a host that accepts the TCP connection but
        # never speaks SSH can't hang the run.
        cli.connect(host, username=user, password=password, timeout=10, banner_timeout=15,
                    auth_timeout=20, channel_timeout=20, look_for_keys=False, allow_agent=False)
    except paramiko.AuthenticationException:
        raise AuthFailed(f"Wrong root password for {host}.") from None
    except (OSError, paramiko.SSHException) as exc:
        raise RtsError(f"Cannot reach {host} over SSH ({exc}). Is the PC wired to the router's LAN "
                       "side and on 10.0.0.x?") from None
    return cli


def _run(cli: paramiko.SSHClient, cmd: str, timeout: int = 60) -> tuple[int, str, str]:
    _, out, err = cli.exec_command(cmd, timeout=timeout)
    o = out.read().decode(errors="replace")
    e = err.read().decode(errors="replace")
    return out.channel.recv_exit_status(), o.strip(), e.strip()


def inspect_router(cli: paramiko.SSHClient, image_size_hint: int = 7 * 1024 * 1024) -> RouterInfo:
    _, board, _ = _run(cli, "cat /tmp/sysinfo/board_name 2>/dev/null")
    if board != BOARD:
        raise RtsError(f"This router is {board or 'unknown'!r}, not a COMFAST CF-EW71 v2 ({BOARD}).")

    _, mtd, _ = _run(cli, "cat /proc/mtd")
    parts = {m.group(3): (int(m.group(1)), int(m.group(2), 16))
             for m in re.finditer(r'mtd(\d+): ([0-9a-f]+) [0-9a-f]+ "([^"]+)"', mtd)}
    for name, size in (("u-boot", 0x10000), ("art", 0x10000), ("firmware", FIRMWARE_SIZE)):
        if name not in parts or parts[name][1] != size:
            raise RtsError(f"The flash layout is not the one this tool knows (no {name!r} of size "
                           f"{size:#x}). Nothing was changed.")

    _, mac, _ = _run(cli, "cat /sys/class/net/eth0/address")
    mac = mac.lower()
    if not re.fullmatch(r"([0-9a-f]{2}:){5}[0-9a-f]{2}", mac):
        raise RtsError(f"Could not read the router's MAC (got {mac!r}).")

    _, sums, _ = _run(cli, f"md5sum /dev/mtd{parts['u-boot'][0]} /dev/mtd{parts['art'][0]}")
    md5 = [line.split()[0] for line in sums.splitlines()]
    if len(md5) != 2:
        raise RtsError(f"Could not read the u-boot/ART checksums ({sums}).")

    _, release, _ = _run(cli, '. /etc/openwrt_release 2>/dev/null; echo "$DISTRIB_DESCRIPTION"')
    _, flash, _ = _run(cli, "dmesg | grep -m1 -iE 'spi-nor|m25p80'")
    _, avail, _ = _run(cli, "awk '/MemAvailable/ {print $2}' /proc/meminfo")

    _, license_key, _ = _run(cli, "uci -q get pisowifi.settings.license_key")
    # Same as get_device_mac() in /etc/pisowifi/license.sh: br-lan's MAC,
    # else eth0's, upper-case. It's the device ID Manager bound the license to.
    _, device_id, _ = _run(
        cli,
        "m=$(cat /sys/class/net/br-lan/address 2>/dev/null); "
        '[ -n "$m" ] || m=$(cat /sys/class/net/eth0/address 2>/dev/null); '
        "echo \"$m\" | tr 'a-z' 'A-Z'",
    )
    _, fw_version, _ = _run(cli, "cat /etc/chromefi-version 2>/dev/null")

    return RouterInfo(
        mac=mac, board=board, release=release, flash=flash, uboot_md5=md5[0], art_md5=md5[1],
        mem_available_kb=int(avail) if avail.isdigit() else 0, license_key=license_key.strip(),
        device_id=device_id.strip(), firmware_version=fw_version.strip(),
    )


def _post(session: requests.Session, api_base: str, path: str, body: dict, timeout: int) -> requests.Response:
    origin = api_base.rsplit("/api", 1)[0]
    try:
        return session.post(
            f"{api_base}{path}",
            json=body,
            headers={
                # Django's CSRF check on a signed-in session's POST, same as
                # remote_firmware.login: token plus a matching Origin/Referer.
                "X-CSRFToken": session.cookies.get("csrftoken", ""),
                "Origin": origin,
                "Referer": f"{origin}/",
            },
            timeout=timeout,
        )
    except requests.RequestException as exc:
        raise RtsError(f"Could not reach ChromeFi Manager ({exc}).") from None


_NOT_ALLOWED_ACCOUNT = ("ChromeFi Manager refused this account: the Chromefi-rts tool needs an admin or "
                        "technician account. Sign in with one and retry.")


def fetch_stock_image(session: requests.Session, api_base: str, license_key: str, device_id: str) -> bytes:
    """The guard. Manager answers with the image only for an admin or
    technician account and an activated, active license on this device;
    anything else is an RtsError naming why."""
    if not license_key:
        raise RtsError("This router has no license key: it was never activated (trial or unlicensed). "
                       "Only a machine with an active ChromeFi license can be returned to stock.")
    resp = _post(session, api_base, "/downloads/stock/",
                 {"license_key": license_key, "device_id": device_id}, timeout=120)

    if resp.status_code == 200:
        return resp.content
    try:
        body = resp.json()
    except ValueError:
        body = {}
    if resp.status_code == 403 and body.get("allowed") is False:
        reason = _REFUSALS.get(body.get("reason"), "ChromeFi Manager refused it ({reason}).")
        raise RtsError("Return to stock is not allowed: "
                       + reason.format(status=body.get("status") or "not active", reason=body.get("reason")))
    if resp.status_code == 401:
        raise RtsError("ChromeFi Manager did not accept this sign-in. Sign in again and retry.")
    if resp.status_code == 403:
        raise RtsError(_NOT_ALLOWED_ACCOUNT)
    if resp.status_code == 404:
        raise RtsError("No stock firmware is published in ChromeFi Manager yet (Images > Comfast EW-71 Stock).")
    raise RtsError(f"ChromeFi Manager answered HTTP {resp.status_code}: {resp.text[:200].strip()}")


def release_license(session: requests.Session, api_base: str, license_key: str, device_id: str) -> None:
    """Frees the router's license in Manager. Called after the upload is
    tested and before the flash starts, while this PC still reaches Manager
    through the router; an RtsError here means: don't flash."""
    resp = _post(session, api_base, "/downloads/stock/release/",
                 {"license_key": license_key, "device_id": device_id}, timeout=30)
    if resp.status_code == 200:
        return
    if resp.status_code == 401:
        raise RtsError("ChromeFi Manager did not accept this sign-in while freeing the license. Sign in "
                       "again and retry; nothing was written.")
    if resp.status_code == 403:
        try:
            refused = resp.json().get("released") is False
        except ValueError:
            refused = False
        raise RtsError("ChromeFi Manager would not free this router's license (it's no longer bound to "
                       "it); nothing was written." if refused else _NOT_ALLOWED_ACCOUNT)
    raise RtsError(f"Could not free the license (HTTP {resp.status_code}); nothing was written.")


def check_image(data: bytes) -> str:
    sha = hashlib.sha256(data).hexdigest()
    if sha != STOCK_SHA256:
        raise RtsError(f"The stock image from ChromeFi Manager is not the tested one (SHA-256 {sha}). "
                       "Nothing was changed.")
    if data[:4] != b"\x27\x05\x19\x56":
        raise RtsError("The stock image has no uImage header.")
    if data[-4:] != b"\xde\xad\xc0\xde":
        raise RtsError("The stock image has no de ad c0 de end marker.")
    if len(data) > FIRMWARE_SIZE:
        raise RtsError("The stock image is larger than the firmware area.")
    return sha


def upload_and_test(cli: paramiko.SSHClient, data: bytes, sha: str,
                    progress_fn: Callable[[float], None]) -> str:
    stdin, out, err = cli.exec_command(f"cat > {REMOTE_PATH}")
    chunk = 32768
    for i in range(0, len(data), chunk):
        stdin.write(data[i:i + chunk])
        progress_fn(min(1.0, (i + chunk) / len(data)))
    stdin.channel.shutdown_write()
    if out.channel.recv_exit_status() != 0:
        raise RtsError(f"Upload failed: {err.read().decode(errors='replace')}")
    _, rsha, _ = _run(cli, f"sha256sum {REMOTE_PATH}")
    if rsha.split()[:1] != [sha]:
        remove_upload(cli)
        raise RtsError("The SHA-256 on the router does not match; removed the upload. Nothing was changed.")
    rc, o, e = _run(cli, f"sysupgrade -T -F -n {REMOTE_PATH} 2>&1")
    if rc != 0:
        remove_upload(cli)
        raise RtsError(f"sysupgrade's test refused the image ({(o or e)[:200]}); removed the upload.")
    return (o or e).replace("\n", " | ") or "OK"


def remove_upload(cli: paramiko.SSHClient) -> None:
    try:
        _run(cli, f"rm -f {REMOTE_PATH}", timeout=15)
    except (OSError, paramiko.SSHException):
        pass


def start_flash(cli: paramiko.SSHClient) -> None:
    # Detached so the SSH session can close before sysupgrade kills it.
    _run(cli, f"(sleep 1; sysupgrade -F -n {REMOTE_PATH}) >/dev/null 2>&1 </dev/null &", timeout=15)
    cli.close()


STOCK_PC_IP = "192.168.10.50"
# The elevated helper takes the address away again when the run ends (the
# Flasher creates the flag file), or after this long if the Flasher never
# does (closed or crashed mid-run).
STOCK_PC_IP_MAX_MINUTES = 15

# Runs elevated (one UAC prompt): add the address, wait for the flag file,
# remove the address. One script so the technician is asked only once.
_STOCK_IP_SCRIPT = r"""
param([int]$Index, [string]$Ip, [string]$Flag, [string]$Log, [int]$Minutes)
try {
    New-NetIPAddress -InterfaceIndex $Index -IPAddress $Ip -PrefixLength 24 -ErrorAction Stop | Out-Null
    Set-Content -Path $Log -Value "added" -Encoding ASCII
} catch {
    Set-Content -Path $Log -Value ("failed: " + $_.Exception.Message) -Encoding ASCII
    exit 1
}
$deadline = (Get-Date).AddMinutes($Minutes)
while (-not (Test-Path $Flag) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
Remove-NetIPAddress -InterfaceIndex $Index -IPAddress $Ip -Confirm:$false -ErrorAction SilentlyContinue
Add-Content -Path $Log -Value "removed" -Encoding ASCII
Remove-Item -Path $Flag -ErrorAction SilentlyContinue
"""


def _powershell(command: str, timeout: int = 20) -> str:
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        return subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
            capture_output=True, text=True, timeout=timeout, creationflags=flags,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


class StockAddress:
    """A temporary 192.168.10.50/24 on the PC's adapter to the router, so the
    tool can reach stock at 192.168.10.1 after the flash. `release()` (call
    it when the run ends, however it ends) has the elevated helper remove it."""

    def __init__(self, flag: Path | None):
        self._flag = flag

    def release(self) -> None:
        if self._flag is not None:
            try:
                self._flag.write_text("done", encoding="ascii")
            except OSError:
                pass
            self._flag = None


def add_stock_address(cli: paramiko.SSHClient, log: Callable[[str], None]) -> StockAddress:
    """Best effort: on any problem it logs how to do it by hand and the run
    goes on (it then just ends "unverified" instead of checking the MAC)."""
    if os.name != "nt":
        return StockAddress(None)
    local_ip = cli.get_transport().sock.getsockname()[0]
    info = _powershell(
        f"$a = Get-NetIPAddress -AddressFamily IPv4 -IPAddress '{local_ip}' -ErrorAction SilentlyContinue | "
        "Select-Object -First 1; if (-not $a) { exit }; "
        "$i = Get-NetIPInterface -InterfaceIndex $a.InterfaceIndex -AddressFamily IPv4; "
        "$has = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -like '192.168.10.*' }).Count; "
        "'{0}|{1}|{2}|{3}' -f $a.InterfaceIndex, $a.InterfaceAlias, $i.Dhcp, $has"
    )
    parts = info.split("|")
    if len(parts) != 4 or not parts[0].isdigit():
        log(f"   Could not find the network adapter with {local_ip}; to check stock automatically, give it "
            f"{STOCK_PC_IP}/24 by hand.")
        return StockAddress(None)
    index, alias, dhcp, has = parts
    if has != "0":
        log("   This PC already has a 192.168.10.x address; it can reach stock as it is.")
        return StockAddress(None)
    if dhcp.lower() == "enabled":
        log(f"   {alias} gets its address by DHCP; stock's DHCP will give it a 192.168.10.x address "
            "after the reboot.")
        return StockAddress(None)

    work = Path(tempfile.mkdtemp(prefix="chromefi-rts-ip-"))
    script, flag, result = work / "stock-ip.ps1", work / "done.flag", work / "result.txt"
    script.write_text(_STOCK_IP_SCRIPT, encoding="utf-8")
    args = (f'-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{script}" -Index {index} '
            f'-Ip {STOCK_PC_IP} -Flag "{flag}" -Log "{result}" -Minutes {STOCK_PC_IP_MAX_MINUTES}')
    log(f"   Adding {STOCK_PC_IP}/24 to {alias} for this run (Windows asks for permission)...")
    import ctypes  # Windows only; ShellExecute "runas" is what shows the UAC prompt
    rc = ctypes.windll.shell32.ShellExecuteW(None, "runas", "powershell.exe", args, None, 0)
    if rc <= 32:
        log(f"   Not added (permission refused or unavailable). To check stock automatically, give {alias} "
            f"{STOCK_PC_IP}/24 by hand.")
        return StockAddress(None)
    deadline = time.time() + 60
    while time.time() < deadline and not result.exists():
        time.sleep(0.5)
    outcome = result.read_text(encoding="ascii", errors="replace").strip() if result.exists() else ""
    if outcome.startswith("added"):
        log(f"   Added {STOCK_PC_IP}/24 to {alias}; it is removed again when this run ends.")
        return StockAddress(flag)
    log(f"   Could not add {STOCK_PC_IP}/24 to {alias} ({outcome or 'no answer'}). To check stock "
        "automatically, add it by hand.")
    return StockAddress(None)


def _http_up(ip: str) -> bool:
    try:
        with socket.create_connection((ip, 80), timeout=3) as s:
            s.sendall(b"GET / HTTP/1.0\r\n\r\n")
            return s.recv(12).startswith(b"HTTP/")
    except OSError:
        return False


def _arp_mac(ip: str) -> str | None:
    cmd = ["arp", "-a", ip] if os.name == "nt" else ["ip", "neigh", "show", ip]
    # No console window flashing up from the packaged (windowed) app.
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        o = subprocess.run(cmd, capture_output=True, text=True, timeout=10, creationflags=flags).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    m = re.search(r"([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}", o)
    return m.group(0).replace("-", ":").lower() if m else None


def wait_for_stock(mac: str, log: Callable[[str], None], progress_fn: Callable[[float], None],
                   wait: int = WAIT_SECONDS) -> str:
    """'ok', 'unverified' (no answer in time) or 'mac-mismatch'."""
    t0 = time.time()
    # The write takes ~25 s, then a reboot; nothing answers meanwhile.
    while time.time() - t0 < 60:
        progress_fn((time.time() - t0) / wait)
        time.sleep(1)
    while time.time() - t0 < wait:
        progress_fn((time.time() - t0) / wait)
        if _http_up(STOCK_IP):
            log(f"   Stock web UI answers after {time.time() - t0:.0f} s.")
            seen = _arp_mac(STOCK_IP)
            if seen == mac:
                log(f"   MAC {seen}: the same as before (the unit's own ART).")
                return "ok"
            log(f"   MAC seen {seen}, expected {mac}. Check the unit before using it.")
            return "mac-mismatch"
        time.sleep(5)
    log(f"   No answer from {STOCK_IP} after {wait} s.")
    log("   Open http://192.168.10.1 from a PC with a 192.168.10.x address to check it. If the router "
        "never comes back, it needs serial recovery (openwrt/tools/recovery/README.md).")
    return "unverified"

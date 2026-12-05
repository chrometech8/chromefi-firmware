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
  5. Upload to /tmp, check the SHA-256 there, `sysupgrade -T -F -n`. The
     image goes with a tiny settings bundle (-f, see stock_first_boot_bundle)
     that sets stock's Wi-Fi country to US on its first boot.
  6. Free the router's license in Manager (POST /api/downloads/stock/release/),
     so the key can be activated on another machine. If that fails, the
     upload is removed and nothing is written.
  7. `sysupgrade -F -n -f <bundle>`. sysupgrade writes only the firmware area, so
     U-Boot, ART (MACs, radio calibration) and nvram stay as they are.
  8. Wait for stock at 192.168.10.1 and check it answers with the same MAC.
     The tool gives the PC's adapter to the router 192.168.10.50/24 for the
     check once the flash has started (one UAC prompt, asked beforehand),
     and leaves it there so stock's web page opens over the cable; it is put
     back as it was (DHCP included) when the next run starts or the Flasher
     closes.

Only Manager accounts with the admin or technician role may use it.
The root password is typed per run and never stored.
"""

import hashlib
import io
import os
import re
import socket
import subprocess
import tarfile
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
REMOTE_BUNDLE_PATH = "/tmp/stock-first-boot.tgz"

# Stock V2.6.1.6 writes `option country CN` and `channel auto` into its
# Wi-Fi config on first boot (lib/wifi/mac80211.sh) and announces CN in its
# beacons (hostapd ieee80211d=1). That lets auto channel land on 12 or 13,
# which many PCs never scan (the stock SSID is then visible to phones only),
# and PCs that follow 802.11d (Realtek's default) take CN's channel rules
# from it, which hides 5 GHz networks on 100-144 from them: a client's own
# Wi-Fi seems to vanish. US (one of the three countries stock's own Wi-Fi
# page offers) keeps auto channel on 1-11 and matches what PCs assume.
STOCK_WIFI_COUNTRY = "US"

# Runs once on stock's first boot: /etc/init.d/boot generates the Wi-Fi
# config, then sources each /etc/uci-defaults file and deletes it when it
# succeeds. The settings bundle carrying it is unpacked by stock's preinit
# (80_mount_root) before that, and stock deletes the bundle itself at the end
# of boot (init.d/done). Nothing else in stock's factory state changes; a
# factory reset on stock brings CN back.
_STOCK_FIRST_BOOT_SCRIPT = f"""# ChromeFi rts tool: stock announces CN by default; see flasher/app/rts.py.
for radio in $(uci -q show wireless | grep '=wifi-device$' | cut -d. -f2 | cut -d= -f1); do
	uci -q set wireless.$radio.country={STOCK_WIFI_COUNTRY}
done
uci -q commit wireless
exit 0
"""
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


# Where a ChromeFi router's LAN can be: 10.0.0.1 normally, 172.31.0.1 when
# its WAN side also uses 10.0.0.x (etc/pisowifi/lan-guard.sh), 172.31.88.1
# on firmware from before the /16 LAN.
DEFAULT_ROUTER_HOST = "10.0.0.1"
RELOCATED_ROUTER_HOSTS = ("172.31.0.1", "172.31.88.1")


def _connect_once(host: str, password: str, user: str) -> paramiko.SSHClient:
    cli = paramiko.SSHClient()
    # Host keys change on every reflash, and this is bench use on a cable.
    cli.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    # Every wait bounded, so a host that accepts the TCP connection but
    # never speaks SSH can't hang the run.
    cli.connect(host, username=user, password=password, timeout=10, banner_timeout=15,
                auth_timeout=20, channel_timeout=20, look_for_keys=False, allow_agent=False)
    return cli


def connect(host: str, password: str, user: str = "root",
            log: Callable[[str], None] = lambda _m: None) -> tuple[paramiko.SSHClient, str]:
    """(client, the address that answered). For the default 10.0.0.1 it also
    tries the addresses a relocated ChromeFi LAN uses."""
    if any(ord(c) < 32 for c in password):
        raise AuthFailed("The password contains an invisible control character. Type it again.")
    hosts = [host] + (list(RELOCATED_ROUTER_HOSTS) if host == DEFAULT_ROUTER_HOST else [])
    first_error = None
    for candidate in hosts:
        if candidate != host:
            log(f"   No answer at {host}; trying {candidate} (where ChromeFi moves its LAN when its WAN "
                "also uses 10.0.0.x)...")
        try:
            return _connect_once(candidate, password, user), candidate
        except paramiko.AuthenticationException:
            raise AuthFailed(f"Wrong root password for {candidate}.") from None
        except (OSError, paramiko.SSHException) as exc:
            first_error = first_error or exc
    raise RtsError(f"Cannot reach {host} over SSH ({first_error}). Is the PC wired to the router's LAN side "
                   "and in its network (10.0.0.x, or by DHCP from the router)? Over the router's WiFi, SSH "
                   "first has to be allowed on its admin page: System > Features & Access > SSH over WiFi.")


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


def stock_first_boot_bundle() -> bytes:
    """The sysupgrade -f settings bundle: just the one-time script above,
    at etc/uci-defaults/ (unpacked in / by stock's preinit)."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz", format=tarfile.USTAR_FORMAT) as tar:
        for name in ("etc", "etc/uci-defaults"):
            entry = tarfile.TarInfo(name)
            entry.type, entry.mode = tarfile.DIRTYPE, 0o755
            tar.addfile(entry)
        body = _STOCK_FIRST_BOOT_SCRIPT.encode("ascii")
        entry = tarfile.TarInfo("etc/uci-defaults/99-chromefi-wifi-country")
        entry.size, entry.mode = len(body), 0o755
        tar.addfile(entry, io.BytesIO(body))
    return buf.getvalue()


def _upload(cli: paramiko.SSHClient, path: str, data: bytes) -> None:
    stdin, out, err = cli.exec_command(f"cat > {path}")
    stdin.write(data)
    stdin.channel.shutdown_write()
    if out.channel.recv_exit_status() != 0:
        raise RtsError(f"Upload failed: {err.read().decode(errors='replace')}")


def upload_and_test(cli: paramiko.SSHClient, data: bytes, sha: str,
                    progress_fn: Callable[[float], None]) -> str:
    _upload(cli, REMOTE_BUNDLE_PATH, stock_first_boot_bundle())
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
    rc, o, e = _run(cli, f"sysupgrade -T -F -n -f {REMOTE_BUNDLE_PATH} {REMOTE_PATH} 2>&1")
    if rc != 0:
        remove_upload(cli)
        raise RtsError(f"sysupgrade's test refused the image ({(o or e)[:200]}); removed the upload.")
    return (o or e).replace("\n", " | ") or "OK"


def remove_upload(cli: paramiko.SSHClient) -> None:
    try:
        _run(cli, f"rm -f {REMOTE_PATH} {REMOTE_BUNDLE_PATH}", timeout=15)
    except (OSError, paramiko.SSHException):
        pass


def start_flash(cli: paramiko.SSHClient) -> None:
    # Detached so the SSH session can close before sysupgrade kills it.
    # -f overrides -n for the settings: only the first-boot bundle is
    # carried over (written after the image, where stock's settings area
    # starts), none of ChromeFi's own config.
    _run(cli, f"(sleep 1; sysupgrade -F -n -f {REMOTE_BUNDLE_PATH} {REMOTE_PATH}) >/dev/null 2>&1 </dev/null &",
         timeout=15)
    cli.close()


STOCK_PC_IP = "192.168.10.50"
# The elevated helper puts the PC back as it was when the run ends (the
# Flasher creates the done flag), or after this long if the Flasher never
# does (closed or crashed mid-run).
STOCK_PC_IP_MAX_MINUTES = 15
# Once the flash has started the address is kept, so the technician can open
# stock's web page over the cable (stock has no DHCP on its LAN port). It goes
# when the next run starts or the Flasher closes, or after this long.
STOCK_PC_IP_KEEP_MINUTES = 60

# Runs elevated (one UAC prompt per run). It waits for the Flasher's "go"
# (sent once sysupgrade has started, so a DHCP change can't cut the SSH
# session), then gives the adapter to the router 192.168.10.50/24 plus an
# on-link route to 192.168.10.1 (so stock is reached on THIS adapter even if
# another network, e.g. the office Wi-Fi, is also 192.168.10.x). On "done" it
# removes both and turns DHCP back on if it was on. "keep" (sent after the
# flash) pushes the deadline out to $KeepMinutes from then.
_STOCK_IP_SCRIPT = r"""
param([int]$Index, [string]$Ip, [string]$Go, [string]$Done, [string]$Keep, [string]$Log, [int]$Minutes,
      [int]$KeepMinutes)
function Note([string]$m) { Add-Content -Path $Log -Value $m -Encoding ASCII }
Note "ready"
$deadline = (Get-Date).AddMinutes($Minutes)
while (-not (Test-Path $Go) -and -not (Test-Path $Done) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
if (-not (Test-Path $Go)) { Note "not needed"; Remove-Item -Path $Done -ErrorAction SilentlyContinue; exit 0 }
$dhcp = (Get-NetIPInterface -InterfaceIndex $Index -AddressFamily IPv4).Dhcp
try {
    if ($dhcp -eq "Enabled") { Set-NetIPInterface -InterfaceIndex $Index -AddressFamily IPv4 -Dhcp Disabled -ErrorAction Stop }
    New-NetIPAddress -InterfaceIndex $Index -IPAddress $Ip -PrefixLength 24 -ErrorAction Stop | Out-Null
    New-NetRoute -InterfaceIndex $Index -DestinationPrefix "192.168.10.1/32" -NextHop "0.0.0.0" -RouteMetric 1 -ErrorAction SilentlyContinue | Out-Null
    Note "added"
} catch {
    Note ("failed: " + $_.Exception.Message)
}
$kept = $false
while (-not (Test-Path $Done) -and (Get-Date) -lt $deadline) {
    if (-not $kept -and (Test-Path $Keep)) { $kept = $true; $deadline = (Get-Date).AddMinutes($KeepMinutes); Note "kept" }
    Start-Sleep -Seconds 2
}
Remove-NetRoute -InterfaceIndex $Index -DestinationPrefix "192.168.10.1/32" -Confirm:$false -ErrorAction SilentlyContinue
Remove-NetIPAddress -InterfaceIndex $Index -IPAddress $Ip -Confirm:$false -ErrorAction SilentlyContinue
if ($dhcp -eq "Enabled") { Set-NetIPInterface -InterfaceIndex $Index -AddressFamily IPv4 -Dhcp Enabled -ErrorAction SilentlyContinue }
Note "removed"
Remove-Item -Path $Done, $Go, $Keep -ErrorAction SilentlyContinue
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


@dataclass
class PcLink:
    """The PC side of the SSH connection to the router."""

    index: int | None  # Windows interface index of the adapter to the router
    alias: str
    dhcp: bool
    adapter_has_stock_ip: bool  # this adapter already has a 192.168.10.x address
    other_has_stock_subnet: bool  # another adapter (office Wi-Fi...) is on 192.168.10.x
    wifi: bool = False  # the PC reaches the router over its WiFi, not a cable


def _manager_reachable(api_base: str) -> bool:
    """Any real HTTPS answer from ChromeFi Manager. A captive portal can't
    fake one (it can't present Manager's certificate)."""
    try:
        requests.get(f"{api_base}/auth/session/", timeout=8)
        return True
    except requests.RequestException:
        return False


def inspect_pc(cli: paramiko.SSHClient, api_base: str, log: Callable[[str], None] = lambda m: None) -> PcLink:
    """Which adapter reaches the router (cable or its WiFi), and is anything
    about this PC going to break the run? Raises RtsError when ChromeFi
    Manager is reached through the router itself and doesn't answer: an
    unpaid portal client gets no internet, so every Manager call would time
    out. Through the router is fine when it does answer (the PC is an
    always-allowed device on the IP Binding page, or has paid time)."""
    if os.name != "nt":
        return PcLink(None, "", False, False, False)
    local_ip = cli.get_transport().sock.getsockname()[0]
    manager_host = api_base.split("://", 1)[-1].split("/", 1)[0].split(":", 1)[0]
    try:
        manager_ip = socket.gethostbyname(manager_host)
    except OSError:
        manager_ip = ""
    info = _powershell(
        f"$a = Get-NetIPAddress -AddressFamily IPv4 -IPAddress '{local_ip}' -ErrorAction SilentlyContinue | "
        "Select-Object -First 1; if (-not $a) { exit }; "
        "$i = Get-NetIPInterface -InterfaceIndex $a.InterfaceIndex -AddressFamily IPv4; "
        "$s = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -like '192.168.10.*' }); "
        "$mine = @($s | Where-Object { $_.InterfaceIndex -eq $a.InterfaceIndex }).Count; "
        "$other = @($s | Where-Object { $_.InterfaceIndex -ne $a.InterfaceIndex }).Count; "
        "$w = (Get-NetAdapter -InterfaceIndex $a.InterfaceIndex -ErrorAction SilentlyContinue).PhysicalMediaType; "
        + (f"$r = (Find-NetRoute -RemoteIPAddress '{manager_ip}' -ErrorAction SilentlyContinue | "
           "Select-Object -First 1).InterfaceIndex; " if manager_ip else "$r = ''; ")
        + "'{0}|{1}|{2}|{3}|{4}|{5}|{6}' -f $a.InterfaceIndex, $a.InterfaceAlias, $i.Dhcp, $mine, $other, $r, $w"
    )
    parts = info.split("|")
    if len(parts) != 7 or not parts[0].isdigit():
        return PcLink(None, "", False, False, False)
    index, alias, dhcp, mine, other, manager_if, media = parts
    wifi = "802.11" in media
    if manager_if == index:
        if not _manager_reachable(api_base):
            how = "the router's WiFi" if wifi else "the cable to the ChromeFi router"
            raise RtsError(
                f"This PC reaches ChromeFi Manager through {alias}, {how}, where it is an unpaid portal client "
                "with no internet. Either let this PC online through the router (on its admin page, IP Binding: "
                "add this PC as always allowed), or connect it to the internet another way. Nothing was changed.")
        log(f"   This PC's internet goes through the router ({alias}); ChromeFi Manager answers, so that's fine "
            "until the flash.")
    return PcLink(int(index), alias, dhcp.lower() == "enabled", mine != "0", other != "0", wifi)


class StockAddress:
    """The elevated helper that gives the PC a 192.168.10.50 on the adapter to
    the router for the stock check. go() once the flash has started; then
    keep() (so stock's web page stays reachable over the cable) or release()
    when the run ends. A kept address is released when the next run starts or
    the Flasher closes."""

    def __init__(self, work: Path | None = None):
        self._work = work

    @property
    def active(self) -> bool:
        return self._work is not None

    def go(self, log: Callable[[str], None]) -> bool:
        if self._work is None:
            return False
        try:
            (self._work / "go.flag").write_text("go", encoding="ascii")
        except OSError:
            return False
        result = self._work / "result.txt"
        deadline = time.time() + 30
        while time.time() < deadline:
            text = result.read_text(encoding="ascii", errors="replace") if result.exists() else ""
            if "added" in text:
                log(f"   Added {STOCK_PC_IP}/24 to this PC's adapter to the router.")
                return True
            if "failed" in text:
                log(f"   Could not add {STOCK_PC_IP}/24: {text.split('failed:', 1)[-1].strip()[:200]}")
                return False
            time.sleep(0.5)
        log(f"   Could not add {STOCK_PC_IP}/24 (no answer from the helper).")
        return False

    def keep(self, log: Callable[[str], None]) -> bool:
        """Leaves the address on after the run, up to STOCK_PC_IP_KEEP_MINUTES."""
        if self._work is None:
            return False
        try:
            (self._work / "keep.flag").write_text("keep", encoding="ascii")
        except OSError:
            return False
        log(f"   {STOCK_PC_IP} stays on this PC so http://{STOCK_IP} opens over the cable. It is removed when "
            f"the next run starts or the Flasher closes (at the latest in {STOCK_PC_IP_KEEP_MINUTES} min).")
        return True

    def release(self, wait: float = 0) -> None:
        """Tells the helper to put the PC back. With wait, blocks up to that
        many seconds until it has (so the next run sees the adapter as it is)."""
        if self._work is None:
            return
        work, self._work = self._work, None
        try:
            (work / "done.flag").write_text("done", encoding="ascii")
        except OSError:
            return
        result = work / "result.txt"
        deadline = time.time() + wait
        while time.time() < deadline:
            text = result.read_text(encoding="ascii", errors="replace") if result.exists() else ""
            if "removed" in text or "not needed" in text:
                return
            time.sleep(0.5)


def prepare_stock_address(pc: PcLink, log: Callable[[str], None]) -> StockAddress:
    """Best effort, asked for before the flash (one UAC prompt, while the
    technician is at the PC) and applied only after it has started. On any
    problem the run goes on and just ends "unverified"."""
    if pc.index is None:
        log("   Could not tell which network adapter reaches the router; the stock check may not work.")
        return StockAddress()
    if pc.adapter_has_stock_ip:
        log(f"   {pc.alias} already has a 192.168.10.x address; it can reach stock as it is.")
        return StockAddress()
    work = Path(tempfile.mkdtemp(prefix="chromefi-rts-ip-"))
    script = work / "stock-ip.ps1"
    script.write_text(_STOCK_IP_SCRIPT, encoding="utf-8")
    args = (f'-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{script}" -Index {pc.index} '
            f'-Ip {STOCK_PC_IP} -Go "{work / "go.flag"}" -Done "{work / "done.flag"}" -Keep "{work / "keep.flag"}" '
            f'-Log "{work / "result.txt"}" -Minutes {STOCK_PC_IP_MAX_MINUTES} '
            f'-KeepMinutes {STOCK_PC_IP_KEEP_MINUTES}')
    note = " (DHCP is turned off on it for the check and back on afterwards)" if pc.dhcp else ""
    log(f"   To check stock afterwards, {STOCK_PC_IP}/24 goes on {pc.alias} once the flash starts{note}. "
        "Windows asks for permission...")
    import ctypes  # Windows only; ShellExecute "runas" is what shows the UAC prompt
    rc = ctypes.windll.shell32.ShellExecuteW(None, "runas", "powershell.exe", args, None, 0)
    if rc <= 32:
        log("   Permission refused or unavailable: the flash still runs, but the stock check will be skipped "
            "unless this PC can reach 192.168.10.1.")
        return StockAddress()
    result = work / "result.txt"
    deadline = time.time() + 60
    while time.time() < deadline and not result.exists():
        time.sleep(0.5)
    if not result.exists():
        log("   The helper did not start; the stock check may not work.")
        return StockAddress()
    return StockAddress(work)


def _http_up(ip: str) -> bool:
    try:
        with socket.create_connection((ip, 80), timeout=3) as s:
            s.sendall(b"GET / HTTP/1.0\r\n\r\n")
            return s.recv(12).startswith(b"HTTP/")
    except OSError:
        return False


def _neighbor_mac(ip: str, index: int | None) -> str | None:
    """The MAC that answered for `ip`, on the adapter to the router when known
    (arp -a would also list a same-address box on another network)."""
    if os.name == "nt" and index is not None:
        o = _powershell(f"(Get-NetNeighbor -InterfaceIndex {index} -IPAddress '{ip}' "
                        "-ErrorAction SilentlyContinue).LinkLayerAddress")
    else:
        cmd = ["arp", "-a", ip] if os.name == "nt" else ["ip", "neigh", "show", ip]
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            o = subprocess.run(cmd, capture_output=True, text=True, timeout=10, creationflags=flags).stdout
        except (OSError, subprocess.SubprocessError):
            return None
    m = re.search(r"([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}", o or "")
    return m.group(0).replace("-", ":").lower() if m else None


def stock_ssid(mac: str) -> str:
    """Stock's own 2.4 GHz network name: COMFAST_ plus the last two bytes of
    its MAC (lib/wifi/mac80211.sh), e.g. COMFAST_8139_2G. Open, no password."""
    return "COMFAST_" + mac.replace(":", "").replace("-", "")[-4:].upper() + "_2G"


_WLAN_SCAN = r"""
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class ChromeFiWlan {
  [DllImport("wlanapi.dll")] static extern int WlanOpenHandle(uint v, IntPtr r, out uint nv, out IntPtr h);
  [DllImport("wlanapi.dll")] static extern int WlanEnumInterfaces(IntPtr h, IntPtr r, out IntPtr list);
  [DllImport("wlanapi.dll")] static extern int WlanScan(IntPtr h, ref Guid g, IntPtr s, IntPtr ie, IntPtr r);
  [DllImport("wlanapi.dll")] static extern int WlanCloseHandle(IntPtr h, IntPtr r);
  public static void Scan() {
    uint nv; IntPtr h; if (WlanOpenHandle(2, IntPtr.Zero, out nv, out h) != 0) return;
    IntPtr list; WlanEnumInterfaces(h, IntPtr.Zero, out list);
    int n = Marshal.ReadInt32(list);
    for (int i = 0; i < n; i++) {
      Guid g = (Guid)Marshal.PtrToStructure(new IntPtr(list.ToInt64() + 8 + i * 532), typeof(Guid));
      WlanScan(h, ref g, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    }
    WlanCloseHandle(h, IntPtr.Zero);
  }
}
'@
[ChromeFiWlan]::Scan()
"""

_OPEN_PROFILE = """<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
  <name>{ssid}</name>
  <SSIDConfig><SSID><name>{ssid}</name></SSID></SSIDConfig>
  <connectionType>ESS</connectionType>
  <connectionMode>manual</connectionMode>
  <MSM><security><authEncryption>
    <authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX>
  </authEncryption></security></MSM>
</WLANProfile>
"""


def _netsh(*args: str, timeout: int = 20) -> tuple[int, str]:
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        r = subprocess.run(["netsh", "wlan", *args], capture_output=True, text=True, timeout=timeout,
                           creationflags=flags)
        return r.returncode, r.stdout
    except (OSError, subprocess.SubprocessError):
        return 1, ""


def _wifi_connected_to(alias: str, ssid: str) -> bool:
    _, out = _netsh("show", "interfaces")
    block = ""
    for chunk in re.split(r"\n\s*\n", out):
        if re.search(rf"^\s*Name\s*:\s*{re.escape(alias)}\s*$", chunk, re.M):
            block = chunk
    return bool(re.search(r"^\s*State\s*:\s*connected", block, re.M)) and bool(
        re.search(rf"^\s*SSID\s*:\s*{re.escape(ssid)}\s*$", block, re.M))


def _join_stock_wifi(pc: PcLink, ssid: str, profile_added: list) -> bool:
    """One attempt to put the PC's WiFi on stock's open network. The profile
    is added once (current user, manual: Windows never joins it by itself
    later); a scan first, since stock's network appears only after its
    first boot and netsh connects only to networks in the last scan."""
    if not profile_added:
        path = Path(tempfile.gettempdir()) / f"chromefi-{ssid}.xml"
        path.write_text(_OPEN_PROFILE.format(ssid=ssid), encoding="utf-8")
        rc, _ = _netsh("add", "profile", f"filename={path}", f"interface={pc.alias}", "user=current")
        path.unlink(missing_ok=True)
        if rc != 0:
            return False
        profile_added.append(True)
    _powershell(_WLAN_SCAN, timeout=30)
    time.sleep(4)
    _netsh("connect", f"name={ssid}", f"ssid={ssid}", f"interface={pc.alias}")
    for _ in range(10):
        if _wifi_connected_to(pc.alias, ssid):
            return True
        time.sleep(1)
    return False


def wait_for_stock(mac: str, pc: PcLink, can_reach: bool, log: Callable[[str], None],
                   progress_fn: Callable[[float], None], wait: int = WAIT_SECONDS) -> str:
    """'ok', 'unverified' (not checked, or no answer in time) or 'mac-mismatch'.
    Over WiFi the PC drops off the router when it reboots; it then joins
    stock's own open network (stock_ssid), which gives it a 192.168.10.x
    address, to check it."""
    if not can_reach and pc.other_has_stock_subnet:
        # 192.168.10.1 would be some other network's router, not this unit.
        log(f"   Not checking: another network on this PC also uses 192.168.10.x, and {pc.alias} has no "
            "192.168.10.x address. Check the unit at http://192.168.10.1 from a PC wired only to it.")
        return "unverified"
    t0 = time.time()
    # The write takes ~25 s, then a reboot; nothing answers meanwhile.
    while time.time() - t0 < 60:
        progress_fn((time.time() - t0) / wait)
        time.sleep(1)
    ssid, joined, profile_added = stock_ssid(mac), False, []
    if pc.wifi:
        log(f"   Joining stock's WiFi {ssid} once it appears...")
    while time.time() - t0 < wait:
        progress_fn((time.time() - t0) / wait)
        if pc.wifi and not joined:
            joined = _join_stock_wifi(pc, ssid, profile_added)
            if not joined:
                time.sleep(3)
                continue
            log(f"   This PC is on {ssid} now (it goes back to your usual WiFi when you pick it).")
        if _http_up(STOCK_IP):
            log(f"   Stock web UI answers after {time.time() - t0:.0f} s.")
            seen = _neighbor_mac(STOCK_IP, pc.index)
            if seen == mac:
                log(f"   MAC {seen}: the same as before (the unit's own ART).")
                return "ok"
            log(f"   MAC seen {seen}, expected {mac}. Check the unit before using it.")
            return "mac-mismatch"
        time.sleep(5)
    if pc.wifi and not joined:
        log(f"   {ssid} did not show up on this PC's WiFi after {wait} s.")
    log(f"   No answer from {STOCK_IP} after {wait} s.")
    log("   Open http://192.168.10.1 from a PC with a 192.168.10.x address to check it. If the router "
        "never comes back, it needs serial recovery (openwrt/tools/recovery/README.md).")
    return "unverified"

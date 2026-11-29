import json
import os
import re
import subprocess
import sys
import threading
from dataclasses import dataclass
from pathlib import Path

import serial.tools.list_ports


@dataclass
class FirmwarePart:
    offset: str
    file: Path


@dataclass
class FirmwareManifest:
    label: str
    chip: str
    flash_mode: str
    flash_freq: str
    flash_size: str
    parts: list


def list_firmware_versions(firmware_dir: Path):
    manifests = []
    if not firmware_dir.is_dir():
        return manifests
    for sub in sorted(firmware_dir.iterdir()):
        manifest_path = sub / "manifest.json"
        if not manifest_path.is_file():
            continue
        try:
            data = json.loads(manifest_path.read_text(encoding="utf-8"))
            parts = [FirmwarePart(p["offset"], sub / p["file"]) for p in data["parts"]]
            manifests.append(FirmwareManifest(
                label=data.get("label", sub.name),
                chip=data.get("chip", "esp32"),
                flash_mode=data.get("flash_mode", "dio"),
                flash_freq=data.get("flash_freq", "40m"),
                flash_size=data.get("flash_size", "detect"),
                parts=parts,
            ))
        except Exception:
            continue
    return manifests


def list_serial_ports():
    ports = list(serial.tools.list_ports.comports())
    ports.sort(key=lambda p: p.device)
    return [(f"{p.device} - {p.description}", p.device) for p in ports]


def _resolve_esptool_cmd():
    """Finds an esptool executable to shell out to. Spawning the real
    esptool.exe (built standalone, or the venv's console-script launcher in
    dev) as a subprocess is far more reliable than calling esptool.main()
    in-process: esptool's CLI uses rich/click, which binds its console to
    the real stdout file descriptor at import time, so redirecting
    sys.stdout in-process silently fails to capture its output."""
    here = Path(sys.executable).parent
    candidate = here / "esptool.exe"
    if candidate.is_file():
        return [str(candidate)]
    return [sys.executable, "-m", "esptool"]


_PERCENT_RE = re.compile(r"\((\d{1,3})\s*%\)")


def flash_firmware(manifest: FirmwareManifest, port: str, baud: str, log_fn, is_cancelled=lambda: False,
                    progress_fn=lambda fraction: None):
    """Runs esptool as a subprocess, streaming its output line by line into
    log_fn. Returns True on success.

    progress_fn(0..1) is driven two ways, combined: each part finishing
    (esptool's "Hash of data verified." line) is a guaranteed, format-
    stable step - 1/len(parts) of the bar - so progress always visibly
    advances even if esptool's "(NN %)" live-write lines happen not to
    survive being piped (non-tty) in some esptool version. Those percent
    lines, when present, additionally smooth out movement within the
    current part."""
    for part in manifest.parts:
        if not part.file.is_file():
            log_fn(f"ERROR: missing firmware file {part.file}")
            return False

    cmd = _resolve_esptool_cmd() + [
        "--chip", manifest.chip,
        "--port", port,
        "--baud", str(baud),
        "write-flash",
        "--flash-mode", manifest.flash_mode,
        "--flash-freq", manifest.flash_freq,
        "--flash-size", manifest.flash_size,
    ]
    for part in manifest.parts:
        cmd += [part.offset, str(part.file)]

    log_fn(f"$ {' '.join(cmd)}")

    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0

    # bufsize=1 (line-buffered) only governs how *we* read - it does nothing
    # about how esptool.exe itself buffers before writing. A process whose
    # stdout isn't a real terminal (ours is a pipe) normally switches from
    # line-buffered to fully-buffered (several KB at a time) at the C stdio
    # level, which is why output can appear to hang for a while and then
    # show up all at once. PYTHONUNBUFFERED forces the *child's* embedded
    # Python interpreter to flush immediately regardless of tty detection.
    child_env = os.environ.copy()
    child_env["PYTHONUNBUFFERED"] = "1"

    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
            creationflags=creationflags,
            env=child_env,
        )
    except FileNotFoundError:
        log_fn("ERROR: could not find esptool executable")
        return False

    total_parts = len(manifest.parts) or 1
    completed_parts = 0
    progress_fn(0.0)

    # esptool spends an unbounded, unpredictable amount of time BEFORE this
    # (toggling DTR/RTS and retrying its sync handshake to get the chip into
    # the ROM bootloader) with the progress bar sitting at 0% the whole
    # time - normal, but looks identical to a hang from the UI's side. An
    # external power supply on the board (common for this project's relay/
    # coinslot wiring) is a frequent cause: it can fight the auto-reset
    # circuit's assumption that USB is the only thing driving EN/IO0.
    # A real timer (not "has it been a while since the last output line")
    # because esptool's connecting dots may not even reach us as separate
    # lines - it can go a long time with zero output before either
    # succeeding or giving up.
    writing_started = threading.Event()
    CONNECT_HINT_AFTER_SECS = 8.0

    def _hint_if_still_connecting():
        if not writing_started.is_set():
            log_fn(
                "... still connecting. If this doesn't move soon, try holding the "
                "BOOT/IO0 button on the ESP32 for a second - an externally-powered "
                "board can interfere with the automatic reset-into-bootloader sequence."
            )

    hint_timer = threading.Timer(CONNECT_HINT_AFTER_SECS, _hint_if_still_connecting)
    hint_timer.start()

    for line in proc.stdout:
        text = line.rstrip()
        log_fn(text)

        if "Writing at" in text:
            writing_started.set()
            hint_timer.cancel()

        if "Hash of data verified" in text:
            completed_parts = min(completed_parts + 1, total_parts)
            progress_fn(completed_parts / total_parts)
        else:
            m = _PERCENT_RE.search(text)
            if m:
                percent = min(int(m.group(1)), 100)
                progress_fn(min((completed_parts + percent / 100.0) / total_parts, 1.0))

        if is_cancelled():
            hint_timer.cancel()
            proc.terminate()
            log_fn("Flash cancelled.")
            return False

    hint_timer.cancel()
    proc.wait()
    ok = proc.returncode == 0
    if ok:
        progress_fn(1.0)
    return ok

"""Self-update for the ChromeFi Flasher desktop app.

Flasher builds are published to ChromeFi Manager by release-flasher.yml as
device_model=flasher: a zip whose single top-level folder is the packaged
"ChromeFi Flasher\\" directory (PyInstaller --onedir). After the user signs
in via "Check for updates", find_newer_flasher() looks for a published
build newer than the running one; the App shows an "Update to vX" button
next to its version badge when there is one.

Applying it can't happen in-process: Windows won't let a running app
overwrite its own .exe or the DLLs under _internal\\. So the new build is
downloaded and unpacked to a temp folder first, then a tiny detached .cmd
helper waits for this process to exit, copies the new files over the app
folder (robocopy, so everything not in the new build - downloaded ESP32
firmware, last_config.json - is kept), and relaunches the app. If the copy
fails, the old version is relaunched and UPDATE_FAILED_MARKER tells it to
say so in its log. Each step is written to update.log next to the app.
"""

import os
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

import requests

from remote_firmware import DEFAULT_API_BASE

EXE_NAME = "ChromeFi Flasher.exe"
UPDATE_FAILED_MARKER = "update-failed.txt"


def parse_version(text: str) -> tuple[int, int, int] | None:
    """'v1.0.4' / '1.0.4' -> (1, 0, 4). None if it isn't MAJOR.MINOR.PATCH."""
    m = re.match(r"^\s*v?(\d+)\.(\d+)\.(\d+)", text or "")
    return (int(m.group(1)), int(m.group(2)), int(m.group(3))) if m else None


def find_newer_flasher(session: requests.Session, current_version: str,
                       api_base: str = DEFAULT_API_BASE) -> dict | None:
    """Returns {"version", "url", "notes"} for the newest published Flasher
    build if it's newer than current_version, else None. Needs the session
    to be signed in already (remote_firmware.login) - the member-facing
    downloads list requires it."""
    resp = session.get(f"{api_base}/downloads/", params={"device_model": "flasher"}, timeout=15)
    resp.raise_for_status()

    best = None
    for image in resp.json():
        version = parse_version(image.get("version", ""))
        if version is None or not image.get("url"):
            continue
        if best is None or version > best[0]:
            best = (version, image)

    current = parse_version(current_version)
    if best is None or current is None or best[0] <= current:
        return None
    image = best[1]
    return {"version": ".".join(map(str, best[0])), "url": image["url"], "notes": image.get("notes") or ""}


def is_packaged() -> bool:
    """Self-update only makes sense for the PyInstaller build, not a dev run."""
    return bool(getattr(sys, "frozen", False))


def app_folder_is_writable(app_dir: Path) -> bool:
    probe = app_dir / ".update-write-test"
    try:
        probe.write_text("ok", encoding="utf-8")
        probe.unlink()
        return True
    except OSError:
        return False


def download_and_stage(session: requests.Session, url: str, progress_fn=lambda fraction: None) -> Path:
    """Downloads the release zip and unpacks it to a fresh temp folder.
    Returns the folder holding the new EXE_NAME (the zip's "ChromeFi
    Flasher\\" directory). Raises RuntimeError if the download doesn't look
    like a Flasher build, so a bad file never gets copied over the app."""
    work = Path(tempfile.mkdtemp(prefix="chromefi-flasher-update-"))
    zip_path = work / "update.zip"

    with session.get(url, stream=True, timeout=60) as resp:
        resp.raise_for_status()
        total = int(resp.headers.get("Content-Length") or 0)
        done = 0
        with open(zip_path, "wb") as fh:
            for chunk in resp.iter_content(chunk_size=256 * 1024):
                fh.write(chunk)
                done += len(chunk)
                if total:
                    progress_fn(min(done / total, 1.0))

    try:
        with zipfile.ZipFile(zip_path) as zf:
            zf.extractall(work / "unpacked")
    except zipfile.BadZipFile as exc:
        raise RuntimeError("the downloaded update isn't a valid zip file") from exc
    finally:
        zip_path.unlink(missing_ok=True)

    for exe in (work / "unpacked").rglob(EXE_NAME):
        staged = exe.parent
        if (staged / "_internal").is_dir():
            return staged
    raise RuntimeError(f"the downloaded update doesn't contain {EXE_NAME}")


UPDATE_LOG = "update.log"
# How long the helper waits for this process to end before closing it
# itself (seconds; the app exits within one after starting the helper).
WAIT_FOR_EXIT_SECS = 30


def launch_updater_and_exit_soon(staged_dir: Path, app_dir: Path) -> None:
    """Starts the detached helper that applies the update once this process
    has exited. The caller must exit the process right after this returns
    (App._exit_for_update: destroy, then os._exit)."""
    pid = os.getpid()
    work_dir = staged_dir
    while work_dir.parent != work_dir and not work_dir.name.startswith("chromefi-flasher-update-"):
        work_dir = work_dir.parent
    marker = app_dir / UPDATE_FAILED_MARKER
    log = app_dir / UPDATE_LOG
    exe = app_dir / EXE_NAME
    script = Path(tempfile.gettempdir()) / f"chromefi-flasher-update-{pid}.cmd"

    # Full System32 paths: the helper must not pick up a same-named tool
    # (Git's find/timeout) from PATH. `ping` is the delay because `timeout`
    # refuses to run without a console. Every step goes to update.log next
    # to the app, so a failed update can be diagnosed. The wait is bounded:
    # if the old process is still there after WAIT_FOR_EXIT_SECS (a stuck
    # thread, a serial port that won't close), it is ended, since waiting
    # for it forever meant the update was never copied and the app never
    # came back. No parentheses inside the if block's messages: cmd would
    # end the block there.
    def tool(name: str) -> str:
        return f'"%SystemRoot%\\System32\\{name}"'

    lines = [
        "@echo off",
        "rem ChromeFi Flasher self-update helper (auto-generated, deletes itself).",
        f'set "LOG={log}"',
        f'echo [%date% %time%] Waiting for the Flasher, PID {pid}, to close. > "%LOG%"',
        "set /a tries=0",
        ":wait",
        f'{tool("tasklist.exe")} /FI "PID eq {pid}" /NH 2>nul | {tool("find.exe")} " {pid} " >nul || goto closed',
        "set /a tries+=1",
        f"if %tries% GEQ {WAIT_FOR_EXIT_SECS} goto force",
        f"{tool('ping.exe')} -n 2 127.0.0.1 >nul",
        "goto wait",
        ":force",
        f'echo [%date% %time%] Still running after {WAIT_FOR_EXIT_SECS} s; closing it. >> "%LOG%"',
        f'{tool("taskkill.exe")} /F /PID {pid} >> "%LOG%" 2>&1',
        f"{tool('ping.exe')} -n 3 127.0.0.1 >nul",
        ":closed",
        'echo [%date% %time%] Copying the new version. >> "%LOG%"',
        f'{tool("Robocopy.exe")} "{staged_dir}" "{app_dir}" /E /R:20 /W:1 /XF last_config.json {UPDATE_LOG}'
        f' /NFL /NDL /NJH /NP >> "%LOG%" 2>&1',
        "set rc=%ERRORLEVEL%",
        'echo [%date% %time%] Copy finished, robocopy code %rc%. >> "%LOG%"',
        f'if %rc% GEQ 8 echo The update could not be copied into this folder, robocopy code %rc%. See {UPDATE_LOG}. > "{marker}"',
        f'start "" /D "{app_dir}" "{exe}"',
        'echo [%date% %time%] Started the Flasher again. >> "%LOG%"',
        f'rmdir /s /q "{work_dir}" >nul 2>&1',
        '(goto) 2>nul & del "%~f0"',
    ]
    # newline="": the lines are joined with \r\n already; text mode would
    # turn each \n into \r\n again, and cmd then can't find the labels.
    script.write_text("\r\n".join(lines) + "\r\n", encoding="utf-8", newline="")

    # A hidden console (CREATE_NO_WINDOW), not none: under DETACHED_PROCESS
    # tasklist hangs in the wait loop. The helper outlives this process.
    flags = 0
    for name in ("CREATE_NEW_PROCESS_GROUP", "CREATE_NO_WINDOW"):
        flags |= getattr(subprocess, name, 0)
    subprocess.Popen(["cmd.exe", "/c", str(script)], creationflags=flags, close_fds=True,
                     cwd=tempfile.gettempdir())


def take_failed_update_message(app_dir: Path) -> str | None:
    """If the last self-update couldn't be applied, returns why (once) and
    clears the marker."""
    marker = app_dir / UPDATE_FAILED_MARKER
    if not marker.is_file():
        return None
    try:
        text = marker.read_text(encoding="utf-8", errors="replace").strip()
        marker.unlink()
    except OSError:
        text = ""
    return text or "The last Flasher update could not be applied."

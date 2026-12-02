# ChromeFi Flasher (`flasher/`)

Windows desktop app (Python, PyInstaller onedir) that flashes ESP32 firmware and provisions the device. `app/main.py` is the entry point; `flashing.py` wraps esptool (`esptool_entry.py`, bundled as a separate onefile exe), `provisioning.py` reads the device's serial output (MAC, etc.) and generates per-device config, `remote_firmware.py` fetches firmware versions from ChromeFi Manager (signing in with manager credentials), with `firmware/` as the bundled fallback.

Build locally on Windows from `flasher/`: `python -m venv .venv`, `.\.venv\Scripts\pip install -r requirements.txt`, then `.\build.ps1` (output in `dist/ChromeFi Flasher/`). `VERSION` is the app version.

## Conventions

Ignore an all-zero MAC from the device; don't use it as the detected MAC or derive anything from it. A user-visible fix only reaches users after a new `release-flasher` run, so a report of "still broken" on an older version number usually means the release predates the fix.

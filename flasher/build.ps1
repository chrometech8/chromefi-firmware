# Rebuilds the ChromeFi Flasher distributable into flasher/dist/.
# Run from the flasher/ folder: .\build.ps1
# Requires the venv to exist: python -m venv .venv ; .\.venv\Scripts\pip install -r requirements.txt

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$venvPy = Join-Path $root ".venv\Scripts\pyinstaller.exe"
$assets = Join-Path $root "app\assets"
$appDist = Join-Path $root "dist\ChromeFi Flasher"
$versionFile = Join-Path $root "VERSION"

if (-not (Test-Path $versionFile)) { Set-Content -Path $versionFile -Value "1.0.0" -NoNewline }
$version = (Get-Content $versionFile -Raw).Trim()

# esptool stays --onefile: it's a short-lived CLI subprocess, not a GUI
# someone waits on, so onefile's extract-on-every-run cost doesn't matter.
# --collect-data esptool bundles its flasher "stub" JSON/binary files
# (esptool/targets/stub_flasher/*) - PyInstaller's import analysis finds
# esptool's .py code fine but has no way to know about these non-Python
# data files on its own, so without this flag every real flash fails with
# "Flasher stub data is missing for ESP32" as soon as it actually tries to
# talk to a chip (only shows up with real hardware connected, not in a
# quick --help smoke test).
& $venvPy --onefile --name esptool --collect-data esptool `
  --distpath "$root\dist-tmp" --workpath "$root\build\esptool" --specpath "$root\build" `
  "$root\esptool_entry.py"

# The GUI itself is --onedir, not --onefile: onefile re-extracts the whole
# app to a temp folder on every single launch, which is what made it feel
# slow to open. onedir runs straight from an already-unpacked folder.
# VERSION is bundled alongside assets so app/main.py's own read_app_version()
# can show it in the title bar without hardcoding a string that drifts.
& $venvPy --onedir --windowed --name "ChromeFi Flasher" `
  --icon "$assets\icon.ico" `
  --add-data "$assets;assets" `
  --add-data "$versionFile;." `
  --distpath "$root\dist" --workpath "$root\build\chromefi-flasher" --specpath "$root\build" `
  "$root\app\main.py"

Copy-Item -Force "$root\dist-tmp\esptool.exe" "$appDist\esptool.exe"
Remove-Item -Recurse -Force "$root\dist-tmp"
Copy-Item -Recurse -Force "$root\firmware" "$appDist\firmware"

# Bump PATCH for next time now that this build actually succeeded
# ($ErrorActionPreference = "Stop" above means we never reach this line if
# anything failed) -- same versioning convention as build-firmware.sh/
# build-image.sh (VERSION file, PATCH auto-increments after a successful
# build, not before).
$parts = $version.Split(".")
$nextPatch = [int]$parts[2] + 1
"$($parts[0]).$($parts[1]).$nextPatch" | Set-Content -Path $versionFile -NoNewline

Write-Host "Done. Built v$version -> $appDist\ChromeFi Flasher.exe"

#!/bin/bash
# Builds the ChromeFi ESP32 coinslot firmware (PlatformIO) and packages it
# into flasher/firmware/chromefi-esp-v<VERSION>/ with the manifest.json the
# ChromeFi Flasher app (flasher/app/main.py) already knows how to read --
# see ANTENNA_IMAGE_BUILD.md for the full picture, same versioning pattern
# as openwrt/image/build-image.sh (VERSION file, PATCH auto-increments).
#
# Requires PlatformIO (`pip install platformio` or the VS Code extension)
# and its esp32 Arduino framework already installed at least once (`pio run`
# downloads it on first use) -- boot_app0.bin below is copied from there,
# not built per-project.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
BUILD_DIR="$HERE/.pio/build/esp32dev"
FLASHER_FIRMWARE_DIR="$REPO_ROOT/flasher/firmware"

VERSION_FILE="$HERE/VERSION"
[ -f "$VERSION_FILE" ] || echo "2.1.0" > "$VERSION_FILE"
VERSION="$(cat "$VERSION_FILE")"

DEST="$FLASHER_FIRMWARE_DIR/chromefi-esp-v${VERSION}"
if [ -e "$DEST" ]; then
	echo "ERROR: $DEST already exists -- bump VERSION or remove it before rebuilding the same version." >&2
	exit 1
fi

# The real production shared secret lives only as the ESP32_SHARED_SECRET
# GitHub Actions secret (see release-esp32.yml), never committed to
# config.h. PlatformIO merges PLATFORMIO_BUILD_FLAGS into the compiler
# flags for every source file, so this overrides config.h's own #ifndef-
# guarded placeholder default. Not set here (a local/dev build) -> that
# placeholder applies instead, which deliberately won't match any real
# router's configured secret.
if [ -n "${ESP32_SHARED_SECRET:-}" ]; then
	export PLATFORMIO_BUILD_FLAGS="-D SHARED_SECRET=\\\"${ESP32_SHARED_SECRET}\\\""
	echo "Building with SHARED_SECRET from ESP32_SHARED_SECRET (not config.h's placeholder)."
fi

echo "Building firmware (pio run)..."
cd "$HERE"
pio run

for f in firmware.bin bootloader.bin partitions.bin; do
	if [ ! -f "$BUILD_DIR/$f" ]; then
		echo "ERROR: expected $BUILD_DIR/$f after 'pio run' but it's missing." >&2
		exit 1
	fi
done

BOOT_APP0="$(find "$HOME/.platformio/packages/framework-arduinoespressif32" -name boot_app0.bin 2>/dev/null | head -n1)"
if [ -z "$BOOT_APP0" ]; then
	echo "ERROR: could not find boot_app0.bin under ~/.platformio/packages/framework-arduinoespressif32 - is the esp32 Arduino framework installed?" >&2
	exit 1
fi

mkdir -p "$DEST"
cp -v "$BUILD_DIR/firmware.bin" "$BUILD_DIR/bootloader.bin" "$BUILD_DIR/partitions.bin" "$BOOT_APP0" "$DEST/"

cat > "$DEST/manifest.json" <<EOF
{
  "label": "v${VERSION} - ChromeFi ESP32 Coinslot Firmware",
  "chip": "esp32",
  "flash_mode": "dio",
  "flash_freq": "40m",
  "flash_size": "detect",
  "parts": [
    { "offset": "0x1000", "file": "bootloader.bin" },
    { "offset": "0x8000", "file": "partitions.bin" },
    { "offset": "0xe000", "file": "boot_app0.bin" },
    { "offset": "0x10000", "file": "firmware.bin" }
  ]
}
EOF

# Bump PATCH for next time now that this build actually succeeded (set -e
# above means we never reach this line if anything failed).
IFS='.' read -r major minor patch <<< "$VERSION"
echo "${major}.${minor}.$((patch + 1))" > "$VERSION_FILE"

echo "Packaged firmware v${VERSION} -> $DEST"
echo "It'll show up in the ChromeFi Flasher app's version dropdown automatically next launch."

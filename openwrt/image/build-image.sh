#!/bin/bash
# Builds a ChromeFi PisoWifi sysupgrade .bin for the Comfast CF-EW71 v2
# using OpenWrt's Image Builder. Must run on Linux/WSL (Image Builder's
# Makefile needs a Linux toolchain) - the resulting .bin is then uploaded
# through the router's OWN vendor web UI's firmware-upgrade page (its
# stock firmware is itself OpenWrt-based, so a standard sysupgrade image
# flashes directly over it - no factory image or TFTP recovery needed).
#
# Target confirmed via openwrt.org's hardware database: ath79/generic,
# support since OpenWrt 24.10.0. PROFILE is double-checked against
# `make info` below and the script aborts with the real list if it's wrong.
set -euo pipefail

# WSL auto-appends the Windows PATH into the Linux session for interop
# (e.g. a mingw/Git entry). GNU find's -execdir refuses to run at all with
# a PATH entry it considers insecure, which OpenWrt's build system hits
# directly - so build with a clean, Linux-only PATH regardless of what the
# invoking shell had.
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

OPENWRT_VERSION="25.12.4"
TARGET="ath79"
SUBTARGET="generic"
PROFILE="comfast_cf-ew71-v2"

HERE="$(cd "$(dirname "$0")" && pwd)"
# OpenWrt's build system refuses to build on a case-insensitive filesystem,
# which rules out running it directly under /mnt/<drive> (DrvFs) - so the
# actual build happens on WSL's own native (ext4) filesystem instead, and
# only the finished .bin gets copied back out to sit next to this script.
WORK="$HOME/.chromefi-ib-work"
OUTPUT_DIR="$HERE/output"
ARCH_NAME="openwrt-imagebuilder-${OPENWRT_VERSION}-${TARGET}-${SUBTARGET}.Linux-x86_64"
ARCHIVE="${ARCH_NAME}.tar.zst"
URL="https://downloads.openwrt.org/releases/${OPENWRT_VERSION}/targets/${TARGET}/${SUBTARGET}/${ARCHIVE}"
FRONTEND_DIST="$HERE/../frontend/dist"

# ChromeFi's own build versioning (independent of OPENWRT_VERSION above,
# which is just the upstream OpenWrt release this is built against) -- a
# MAJOR.MINOR.PATCH file, bump MAJOR/MINOR by hand in VERSION when a
# change is actually meaningful, PATCH auto-increments below on every
# successful build so two builds never collide on the same filename.
VERSION_FILE="$HERE/VERSION"
[ -f "$VERSION_FILE" ] || echo "1.0.0" > "$VERSION_FILE"
CHROMEFI_VERSION="$(cat "$VERSION_FILE")"

if [ ! -f "$FRONTEND_DIST/index.html" ] || [ ! -f "$FRONTEND_DIST/admin/index.html" ]; then
	echo "Missing frontend/dist/{index.html,admin/index.html} - run 'npm run build' in openwrt/frontend/ first." >&2
	exit 1
fi

mkdir -p "$WORK"
cd "$WORK"

if [ ! -d "$ARCH_NAME" ]; then
	echo "Downloading Image Builder: $URL"
	curl -fL -o "$ARCHIVE" "$URL"

	if command -v unzstd >/dev/null 2>&1; then
		tar --use-compress-program=unzstd -xf "$ARCHIVE"
	else
		# No system zstd CLI (and no sudo to apt-install one) - decompress via
		# a throwaway venv with the pure-pip `zstandard` package instead.
		echo "No unzstd found - using a local venv with the zstandard pip package instead."
		ZSTD_VENV="$WORK/.zstd-venv"
		[ -d "$ZSTD_VENV" ] || python3 -m venv "$ZSTD_VENV"
		"$ZSTD_VENV/bin/pip" install --quiet zstandard
		"$ZSTD_VENV/bin/python" -c "
import zstandard, sys
with open('$ARCHIVE', 'rb') as f, open('$ARCH_NAME.tar', 'wb') as out:
    zstandard.ZstdDecompressor().copy_stream(f, out)
"
		tar -xf "$ARCH_NAME.tar"
		rm -f "$ARCH_NAME.tar"
	fi
fi

cd "$ARCH_NAME"

# This release's Image Builder tarball doesn't actually include this
# (empty) directory, but the Makefile assumes it exists for its own
# staging -- without it, `make info`/`make image` fail internally
# ("No such file or directory" for .../tmp, then a cascading "Broken
# pipe") well before reaching anything PROFILE-related, which is
# confusing because the error that surfaces is a misleading "PROFILE not
# found" even though the profile genuinely is in the (corrupted, partial)
# device list `make info` still manages to print afterward.
mkdir -p tmp

# Captured into a variable rather than piped straight into grep, AND fed
# to grep via a here-string rather than `echo ... | grep`: with `pipefail`
# set, piping into a `grep -q`/`grep -m1` that exits the moment it finds a
# match can report a spurious failure even though the match WAS found --
# grep closing its end of the pipe early can SIGPIPE/"Broken pipe" the
# writer on the other end (`make` if piped directly, or `echo` here) if it
# hasn't finished writing yet, and that broken-pipe exit is what pipefail
# then sees, not grep's. A here-string has no live pipe for an early-
# exiting reader to break, so this race can't happen at all.
info_output="$(make info)"
if ! grep -q "^$PROFILE\b" <<< "$info_output"; then
	echo "PROFILE '$PROFILE' not found. Profiles matching comfast/ew71:" >&2
	grep -iB1 -E "comfast|ew71" <<< "$info_output" >&2 || echo "$info_output" >&2
	exit 1
fi

# Merge the committed rootfs/ overlay with the built frontend (kept out of
# rootfs/ itself so generated assets never get committed as source) into
# one tree for Image Builder's FILES=.
MERGED="$WORK/files-merged"
rm -rf "$MERGED"
mkdir -p "$MERGED"
cp -a "$HERE/../rootfs/." "$MERGED/"
cp -a "$FRONTEND_DIST/." "$MERGED/www/"

# Ship code executable in the image itself. On the device these files are
# served read-only from the squashfs (/etc/init.d/chromefi-codelock), so
# they can't be chmod'ed there - and git on Windows checkouts drops the
# exec bit anyway. Everything else (configs, frontend assets) stays 0644.
chmod 0755 "$MERGED"/www/cgi-bin/* "$MERGED"/etc/pisowifi/*.sh \
	"$MERGED"/etc/init.d/* "$MERGED"/etc/uci-defaults/*

# Read by cgi-bin/system-health (dashboard display) and cgi-bin/
# check-firmware-update (compared against ChromeFi Manager's latest
# published version) -- the one place this build's actual version number
# ends up ON the device itself, not just in this build's own filename.
echo "$CHROMEFI_VERSION" > "$MERGED/etc/chromefi-version"

make image \
	PROFILE="$PROFILE" \
	PACKAGES="uhttpd curl jsonfilter kmod-nft-bridge" \
	FILES="$MERGED"

mkdir -p "$OUTPUT_DIR"
cp -v "$WORK/$ARCH_NAME/bin/targets/$TARGET/$SUBTARGET/"*"$PROFILE"*.bin "$OUTPUT_DIR/"

# A clearly ChromeFi-versioned copy alongside OpenWrt's own long filename --
# this is the one to upload to ChromeFi Manager / hand to someone, so two
# different builds are never ambiguous about which is which.
VERSIONED_BIN="$OUTPUT_DIR/chromefi-ew71-v${CHROMEFI_VERSION}-sysupgrade.bin"
cp -v "$OUTPUT_DIR/"*"$PROFILE"*-sysupgrade.bin "$VERSIONED_BIN"

# Bump PATCH for next time now that this build actually succeeded (set -e
# above means we never reach this line if anything failed).
IFS='.' read -r major minor patch <<< "$CHROMEFI_VERSION"
echo "${major}.${minor}.$((patch + 1))" > "$VERSION_FILE"

echo "Built image(s) copied to: $OUTPUT_DIR"
echo "ChromeFi version $CHROMEFI_VERSION -> $VERSIONED_BIN"
echo "Upload that file from there via the router's firmware-upgrade page, or to ChromeFi Manager's System > Images > Comfast EW-71."
echo ""
echo "*** IMPORTANT -- first-ever flash of a unit still on Comfast's stock firmware ***"
echo "*** UNCHECK 'Keep settings' on the upgrade page. ***"
echo "If left checked, stock's own network config gets carried into this image instead"
echo "of a clean one -- the router boots fine (power LED on, not actually bricked) but"
echo "can end up unreachable at the 10.0.0.1 you'd expect. If that happens, a full"
echo "factory reset (reset button) wipes the inherited config and lets ChromeFi's own"
echo "defaults take over -- no re-flash needed."
echo ""
echo "After flashing: client portal at http://10.0.0.1/, admin dashboard at http://10.0.0.1/admin (default password: admin)."

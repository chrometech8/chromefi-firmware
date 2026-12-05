#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
#
# Builds the ChromeFi PisoWifi image for the Netis OAP300, from source (no
# OpenWrt Image Builder exists for this chip), in WSL or on Linux CI:
#
#   openwrt/boards/oap300/build.sh [build-dir]      (default ~/build/oap300)
#
# Needs openwrt/frontend/dist built first (npm run build), as
# openwrt/image/build-image.sh does for the EW71.
#
# Layers, in order, on OpenWrt at the RX23302 port's pinned commit:
#   1. the RX23302 port (https://github.com/Elengal/openwrt-rx23302, GPL-2.0,
#      checked out at $RX23302, commit $RX23302_COMMIT): openwrt/ overlay +
#      openwrt-upstream.patch, exactly as its own build.sh does;
#   2. this directory: target/ (OAP300 DTS, image rules, kernel patches 990-992),
#      scripts/ (oap300-image.py), package/ (rtlhwset);
#   3. patches/*.patch on RX23302 files: OAP300 cases in its scripts
#      (base-files), kernel config, loader watchdog, Wi-Fi PCIe slot skip;
#   4. files/: ChromeFi's shared rootfs/ + frontend/dist, the version stamp,
#      and the OAP300's own first-boot fix (overlay after a recovery upload).
# Then config from oap300.diffconfig, and make.
#
# Version: this directory's VERSION, the OAP300's own (the EW71's is
# openwrt/image/VERSION). Not bumped here: release-netisoap300-openwrt
# bumps it after publishing.
#
# Outputs, in openwrt/image/output/:
#   chromefi-oap300-v<version>-sysupgrade.bin  ChromeFi Manager / admin update
#   chromefi-oap300-v<version>-recovery.bin    first install from stock: the
#       bootloader's System Repair page (Reset held at power-on, 192.168.1.6)
#
# OAP300_DEV=1 adds a bench-only firewall rule: SSH on the WAN (PoE) jack.
# Never for a release.

set -eu

# WSL appends the Windows PATH ("/mnt/c/Program Files/...", with spaces);
# OpenWrt's `find -execdir` refuses to run with it. Linux tools only.
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

HERE=$(cd "$(dirname "$0")" && pwd)
OPENWRT_SRC=$(cd "$HERE/../.." && pwd)	# chromefi-firmware/openwrt
BUILD=${1:-$HOME/build/oap300}
RX23302=${RX23302:-$HOME/ext/rx23302}
RX23302_URL=https://github.com/Elengal/openwrt-rx23302
RX23302_COMMIT=6eaac33
JOBS=${JOBS:-$(nproc 2>/dev/null || echo 2)}
FRONTEND_DIST="$OPENWRT_SRC/frontend/dist"
VERSION=$(cat "$HERE/VERSION")
OUTPUT_DIR="$OPENWRT_SRC/image/output"

say() { printf '\n=== %s\n' "$*"; }
die() { printf 'build.sh: %s\n' "$*" >&2; exit 1; }

[ -f "$FRONTEND_DIST/index.html" ] && [ -f "$FRONTEND_DIST/admin/index.html" ] ||
	die "missing frontend/dist/{index.html,admin/index.html}: run 'npm run build' in openwrt/frontend first"

if [ ! -d "$RX23302/.git" ]; then
	say "RX23302 port -> $RX23302"
	git clone "$RX23302_URL" "$RX23302"
fi
git -C "$RX23302" checkout -q "$RX23302_COMMIT" 2>/dev/null || {
	git -C "$RX23302" fetch -q origin
	git -C "$RX23302" checkout -q "$RX23302_COMMIT"
}
[ "$(git -C "$RX23302" rev-parse --short=7 HEAD)" = "$RX23302_COMMIT" ] ||
	die "$RX23302 is not at RX23302 commit $RX23302_COMMIT"
. "$RX23302/versions.sh"

if [ ! -d "$BUILD/.git" ]; then
	say "OpenWrt $OPENWRT_COMMIT -> $BUILD"
	git clone "$OPENWRT_URL" "$BUILD"
fi
cd "$BUILD"
git checkout -q "$OPENWRT_COMMIT"

# Fingerprint of everything layered on: any change re-applies all layers.
STAMP=$( (cd "$RX23302" && find openwrt -type f -print0 | sort -z | xargs -0 sha256sum;
	sha256sum openwrt-upstream.patch;
	cd "$HERE" && find target scripts package patches -type f -print0 | sort -z | xargs -0 sha256sum) |
	sha256sum | cut -d' ' -f1)

if [ ! -f .oap300-applied ] || [ "$(cat .oap300-applied)" != "$OPENWRT_COMMIT:$STAMP" ]; then
	say "layers: RX23302 $RX23302_COMMIT, then OAP300"
	# build_dir, staging_dir, dl, feeds, bin, .config are gitignored: kept.
	git reset --hard -q HEAD
	git clean -fdq
	cp -a "$RX23302/openwrt/." .
	git apply "$RX23302/openwrt-upstream.patch"
	# files on /mnt/d all look 0777 to WSL: copy contents, not modes
	for d in target scripts package; do
		cp -r --no-preserve=mode,ownership "$HERE/$d/." "$d/"
	done
	chmod 755 scripts/oap300-image.py
	for p in "$HERE"/patches/*.patch; do
		patch -p1 -s < "$p"
	done
	rm -f .rx23302-applied
	echo "$OPENWRT_COMMIT:$STAMP" > .oap300-applied
else
	say "layers unchanged"
fi

say "ChromeFi v$VERSION files"
rm -rf files
mkdir -p files
cp -r --no-preserve=mode,ownership "$OPENWRT_SRC/rootfs/." files/
mkdir -p files/www
cp -r --no-preserve=mode,ownership "$FRONTEND_DIST/." files/www/
echo "$VERSION" > files/etc/chromefi-version

mkdir -p files/etc/uci-defaults
cat > files/etc/uci-defaults/10-oap300-overlay <<'EOF'
#!/bin/sh
# Netis OAP300: the overlay after an install through the bootloader's
# recovery page. That upload writes only the kernel and the rootfs, so the
# blocks right after the squashfs (rootfs_data, split off there by the
# kernel) still hold whatever was there before: stock's data or an older
# image. jffs2 refuses them ("Cowardly refusing to erase blocks..."), the
# overlay stays in tmpfs and no setting survives a reboot. Write the
# end-of-filesystem marker sysupgrade leaves there: the overlay switch at
# the end of boot (mount_root done) then formats jffs2 (kernel patch
# 532-jffs2_eofdetect) and copies this boot's settings over. Skipped when
# the partition already holds jffs2 or the marker (sysupgrade, reboots).
part=$(sed -n 's/^\(mtd[0-9]*\):.*"rootfs_data"$/\1/p' /proc/mtd)
if [ -n "$part" ]; then
	magic=$(hexdump -n 4 -e '4/1 "%02x"' "/dev/$part" 2>/dev/null)
	case "$magic" in
	deadc0de|8519*|1985*) ;;
	*)
		printf '\336\255\300\336' > /tmp/oap300-deadc0de
		mtd -q write /tmp/oap300-deadc0de rootfs_data
		rm -f /tmp/oap300-deadc0de
		;;
	esac
fi
exit 0
EOF

if [ "${OAP300_DEV:-0}" = 1 ]; then
	say "OAP300_DEV=1: bench build, SSH on the WAN jack"
	cat > files/etc/uci-defaults/98-oap300-dev-wan-ssh <<'EOF'
#!/bin/sh
# Bench-only build (OAP300_DEV=1): SSH from the WAN (PoE) jack, where the
# bench PC sits. Root password and SSH settings: 99-chromefi-security.
uci -q delete firewall.oap300_dev_ssh
uci set firewall.oap300_dev_ssh=rule
uci set firewall.oap300_dev_ssh.name='Allow-SSH-WAN-bench'
uci set firewall.oap300_dev_ssh.src='wan'
uci set firewall.oap300_dev_ssh.proto='tcp'
uci set firewall.oap300_dev_ssh.dest_port='22'
uci set firewall.oap300_dev_ssh.target='ACCEPT'
uci commit firewall
exit 0
EOF
fi

# Code ships executable in the image: ChromeFi's code lock serves it
# read-only from the squashfs (/etc/init.d/chromefi-codelock), where it
# can't be chmod'ed. Everything else stays 0644 (copied without modes above).
# Same list as build-image.sh.
chmod 0755 files/www/cgi-bin/* files/etc/pisowifi/*.sh files/etc/init.d/* files/etc/uci-defaults/*

say "feeds: packages $FEED_PACKAGES_COMMIT, luci $FEED_LUCI_COMMIT"
cat > feeds.conf <<EOF
src-git packages $FEED_PACKAGES_URL^$FEED_PACKAGES_COMMIT
src-git luci $FEED_LUCI_URL^$FEED_LUCI_COMMIT
EOF
if [ "${SKIP_FEEDS:-0}" != 1 ]; then
	./scripts/feeds update -a
	./scripts/feeds install -a
fi

say "config"
cp "$HERE/oap300.diffconfig" .config
make defconfig >/dev/null

say "make -j$JOBS"
make -j"$JOBS" download
# A parallel build now and then trips over a package's ordering (seen:
# linux-atm); OpenWrt's usual answer is one serial pass, which also shows
# the real error if there is one.
make -j"$JOBS" || make -j1 V=s

say "done"
BIN="$BUILD/bin/targets/rtl819x/rtl8197f"
mkdir -p "$OUTPUT_DIR"
cp "$BIN"/*netis_oap300-squashfs-sysupgrade.bin "$OUTPUT_DIR/chromefi-oap300-v${VERSION}-sysupgrade.bin"
cp "$BIN"/*netis_oap300-squashfs-recovery.bin "$OUTPUT_DIR/chromefi-oap300-v${VERSION}-recovery.bin"
cd "$OUTPUT_DIR"
ls -l chromefi-oap300-v"$VERSION"-*
sha256sum chromefi-oap300-v"$VERSION"-*

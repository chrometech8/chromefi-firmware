#!/bin/sh
# Checks this checkout (openwrt/ is one level up from devserver/), not a
# hardcoded copy elsewhere on disk.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for f in "$ROOT"/rootfs/www/cgi-bin/* "$ROOT"/rootfs/etc/pisowifi/*.sh "$ROOT"/rootfs/etc/init.d/pisowifi "$ROOT"/rootfs/etc/uci-defaults/*; do
	if sh -n "$f" 2>/tmp/synerr; then
		echo "OK   $f"
	else
		echo "FAIL $f"
		cat /tmp/synerr
	fi
done

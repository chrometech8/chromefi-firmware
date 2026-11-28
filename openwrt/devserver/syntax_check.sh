#!/bin/sh
ROOT=/mnt/d/Desktop/chrometech/chromefi/openwrt
for f in "$ROOT"/rootfs/www/cgi-bin/* "$ROOT"/rootfs/etc/pisowifi/*.sh "$ROOT"/rootfs/etc/init.d/pisowifi "$ROOT"/rootfs/etc/uci-defaults/99-chromefi-pisowifi; do
	if sh -n "$f" 2>/tmp/synerr; then
		echo "OK   $f"
	else
		echo "FAIL $f"
		cat /tmp/synerr
	fi
done

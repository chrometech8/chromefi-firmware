#!/bin/sh
# Deploys the router-side files to the EW71 over scp (dev/update path -
# a sysupgrade image built via Image Builder bakes all of this in already).
# Run `npm run build` in openwrt/frontend/ first so dist/ exists.
# Usage: ./install.sh root@10.0.0.1 [esp32-mac-address]

set -e

HOST="$1"
ESP32_MAC="$2"
if [ -z "$HOST" ]; then
	echo "Usage: $0 root@<router-ip> [esp32-mac-address]" >&2
	exit 1
fi

TOOLS_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOTFS_DIR="$(cd "$TOOLS_DIR/../rootfs" && pwd)"
FRONTEND_DIST="$TOOLS_DIR/../frontend/dist"

if [ ! -d "$FRONTEND_DIST" ]; then
	echo "No frontend/dist/ found - run 'npm run build' in openwrt/frontend/ first." >&2
	exit 1
fi

ssh "$HOST" "mkdir -p /etc/pisowifi /etc/pisowifi/data /www/cgi-bin"

scp "$ROOTFS_DIR/etc/config/pisowifi" "$HOST:/etc/config/pisowifi"
scp "$ROOTFS_DIR/etc/pisowifi/"*.sh "$HOST:/etc/pisowifi/"
scp "$ROOTFS_DIR/etc/init.d/pisowifi" "$HOST:/etc/init.d/pisowifi"
scp "$ROOTFS_DIR/www/cgi-bin/"* "$HOST:/www/cgi-bin/"
scp -r "$FRONTEND_DIST/"* "$HOST:/www/"
scp "$TOOLS_DIR/provision.sh" "$HOST:/root/provision.sh"

ssh "$HOST" "chmod +x /etc/pisowifi/*.sh /etc/init.d/pisowifi /www/cgi-bin/* /root/provision.sh"
ssh "$HOST" "uci commit pisowifi"
ssh "$HOST" "/root/provision.sh $ESP32_MAC"

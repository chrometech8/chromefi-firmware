#!/bin/sh
set -x
export UCI_DEV_STATE=/tmp/uci-test-state
rm -rf "$UCI_DEV_STATE"
HERE="$(cd "$(dirname "$0")" && pwd)"
UCI="$HERE/stubs/uci"
chmod +x "$UCI"
export UCI_SEED_PISOWIFI="$HERE/../rootfs/etc/config/pisowifi"

echo "---get rate (seeded)---"
"$UCI" -q get pisowifi.settings.rate_seconds_per_peso

echo "---set + get---"
"$UCI" set pisowifi.settings.rate_seconds_per_peso=120
"$UCI" -q get pisowifi.settings.rate_seconds_per_peso

echo "---set dhcp host section---"
"$UCI" set dhcp.pisowifi_esp32=host
"$UCI" set dhcp.pisowifi_esp32.mac=aa:bb:cc:dd:ee:ff

echo "---get mac---"
"$UCI" -q get dhcp.pisowifi_esp32.mac

echo "---delete then get (expect empty + exit1)---"
"$UCI" -q delete dhcp.pisowifi_esp32
"$UCI" -q get dhcp.pisowifi_esp32.mac
echo "exit=$?"

echo "---commit noop---"
"$UCI" commit pisowifi
echo "exit=$?"

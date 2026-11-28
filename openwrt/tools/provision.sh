#!/bin/sh
# Run on the router after tools/install.sh copies files over (dev/update
# path - a sysupgrade image built via Image Builder already does this via
# etc/uci-defaults/99-chromefi-pisowifi on first boot).
# Usage: ./provision.sh [esp32-mac-address]
#   The MAC is optional - ESP32 pairing can also be set later from the
#   admin dashboard at http://10.0.0.1/admin

set -e

ESP32_MAC="$1"
ESP32_IP="$(uci -q get pisowifi.settings.esp32_ip)"
LAN_IP="$(uci -q get network.lan.ipaddr)"
if [ "$LAN_IP" != "10.0.0.1" ]; then
	uci set network.lan.ipaddr='10.0.0.1'
	uci commit network
	echo "LAN IP changed to 10.0.0.1 - reconnect if you were on the old address."
fi

if [ -n "$ESP32_MAC" ]; then
	uci -q delete dhcp.pisowifi_esp32
	uci set dhcp.pisowifi_esp32="host"
	uci set dhcp.pisowifi_esp32.name="pisowifi-esp32"
	uci set dhcp.pisowifi_esp32.mac="$ESP32_MAC"
	uci set dhcp.pisowifi_esp32.ip="$ESP32_IP"
	uci set pisowifi.settings.esp32_mac="$ESP32_MAC"
	uci commit dhcp
	uci commit pisowifi
	/etc/init.d/dnsmasq restart
fi

chmod +x /www/cgi-bin/* /etc/pisowifi/*.sh

/etc/init.d/pisowifi enable
/etc/init.d/pisowifi restart

echo "Done. Dashboard: http://10.0.0.1/admin (default password: admin - change it on first login)."
[ -z "$ESP32_MAC" ] && echo "No ESP32 MAC given - pair it from the admin dashboard."

#!/bin/sh
# Keeps ChromeFi's own LAN off whatever subnet the upstream (WAN) network
# uses. Run from /etc/hotplug.d/iface/30-chromefi-lan-guard every time a
# non-LAN interface comes up or changes address; safe to run by hand too.
#
# Why this exists: the LAN ships as 10.0.0.1/16, but some upstream routers
# (ISP modems, other vendos' setups) ALSO hand out 10.0.0.x. With WAN and
# LAN on the same subnet the kernel can't tell which side a 10.0.0.x reply
# belongs on - the ESP32's esp32-poll/credit requests get misrouted, so the
# coinslot never authenticates (stays "Offline") no matter how correct the
# shared secret is, and customer traffic can break the same way. Moving the
# same antenna back to an upstream on a different range made it pair fine,
# which is exactly how this was found.
#
# Policy: use PRIMARY_LAN_IP whenever it doesn't collide with any WAN-side
# address, FALLBACK_LAN_IP when it does (and switch back automatically once
# the antenna is moved to a non-colliding upstream again, so the familiar
# 10.0.0.1 is what you get almost everywhere). A LAN IP that's been set by
# hand to anything other than these two is left completely alone.
#
# Clients never see the move: 10.0.0.1 stays the landing page/admin
# address everywhere, because gen-nft.sh redirects anything a LAN client
# sends to 10.0.0.1 (PORTAL_ADDR in config.sh) to the router itself. Only
# the router's internal subnet and the addresses DHCP hands out change. The
# one thing lost while relocated is LAN clients reaching an upstream box
# that is itself at 10.0.0.1 (usually the ISP modem), which is intended.
# The ESP32 follows on its own too: it talks to its DHCP gateway (see
# pisowifi_coinslot.ino), and older units still pinned to 10.0.0.1 are
# covered by that same redirect.

PRIMARY_LAN_IP='10.0.0.1'
# .0.1, below the DHCP pool (which starts at host 100 of the network).
FALLBACK_LAN_IP='172.31.0.1'
# The fallback of firmware before the LAN became a /16: a unit relocated
# there is still ours to manage (moved back to 10.0.0.1, or to the new one).
OLD_FALLBACK_LAN_IP='172.31.88.1'
LAN_PREFIX=16
LAN_NETMASK='255.255.0.0'

LOCK_DIR='/tmp/chromefi-lan-guard.lock'

log() { logger -t chromefi-lan-guard "$*"; }

# overlaps <ip_a> <prefix_a> <ip_b> <prefix_b> - exit 0 if the two networks
# share any address. awk (doubles) rather than shell arithmetic so 32-bit
# MIPS busybox never overflows on addresses >= 128.0.0.0.
overlaps() {
	awk -v a="$1" -v ap="$2" -v b="$3" -v bp="$4" '
		function toint(s,  o) { split(s, o, "."); return ((o[1] * 256 + o[2]) * 256 + o[3]) * 256 + o[4] }
		BEGIN {
			p = (ap + 0 < bp + 0) ? ap + 0 : bp + 0
			size = 2 ^ (32 - p)
			exit !(int(toint(a) / size) == int(toint(b) / size))
		}'
}

# Prints "<address> <mask>" for every IPv4 address on every netifd
# interface except lan/loopback (wan, wwan, a WISP uplink - whatever it's
# called on this unit).
upstream_addrs() {
	for obj in $(ubus list 'network.interface.*' 2>/dev/null); do
		iface="${obj#network.interface.}"
		case "$iface" in lan|loopback) continue ;; esac
		status="$(ubus call "$obj" status 2>/dev/null)" || continue
		i=0
		while :; do
			addr="$(printf '%s' "$status" | jsonfilter -e "@[\"ipv4-address\"][$i].address" 2>/dev/null)"
			[ -z "$addr" ] && break
			mask="$(printf '%s' "$status" | jsonfilter -e "@[\"ipv4-address\"][$i].mask" 2>/dev/null)"
			echo "$addr ${mask:-32}"
			i=$(( i + 1 ))
		done
	done
}

collides_with_upstream() {
	lan_ip="$1"
	upstream_addrs | while read -r addr mask; do
		overlaps "$lan_ip" "$LAN_PREFIX" "$addr" "$mask" && { echo "$addr/$mask"; break; }
	done
}

# Same place in the new LAN_PREFIX network - e.g. with /16,
# 10.0.1.25 -> 172.31.1.25 (and back). REBASE_PREFIX is the size of the
# network the address is in now (24 when leaving the old fallback).
rebase_ip() {
	awk -v ip="$1" -v to="$2" -v p="${REBASE_PREFIX:-$LAN_PREFIX}" '
		function toint(s,  o) { split(s, o, "."); return ((o[1] * 256 + o[2]) * 256 + o[3]) * 256 + o[4] }
		BEGIN {
			size = 2 ^ (32 - p); t = toint(to)
			x = t - (t % size) + (toint(ip) % size)
			printf "%d.%d.%d.%d\n", int(x / 16777216) % 256, int(x / 65536) % 256, int(x / 256) % 256, x % 256
		}'
}

run_guard() {
	current="$(uci -q get network.lan.ipaddr)"
	case "$current" in
		"$PRIMARY_LAN_IP"|"$FALLBACK_LAN_IP"|"$OLD_FALLBACK_LAN_IP") ;;
		*) return 0 ;; # hand-configured - not ours to manage
	esac

	hit="$(collides_with_upstream "$PRIMARY_LAN_IP")"
	if [ -n "$hit" ]; then
		desired="$FALLBACK_LAN_IP"
		if [ -n "$(collides_with_upstream "$FALLBACK_LAN_IP")" ]; then
			log "upstream $hit overlaps both $PRIMARY_LAN_IP and $FALLBACK_LAN_IP/$LAN_PREFIX - leaving LAN at $current"
			return 0
		fi
	else
		desired="$PRIMARY_LAN_IP"
	fi

	[ "$desired" = "$current" ] && return 0

	if [ -n "$hit" ]; then
		log "upstream address $hit overlaps LAN $current/$LAN_PREFIX - moving LAN to $desired"
	else
		log "no upstream overlap with $PRIMARY_LAN_IP/$LAN_PREFIX any more - moving LAN back from $current to $desired"
	fi

	REBASE_PREFIX="$LAN_PREFIX"
	[ "$current" = "$OLD_FALLBACK_LAN_IP" ] && REBASE_PREFIX=24
	uci set network.lan.ipaddr="$desired"
	uci set network.lan.netmask="$LAN_NETMASK"
	uci commit network

	# Keep the ESP32's DHCP reservation and the dashboard's Reserved IP on
	# the new subnet too (same host part), instead of pointing at an
	# address that no longer exists. esp32_mark_seen self-heals
	# esp32_ip from live traffic anyway; this just avoids a stale value
	# in the meantime.
	res_ip="$(uci -q get dhcp.pisowifi_esp32.ip)"
	if [ -n "$res_ip" ]; then
		uci set dhcp.pisowifi_esp32.ip="$(rebase_ip "$res_ip" "$desired")"
		uci commit dhcp
	fi
	# Same for the fixed IPs set on the IP Binding page (dhcp.cf_*).
	for sec in $(uci -q show dhcp | awk -F'[.=]' '$2 ~ /^cf_[0-9a-f]+$/ && $3 == "ip" { print $2 }'); do
		bind_ip="$(uci -q get "dhcp.$sec.ip")"
		[ -n "$bind_ip" ] && uci set "dhcp.$sec.ip=$(rebase_ip "$bind_ip" "$desired")"
	done
	uci commit dhcp
	set_ip="$(uci -q get pisowifi.settings.esp32_ip)"
	if [ -n "$set_ip" ]; then
		uci set pisowifi.settings.esp32_ip="$(rebase_ip "$set_ip" "$desired")"
		uci commit pisowifi
	fi

	/etc/init.d/network reload
	sleep 2
	/etc/init.d/dnsmasq restart
	# Bounce WiFi so every client - the ESP32 included - re-associates and
	# takes a fresh DHCP lease on the new subnet right away, rather than
	# sitting on an old-subnet lease until it expires. Only ever happens on
	# an actual subnet move (i.e. the antenna changed upstream networks).
	wifi down
	sleep 1
	wifi up
	# Interface addresses changed - rebuild the pisowifi nft table (keeps
	# paid sessions, see gen-nft.sh).
	/etc/init.d/pisowifi reload 2>/dev/null
}

if ! mkdir "$LOCK_DIR" 2>/dev/null; then
	exit 0 # another run is already handling it
fi
trap 'rmdir "$LOCK_DIR" 2>/dev/null' EXIT INT TERM
run_guard

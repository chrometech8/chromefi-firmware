#!/bin/sh
# Builds a standalone nftables table for pisowifi and loads it.
# Kept out of `inet fw4` on purpose: fw4 regenerates that table on every
# `/etc/init.d/firewall reload`, which would wipe our rules and the
# timeout-based allow set along with it.

. /etc/pisowifi/config.sh

WAN_IFACE="$(uci -q get pisowifi.settings.wan_ifname_override)"
[ -z "$WAN_IFACE" ] && WAN_IFACE="$(uci -q get network.wan.device)"
[ -z "$WAN_IFACE" ] && WAN_IFACE="$(ip route show default | awk '{print $5; exit}')"

RULES_FILE="$STATE_DIR/pisowifi.nft"
GUARD_FILE="$STATE_DIR/chromefi-guard.nft"

# SSH guard: drop port 22 arriving on any WiFi interface, so SSH is only
# reachable from the wired port and customers can't even try passwords
# (root's password is set in uci-defaults/99-chromefi-security). Needs a
# bridge-family table, since that's the only place the physical bridge
# port (phy0-ap0 vs eth0) is visible - in the inet tables everything just
# looks like br-lan. Needs kmod-nft-bridge (image/build-image.sh PACKAGES).
# Loaded on its own, never in the same file as the captive-portal table
# below: if it can't load (module missing), SSH still needs the root
# password and the portal keeps working.
cat > "$GUARD_FILE" <<'GUARD'
table bridge chromefi_guard {}
delete table bridge chromefi_guard
table bridge chromefi_guard {
	chain input {
		type filter hook input priority filter; policy accept;
		iifname "phy*" meta l4proto tcp th dport 22 counter drop
		iifname "wlan*" meta l4proto tcp th dport 22 counter drop
	}
}
GUARD
if ! nft -f "$GUARD_FILE" 2>/dev/null; then
	nft delete table bridge chromefi_guard 2>/dev/null
	logger -t chromefi "SSH WiFi guard not loaded (kmod-nft-bridge missing?) - SSH reachable from WiFi, still password-protected"
fi

cat > "$RULES_FILE" <<EOF
table inet pisowifi {}
delete table inet pisowifi

table inet pisowifi {
	set allow {
		type ether_addr
		flags timeout
	}

	# Admin-blocked MACs (Sessions page "Block") - no timeout flag, these
	# stay until explicitly unblocked. Re-seeded from BLOCKED_FILE below on
	# every table rebuild, same as the allow set's sessions are.
	set blocked {
		type ether_addr
	}

	# Always-allowed devices (admin: IP Binding) - no portal, no payment.
	# An element without a timeout stays until removed; one with a timeout
	# ends on its own. Re-seeded from DEVICES_FILE below (vip_reseed).
	set vip {
		type ether_addr
		flags timeout
	}

	# Per-client live data usage, keyed by LAN IP (not MAC: the forwarded
	# WAN->LAN leg sees the upstream router's MAC, not the client's, so IP
	# is the only address stable in both directions). Dynamic sets
	# auto-create an element with its own counter the first time an IP is
	# seen. Read by the admin Sessions page via \`nft list set ...\`. Reset
	# whenever this table gets regenerated (WAN reconnect, service reload,
	# a rate edit) - a live reading, not a persistent historical counter.
	set upload_bytes {
		type ipv4_addr
		flags dynamic
		size 1024
	}
	set download_bytes {
		type ipv4_addr
		flags dynamic
		size 1024
	}

EOF

# One membership set per configured rate tier (admin: WiFi Rates page) - a
# client's IP lives in exactly one of these at a time, matching the
# richest tier their cumulative coins have reached so far this session
# (tier_for_pesos() in config.sh). Each client gets its OWN independent
# speed cap via a `meter` (a per-key rate limiter nft creates on demand),
# not a cap shared by everyone in the tier.
while read -r amount _minutes _mbps; do
	[ -z "$amount" ] && continue
	cat >> "$RULES_FILE" <<EOF
	set tier_$amount {
		type ipv4_addr
		flags dynamic,timeout
		size 1024
	}
EOF
done < "$RATES_FILE"

cat >> "$RULES_FILE" <<EOF
	# Speed-voucher caps: ensure_vspeed_set() in config.sh adds a vspd_<N>
	# set and its meters here the first time an N Mbps voucher is used.
	chain vspeed {
	}

	chain prerouting {
		type nat hook prerouting priority dstnat - 5; policy accept;
		# $PORTAL_ADDR is the router's address as far as every client is
		# concerned (landing page, admin, the ESP32), even when lan-guard.sh
		# has moved the real LAN onto its fallback subnet to dodge an
		# upstream that also uses 10.0.0.x. Anything a LAN client sends to it
		# lands on the router itself, never on an upstream box at that same
		# address. It comes first so paid clients (@allow, below) get it too.
		# A no-op while the LAN really is $PORTAL_ADDR.
		iifname "$LAN_IFACE" ip daddr $PORTAL_ADDR counter redirect
		iifname "$LAN_IFACE" ether saddr @vip counter accept
		iifname "$LAN_IFACE" ether saddr @allow counter accept
		iifname "$LAN_IFACE" tcp dport 80 counter redirect to :$PORTAL_PORT
	}

	chain forward {
		type filter hook forward priority filter - 5; policy accept;
		iifname "$LAN_IFACE" ether saddr @blocked counter reject
		iifname "$LAN_IFACE" oifname "$WAN_IFACE" update @upload_bytes { ip saddr counter }
		iifname "$WAN_IFACE" oifname "$LAN_IFACE" update @download_bytes { ip daddr counter }
		# Allowed devices go out before the speed tiers: no cap applies.
		# (Blocked still wins - that reject is the first rule.)
		iifname "$LAN_IFACE" ether saddr @vip counter accept
EOF

while read -r amount _minutes mbps; do
	[ -z "$amount" ] && continue
	kbytes=$(( mbps * 1000 / 8 ))
	[ "$kbytes" -lt 1 ] && kbytes=1
	cat >> "$RULES_FILE" <<EOF
		iifname "$LAN_IFACE" oifname "$WAN_IFACE" ip saddr @tier_$amount meter up_$amount { ip saddr limit rate over ${kbytes}kbytes/second } drop
		iifname "$WAN_IFACE" oifname "$LAN_IFACE" ip daddr @tier_$amount meter down_$amount { ip daddr limit rate over ${kbytes}kbytes/second } drop
EOF
done < "$RATES_FILE"

cat >> "$RULES_FILE" <<EOF
		jump vspeed
		iifname "$LAN_IFACE" ether saddr @allow counter accept
		iifname "$LAN_IFACE" oifname "$WAN_IFACE" counter reject
	}
}
EOF

nft -f "$RULES_FILE" || exit 1

# Blocking is persistent admin policy, not session state - re-seed it
# every time the table gets rebuilt, same reasoning as the session
# re-admit loop below.
while read -r mac; do
	[ -z "$mac" ] && continue
	nft add element inet pisowifi blocked "{ $mac }" 2>/dev/null
done < "$BLOCKED_FILE"
vip_reseed

# Table regeneration wipes the allow set, byte counters and tier
# memberships along with it (see note above) - without this, any WAN
# reconnect or rate-table edit would silently cut off everyone who was
# already paying. Re-admit every still-valid session immediately after
# the reload.
now_ts="$(now)"
for f in "$SESSIONS_DIR"/*; do
	[ -e "$f" ] || continue
	read -r expiry total_pesos < "$f"
	remaining=$(( expiry - now_ts ))
	[ "$remaining" -le 0 ] && continue

	mac="$(basename "$f" | tr '-' ':')"
	ip="$(ip_for_mac "$mac")"

	nft add element inet pisowifi allow "{ $mac timeout ${remaining}s }" 2>/dev/null
	[ -z "$ip" ] && continue
	vm="$(voucher_mbps "$mac")"
	if [ "$vm" -gt 0 ] && ensure_vspeed_set "$vm"; then
		nft add element inet pisowifi "vspd_$vm" "{ $ip timeout ${remaining}s }" 2>/dev/null
		continue
	fi
	set -- $(tier_for_pesos "${total_pesos:-0}")
	tier_amount="$1"
	[ "$tier_amount" != "0" ] && nft add element inet pisowifi "tier_$tier_amount" "{ $ip timeout ${remaining}s }" 2>/dev/null
done

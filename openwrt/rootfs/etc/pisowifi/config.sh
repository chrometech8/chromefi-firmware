#!/bin/sh
# Shared config loader - sourced by cgi-bin scripts and init.d/pisowifi.
# Everything is served through OpenWrt's one default uhttpd instance on
# :80 now (home=/www, cgi_prefix=/cgi-bin, both already its stock
# defaults) - no custom per-app uhttpd instances/ports any more.

RATE_SECONDS_PER_PESO="$(uci -q get pisowifi.settings.rate_seconds_per_peso)"
CLAIM_WINDOW_SECS="$(uci -q get pisowifi.settings.claim_window_secs)"
ESP32_IP="$(uci -q get pisowifi.settings.esp32_ip)"
ESP32_MAC="$(uci -q get pisowifi.settings.esp32_mac)"
SHARED_SECRET="$(uci -q get pisowifi.settings.shared_secret)"
PORTAL_TITLE="$(uci -q get pisowifi.settings.portal_title)"
ADMIN_PASSWORD_HASH="$(uci -q get pisowifi.settings.admin_password_hash)"
COINSLOT_ENABLED="$(uci -q get pisowifi.settings.coinslot_enabled)"
ESP32_COIN_PIN="$(uci -q get pisowifi.settings.esp32_coin_pin)"
ESP32_RELAY_PIN="$(uci -q get pisowifi.settings.esp32_relay_pin)"
RELAY_ACTIVE_WINDOW_SECS="$(uci -q get pisowifi.settings.relay_active_window_secs)"
# Single source of truth is the wireless config itself (wireless.guest),
# not a copy in here - the admin dashboard's "WiFi Network Name" setting
# reads/writes that uci section directly. Never wireless.esp32mgmt: that
# network is fixed and the dashboard never touches it.
GUEST_SSID="$(uci -q get wireless.guest.ssid)"
# One of: cyan, violet, emerald, sunset - must match frontend/src/themes.ts.
# Applied to both the client portal (reads this via cgi-bin/status, no
# admin auth needed) and the admin dashboard (via get-settings).
THEME="$(uci -q get pisowifi.settings.theme)"
# Bumped by cgi-bin/upload-portal-bg and cgi-bin/remove-portal-bg - lets
# the portal cache-bust its <img> request for cgi-bin/portal-bg whenever
# the vendo owner changes the image, without needing a fresh filename.
PORTAL_BG_V="$(uci -q get pisowifi.settings.portal_bg_v)"
# Base URL of the ChromeFi Manager licenses API - used by cgi-bin/
# activate-license and license-check.sh. Real default lives in
# rootfs/etc/config/pisowifi; this fallback only matters if that option is
# ever unset by hand.
LICENSE_SERVER_URL="$(uci -q get pisowifi.settings.license_server_url)"
# Public "latest published firmware" endpoint - used by cgi-bin/
# check-firmware-update and apply-firmware-update. Same real-default/
# fallback split as LICENSE_SERVER_URL above.
FIRMWARE_UPDATE_CHECK_URL="$(uci -q get pisowifi.settings.firmware_update_check_url)"

: "${RATE_SECONDS_PER_PESO:=3600}"
: "${CLAIM_WINDOW_SECS:=90}"
: "${PORTAL_TITLE:=ChromeFi PisoWifi}"
# uhttpd serves the portal on :80 directly (see note above) - this is the
# port unauthenticated clients' hijacked port-80 traffic gets redirected to.
: "${PORTAL_PORT:=80}"
# The address clients always reach the portal/admin at. Normally the real
# LAN IP; when lan-guard.sh moves the LAN to dodge an upstream 10.0.0.x
# network, gen-nft.sh keeps this address answering by redirecting it to the
# router itself. Must match PRIMARY_LAN_IP in lan-guard.sh.
PORTAL_ADDR='10.0.0.1'
: "${COINSLOT_ENABLED:=1}"
: "${ESP32_COIN_PIN:=15}"
: "${ESP32_RELAY_PIN:=2}"
: "${RELAY_ACTIVE_WINDOW_SECS:=30}"
: "${GUEST_SSID:=ChromeFi PisoWifi}"
: "${THEME:=cyan}"
: "${LICENSE_SERVER_URL:=https://manager.chrome-technology.com/api/licenses}"
: "${FIRMWARE_UPDATE_CHECK_URL:=https://manager.chrome-technology.com/api/downloads/latest/}"
case "$PORTAL_BG_V" in ''|*[!0-9]*) PORTAL_BG_V=0 ;; esac

# Session/claim state - ephemeral (tmpfs), fine to lose on reboot.
STATE_DIR="/tmp/pisowifi"
SESSIONS_DIR="$STATE_DIR/sessions"
PENDING_FILE="$STATE_DIR/pending"
ADMIN_SESSION_FILE="$STATE_DIR/admin_session"
RELAY_ACTIVE_FILE="$STATE_DIR/relay_active"
# One accepted-coin amount per line, for the CURRENT insert-coins window
# only - accumulated by credit.cgi, read for the live "Coins Read" counter,
# and only actually turned into session time/internet access once the
# customer taps "Done Paying" (committed via commit_pending_coins() below).
# Cleared on commit, on an explicit cancel, or auto-committed if the
# claim window lapses without the customer confirming (see
# activate-coinslot).
PENDING_COINS_FILE="$STATE_DIR/pending_coins"

# Earnings/vouchers - persistent (part of the overlay), survives reboot.
DATA_DIR="/etc/pisowifi/data"
TRANSACTIONS_LOG="$DATA_DIR/transactions.log"
VOUCHERS_FILE="$DATA_DIR/vouchers.txt"
# One line per coin-rate tier: "<amount_pesos> <minutes> <mbps>". Also
# persistent - this is pricing, not session state.
RATES_FILE="$DATA_DIR/rates.txt"
# One MAC per line (lowercase) - devices the admin has blocked from using
# the system at all. Persistent (an admin policy decision, not session
# state) and mirrored live into the nft "blocked" set by gen-nft.sh.
BLOCKED_FILE="$DATA_DIR/blocked_macs.txt"
# Optional vendo-owner-uploaded background image for the client portal's
# landing page header (logo/title/Internet pill band only - see
# cgi-bin/portal-bg). Client-side resized/compressed before upload, so
# this is never more than a couple hundred KB.
PORTAL_BG_FILE="$DATA_DIR/portal_bg.jpg"
# One line per paused device: "<mac> <remaining_secs> <total_pesos>
# <paused_at_epoch>". Persistent (survives reboot, unlike SESSIONS_DIR)
# since a pause is meant to last up to PAUSE_MAX_SECS below, not just
# until the next reboot. See pause_session()/resume_session().
PAUSED_SESSIONS_FILE="$DATA_DIR/paused_sessions.txt"
# One file per device (named like the session files) holding the Mbps cap
# of the speed voucher it redeemed. While one exists the device gets that
# cap instead of its coin-rate tier. Persistent so a paused voucher
# session resumes at its voucher speed. See set_voucher_speed().
VSPEED_DIR="$DATA_DIR/vspeed"

mkdir -p "$SESSIONS_DIR" "$DATA_DIR" "$VSPEED_DIR"
touch "$TRANSACTIONS_LOG" "$VOUCHERS_FILE" "$BLOCKED_FILE" "$PAUSED_SESSIONS_FILE"
if [ ! -s "$RATES_FILE" ]; then
	printf '5 30 5\n10 60 10\n20 120 20\n' > "$RATES_FILE"
fi

now() { date +%s; }

# Extends (or starts) the relay-active window - called when a customer
# taps "Insert Coins" on the portal, and again on every accepted coin so
# a multi-coin payment doesn't get cut off mid-way.
activate_relay() {
	echo "$(( $(now) + RELAY_ACTIVE_WINDOW_SECS ))" > "$RELAY_ACTIVE_FILE"
}

# Echoes 1/0 - whether the relay should be energized right now. Polled by
# the ESP32 itself (esp32-poll), not by anything else.
relay_is_active() {
	if [ -f "$RELAY_ACTIVE_FILE" ]; then
		expiry="$(cat "$RELAY_ACTIVE_FILE")"
		[ "$expiry" -gt "$(now)" ] && { echo 1; return; }
	fi
	echo 0
}

# Seconds left in the relay-active window (0 if inactive). Used by the
# client portal's "insert coins" screen to show a live countdown that
# resets whenever a new coin pushes the window back out.
relay_remaining_secs() {
	if [ -f "$RELAY_ACTIVE_FILE" ]; then
		expiry="$(cat "$RELAY_ACTIVE_FILE")"
		remaining=$(( expiry - $(now) ))
		[ "$remaining" -gt 0 ] && { echo "$remaining"; return; }
	fi
	echo 0
}

# Reads a client's session file - prints "<expiry> <total_pesos>", or
# "0 0" if it has none yet.
session_read() {
	f="$SESSIONS_DIR/$(sanitize_mac "$1" | tr ':' '-')"
	[ -f "$f" ] && cat "$f" || echo "0 0"
}

# Exact coin-amount -> minutes lookup (0 if no tier matches this amount
# exactly). Used to grant the admin-configured time for a single coin of
# that denomination - tier_for_pesos() below is a different, cumulative
# lookup used for the speed tier instead.
minutes_for_amount() {
	awk -v amt="$1" '$1==amt { print $2; found=1 } END { if (!found) print 0 }' "$RATES_FILE"
}

# Given a cumulative pesos-paid total, prints "<amount> <minutes> <mbps>"
# for the richest configured tier reached so far (the largest tier amount
# that is <= what's been paid). A customer who's paid *something* but not
# enough to reach even the cheapest tier (e.g. an odd coin amount with no
# exact-match tier, credited via the flat per-peso fallback) still falls
# back to the cheapest tier's speed - otherwise "no tier reached yet"
# meant "not a member of any speed-limiting set", which left them
# completely unthrottled instead of capped at the lowest rate. Only
# genuinely unpaid (0 pesos) gets "0 0 0" (no cap applied at all, since
# they shouldn't have been granted an active session in the first place).
tier_for_pesos() {
	awk -v paid="$1" '
		{
			if (cheapest == "" || $1 + 0 < cheapest) { cheapest = $1 + 0; cheapest_line = $0 }
			if ($1 <= paid && $1 + 0 > best) { best = $1; line = $0 }
		}
		END {
			if (line != "") { print line }
			else if (paid > 0 && cheapest_line != "") { print cheapest_line }
			else { print "0 0 0" }
		}
	' "$RATES_FILE"
}

# A tier's membership set name in the pisowifi nft table, e.g. "tier_10".
tier_set_name() {
	echo "tier_$1"
}

# Prints "<ip> <bytes>" one per line for a dynamic ipv4_addr counter set
# (upload_bytes/download_bytes, defined in gen-nft.sh).
nft_set_bytes() {
	nft list set inet pisowifi "$1" 2>/dev/null \
		| tr '\n' ' ' \
		| sed -n 's/.*elements = { *\(.*\) *}.*/\1/p' \
		| tr ',' '\n' \
		| awk '{
			ip = $1; bytes = 0
			for (i = 1; i <= NF; i++) if ($i == "bytes") bytes = $(i + 1)
			if (ip != "") print ip, bytes
		}'
}

# Resolve a client MAC to its current IP via the kernel neighbour table
# (the reverse of mac_for_ip - needed to update tier membership, which is
# keyed by IP, from scripts that only have a MAC on hand). A device that's
# changed IP over time (DHCP lease renewal, sleep/wake) can have several
# neighbour entries for the same MAC - taking just the first match could
# silently pick a stale old IP, pointing the speed-tier membership (and
# so the whole bandwidth cap) at an address the client isn't even using
# any more. Prefer a REACHABLE entry (freshly confirmed) the same way the
# admin Sessions list already does.
ip_for_mac() {
	ip -4 neigh show dev "$LAN_IFACE" 2>/dev/null | awk -v m="$(echo "$1" | tr 'A-Z' 'a-z')" '
		$0 ~ /lladdr/ {
			mac = ""
			for (i = 1; i <= NF; i++) if ($i == "lladdr") mac = tolower($(i + 1))
			if (mac != m) next
			state = $NF
			if (best == "" || state == "REACHABLE") {
				best = $1
				if (state == "REACHABLE") exit
			}
		}
		END { if (best != "") print best }
	'
}

# Moves a client's IP into the nft set for the tier matching its new
# cumulative pesos-paid total, removing it from its previous tier's set
# first (a client is only ever in one tier's set at a time). No-op if the
# IP can't be resolved yet (ARP hasn't caught up) - the next credit, or
# gen-nft.sh's own re-admit-on-reload pass, will fix it.
apply_tier() {
	mac="$1"; old_pesos="$2"; new_pesos="$3"; ttl="$4"
	ip="$(ip_for_mac "$mac")"
	[ -z "$ip" ] && return
	set -- $(tier_for_pesos "$old_pesos"); old_amount="$1"
	set -- $(tier_for_pesos "$new_pesos"); new_amount="$1"
	# Always delete-then-add (even when the tier is unchanged) rather than
	# relying on `add` to refresh an existing element's timeout in place -
	# same pattern the `allow` set itself already uses for this reason.
	[ "$old_amount" != "0" ] && nft delete element inet pisowifi "tier_$old_amount" "{ $ip }" 2>/dev/null
	# A speed voucher's cap replaces the coin-rate tier while it lasts.
	_at_vm="$(voucher_mbps "$mac")"
	if [ "$_at_vm" -gt 0 ]; then
		ensure_vspeed_set "$_at_vm" || return
		nft delete element inet pisowifi "vspd_$_at_vm" "{ $ip }" 2>/dev/null
		nft add element inet pisowifi "vspd_$_at_vm" "{ $ip timeout ${ttl}s }" 2>/dev/null
		return
	fi
	[ "$new_amount" != "0" ] && nft add element inet pisowifi "tier_$new_amount" "{ $ip timeout ${ttl}s }" 2>/dev/null
}

_vspeed_file() {
	# Same name as the session file, without needing cgi-common.sh's
	# sanitize_mac (gen-nft.sh sources only this file).
	echo "$VSPEED_DIR/$(echo "$1" | tr 'A-Z' 'a-z' | tr -cd 'a-f0-9:' | tr ':' '-')"
}

# The Mbps cap of the speed voucher a device redeemed, or 0 if it has none
# (it then gets its coin-rate tier, or no cap for a voucher-only session).
voucher_mbps() {
	_vm_f="$(_vspeed_file "$1")"
	_vm_v=0
	[ -f "$_vm_f" ] && read -r _vm_v < "$_vm_f"
	case "$_vm_v" in ''|*[!0-9]*) _vm_v=0 ;; esac
	echo "$_vm_v"
}

# Creates the nft set vspd_<N> and its per-client meters for an N Mbps
# voucher speed, on first use. Voucher speeds are free-form, so unlike the
# coin tiers they can't all be declared up front in gen-nft.sh; this adds
# them to its (initially empty) vspeed chain instead. A table rebuild
# empties that chain, and gen-nft.sh's re-admit loop calls this again.
ensure_vspeed_set() {
	_es_n="$1"
	nft list set inet pisowifi "vspd_$_es_n" >/dev/null 2>&1 && return 0
	_es_lock="$STATE_DIR/vspeed.lock"
	_es_tries=0
	while ! mkdir "$_es_lock" 2>/dev/null; do
		_es_tries=$(( _es_tries + 1 ))
		[ "$_es_tries" -gt 10 ] && break
		sleep 1
	done
	if ! nft list set inet pisowifi "vspd_$_es_n" >/dev/null 2>&1; then
		_es_wan="$(resolve_wan_iface)"
		_es_kb=$(( _es_n * 1000 / 8 ))
		[ "$_es_kb" -lt 1 ] && _es_kb=1
		cat > "$STATE_DIR/vspeed.nft" <<EOF
add set inet pisowifi vspd_$_es_n { type ipv4_addr; flags dynamic,timeout; size 1024; }
add rule inet pisowifi vspeed iifname "$LAN_IFACE" oifname "$_es_wan" ip saddr @vspd_$_es_n meter vup_$_es_n { ip saddr limit rate over ${_es_kb} kbytes/second } drop
add rule inet pisowifi vspeed iifname "$_es_wan" oifname "$LAN_IFACE" ip daddr @vspd_$_es_n meter vdown_$_es_n { ip daddr limit rate over ${_es_kb} kbytes/second } drop
EOF
		nft -f "$STATE_DIR/vspeed.nft" 2>/dev/null \
			|| logger -t chromefi "could not create voucher speed set vspd_$_es_n"
	fi
	rmdir "$_es_lock" 2>/dev/null
	nft list set inet pisowifi "vspd_$_es_n" >/dev/null 2>&1
}

# Takes a device out of its voucher-speed set, keeping the record (pause).
_vspeed_unset_ip() {
	_vu_n="$(voucher_mbps "$1")"
	[ "$_vu_n" -gt 0 ] || return 0
	_vu_ip="$(ip_for_mac "$1")"
	[ -n "$_vu_ip" ] && nft delete element inet pisowifi "vspd_$_vu_n" "{ $_vu_ip }" 2>/dev/null
	return 0
}

# Gives a device the speed of the voucher it just redeemed. Call before
# apply_tier, which then moves it into the matching vspd_<N> set.
set_voucher_speed() {
	_vspeed_unset_ip "$1"
	echo "$2" > "$(_vspeed_file "$1")"
}

# Drops a device's voucher speed (session ended, or it paid with coins and
# so moves to the coin-rate tier).
clear_voucher_speed() {
	_vspeed_unset_ip "$1"
	rm -f "$(_vspeed_file "$1")"
}

# Turns whatever's in PENDING_COINS_FILE (one coin amount per line) into
# actual session time + internet access for the given mac, exactly the
# way credit.cgi used to do per-coin before "Done Paying" existed: each
# line gets its own exact-amount tier lookup (not a single lookup on the
# batch total - two separate 5-peso coins should grant two lots of the
# 5-peso tier's minutes, not one lot of whatever tier 10 pesos maps to).
# A no-op if the file is empty/missing. Does NOT touch PENDING_FILE or
# the relay - callers decide whether the claim/coinslot power should be
# released after committing.
commit_pending_coins() {
	target_mac="$1"
	[ -s "$PENDING_COINS_FILE" ] || { rm -f "$PENDING_COINS_FILE"; return; }

	now_ts="$(now)"
	remaining=0
	existing_pesos=0
	session_file="$SESSIONS_DIR/$(sanitize_mac "$target_mac" | tr ':' '-')"
	if [ -f "$session_file" ]; then
		read -r existing_expiry existing_pesos < "$session_file"
		remaining=$(( existing_expiry - now_ts ))
		[ "$remaining" -lt 0 ] && remaining=0
	fi

	added=0
	batch_pesos=0
	while read -r amount; do
		[ -z "$amount" ] && continue
		exact_minutes="$(minutes_for_amount "$amount")"
		if [ "$exact_minutes" -gt 0 ]; then
			added=$(( added + exact_minutes * 60 ))
		else
			added=$(( added + amount * RATE_SECONDS_PER_PESO ))
		fi
		batch_pesos=$(( batch_pesos + amount ))
	done < "$PENDING_COINS_FILE"

	new_total=$(( remaining + added ))
	new_expiry=$(( now_ts + new_total ))
	new_pesos=$(( existing_pesos + batch_pesos ))

	echo "$new_expiry $new_pesos" > "$session_file"
	nft delete element inet pisowifi allow "{ $target_mac }" 2>/dev/null
	nft add element inet pisowifi allow "{ $target_mac timeout ${new_total}s }"
	# Paying with coins moves a speed-voucher session to the coin-rate tier.
	clear_voucher_speed "$target_mac"
	apply_tier "$target_mac" "$existing_pesos" "$new_pesos" "$new_total"

	rm -f "$PENDING_COINS_FILE"
}

# 0/1 - whether a MAC is on the admin's block list.
is_blocked() {
	mac="$(echo "$1" | tr 'A-Z' 'a-z')"
	grep -qxF "$mac" "$BLOCKED_FILE" 2>/dev/null
}

# Immediately terminates a device's current session/internet access - used
# directly by the admin "End Session" action, and by block_mac() below
# (blocking should cut off existing access too, not just prevent future).
end_session() {
	mac="$1"
	session_file="$SESSIONS_DIR/$(sanitize_mac "$mac" | tr ':' '-')"
	if [ -f "$session_file" ]; then
		read -r _ total_pesos < "$session_file"
		set -- $(tier_for_pesos "${total_pesos:-0}")
		tier_amount="$1"
		if [ "$tier_amount" != "0" ]; then
			ip="$(ip_for_mac "$mac")"
			[ -n "$ip" ] && nft delete element inet pisowifi "tier_$tier_amount" "{ $ip }" 2>/dev/null
		fi
		rm -f "$session_file"
	fi
	clear_voucher_speed "$mac"
	nft delete element inet pisowifi allow "{ $mac }" 2>/dev/null

	# Also release them if they happen to be mid-payment right now.
	if [ -f "$PENDING_FILE" ]; then
		read -r pending_mac _ < "$PENDING_FILE"
		[ "$pending_mac" = "$mac" ] && rm -f "$PENDING_FILE" "$RELAY_ACTIVE_FILE" "$PENDING_COINS_FILE"
	fi
}

block_mac() {
	mac="$(echo "$1" | tr 'A-Z' 'a-z')"
	is_blocked "$mac" || echo "$mac" >> "$BLOCKED_FILE"
	nft add element inet pisowifi blocked "{ $mac }" 2>/dev/null
	end_session "$mac"
}

unblock_mac() {
	mac="$(echo "$1" | tr 'A-Z' 'a-z')"
	if [ -f "$BLOCKED_FILE" ]; then
		grep -vxF "$mac" "$BLOCKED_FILE" > "$BLOCKED_FILE.tmp" 2>/dev/null
		mv "$BLOCKED_FILE.tmp" "$BLOCKED_FILE"
	fi
	nft delete element inet pisowifi blocked "{ $mac }" 2>/dev/null
}

# A paused session is forfeited (simply dropped, nothing left to resume)
# if nobody taps Resume within this many seconds of pausing.
PAUSE_MAX_SECS=$(( 30 * 86400 ))

# Simple mutex using atomic mkdir (no flock applet on this BusyBox image).
# Guards every READ-MODIFY-WRITE of PAUSED_SESSIONS_FILE - without this,
# a pause/resume's "read the file, filter it, write it back" sequence
# could race another device's concurrent pause/resume (or, before this
# fix, even a plain status poll's prune) landing its own write in between,
# silently reverting/losing whichever record was written first. Up to
# ~3s of retries - pause/resume are rare, deliberate taps, never a tight
# loop, so real contention here should be essentially nonexistent.
PAUSED_LOCK_DIR="$STATE_DIR/paused_sessions.lock"
with_paused_lock() {
	tries=0
	while ! mkdir "$PAUSED_LOCK_DIR" 2>/dev/null; do
		tries=$(( tries + 1 ))
		[ "$tries" -gt 30 ] && break
		sleep 1
	done
	"$@"
	rc=$?
	rmdir "$PAUSED_LOCK_DIR" 2>/dev/null
	return $rc
}

# Drops any paused-session record older than PAUSE_MAX_SECS. Only ever
# called from inside with_paused_lock (see pause_session/resume_session) -
# never from the read-only paused_read() below, which used to call this
# unguarded on EVERY status poll from EVERY connected device (every 2s,
# system-wide) and could lose a just-written pause/resume record to
# exactly the race with_paused_lock now prevents.
prune_paused_sessions() {
	[ -s "$PAUSED_SESSIONS_FILE" ] || return
	awk -v now="$(now)" -v max="$PAUSE_MAX_SECS" '(now - $4) <= max' "$PAUSED_SESSIONS_FILE" > "$PAUSED_SESSIONS_FILE.tmp"
	mv "$PAUSED_SESSIONS_FILE.tmp" "$PAUSED_SESSIONS_FILE"
}

# Prints "<remaining_secs> <total_pesos> <paused_at>" for a paused mac, or
# "0 0 0" if it has no (unexpired) paused record. Purely read-only - never
# rewrites PAUSED_SESSIONS_FILE (see prune_paused_sessions' comment).
paused_read() {
	mac="$(echo "$1" | tr 'A-Z' 'a-z')"
	awk -v m="$mac" -v now="$(now)" -v max="$PAUSE_MAX_SECS" '
		$1 == m && (now - $4) <= max { print $2, $3, $4; found = 1 }
		END { if (!found) print "0 0 0" }
	' "$PAUSED_SESSIONS_FILE" 2>/dev/null
}

_pause_session_locked() {
	mac="$1"
	session_file="$SESSIONS_DIR/$(sanitize_mac "$mac" | tr ':' '-')"
	[ -f "$session_file" ] || return 1
	read -r expiry total_pesos < "$session_file"
	remaining=$(( expiry - $(now) ))
	if [ "$remaining" -le 0 ]; then
		rm -f "$session_file"
		return 1
	fi

	set -- $(tier_for_pesos "${total_pesos:-0}")
	tier_amount="$1"
	if [ "$tier_amount" != "0" ]; then
		ip="$(ip_for_mac "$mac")"
		[ -n "$ip" ] && nft delete element inet pisowifi "tier_$tier_amount" "{ $ip }" 2>/dev/null
	fi
	# Keeps the voucher-speed record, so resume (apply_tier) restores it.
	_vspeed_unset_ip "$mac"
	nft delete element inet pisowifi allow "{ $mac }" 2>/dev/null
	rm -f "$session_file"

	prune_paused_sessions
	grep -v "^$mac " "$PAUSED_SESSIONS_FILE" > "$PAUSED_SESSIONS_FILE.tmp" 2>/dev/null
	mv "$PAUSED_SESSIONS_FILE.tmp" "$PAUSED_SESSIONS_FILE"
	echo "$mac $remaining ${total_pesos:-0} $(now)" >> "$PAUSED_SESSIONS_FILE"
	return 0
}

# Stops a device's active session from consuming any more time - and cuts
# its internet access right now, same as end_session - but, unlike
# end_session, remembers exactly how much time was left (keyed by MAC) so
# resume_session() can pick back up from there instead of from zero.
# Forfeited if nobody resumes within PAUSE_MAX_SECS. Returns 1 (no-op) if
# this mac has no active session with time left to pause.
pause_session() {
	mac="$(echo "$1" | tr 'A-Z' 'a-z')"
	[ -z "$mac" ] && return 1
	with_paused_lock _pause_session_locked "$mac"
}

_resume_session_locked() {
	mac="$1"
	set -- $(paused_read "$mac")
	remaining="$1"; total_pesos="$2"
	[ "$remaining" -le 0 ] && return 1

	new_expiry=$(( $(now) + remaining ))
	session_file="$SESSIONS_DIR/$(sanitize_mac "$mac" | tr ':' '-')"
	echo "$new_expiry $total_pesos" > "$session_file"
	nft add element inet pisowifi allow "{ $mac timeout ${remaining}s }"
	# old_pesos=0: this mac isn't in any tier set right now (pause_session
	# removed it), so there's nothing to delete it from - only the add half
	# of apply_tier actually runs.
	apply_tier "$mac" 0 "$total_pesos" "$remaining"

	grep -v "^$mac " "$PAUSED_SESSIONS_FILE" > "$PAUSED_SESSIONS_FILE.tmp" 2>/dev/null
	mv "$PAUSED_SESSIONS_FILE.tmp" "$PAUSED_SESSIONS_FILE"
	return 0
}

# Restores a paused session exactly where it left off - a fresh session
# file and allow-set membership for just the remaining seconds, re-admitted
# to whichever speed tier its total pesos-paid total maps to. Returns 1
# (no-op) if there's no unexpired paused record for this mac.
resume_session() {
	mac="$(echo "$1" | tr 'A-Z' 'a-z')"
	[ -z "$mac" ] && return 1
	with_paused_lock _resume_session_locked "$mac"
}

# Resolve a client IP to its MAC via the kernel neighbour table.
mac_for_ip() {
	ip="$1"
	mac="$(ip neigh show dev "$LAN_IFACE" 2>/dev/null | awk -v ip="$ip" '$1==ip && $0 ~ /lladdr/ {for(i=1;i<=NF;i++) if($i=="lladdr") print $(i+1)}')"
	if [ -z "$mac" ]; then
		# A client that's gone idle (tab closed, screen locked, WiFi
		# power-save) can fall out of the neighbour table entirely, making
		# an active session look "Disconnected" even though its session
		# file is still ticking down untouched. Force a fresh ARP
		# resolution before giving up, same as the ESP32 reachability check.
		ping -c1 -W1 -q "$ip" >/dev/null 2>&1
		mac="$(ip neigh show dev "$LAN_IFACE" 2>/dev/null | awk -v ip="$ip" '$1==ip && $0 ~ /lladdr/ {for(i=1;i<=NF;i++) if($i=="lladdr") print $(i+1)}')"
	fi
	echo "$mac"
}

resolve_wan_iface() {
	w="$(uci -q get pisowifi.settings.wan_ifname_override)"
	[ -z "$w" ] && w="$(uci -q get network.wan.device)"
	[ -z "$w" ] && w="$(ip route show default | awk '{print $5; exit}')"
	echo "$w"
}

LAN_IFACE="$(uci -q get pisowifi.settings.lan_ifname_override)"
[ -z "$LAN_IFACE" ] && LAN_IFACE="br-lan"

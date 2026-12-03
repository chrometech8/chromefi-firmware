#!/bin/sh
# Sourced by every cgi-bin script. Provides query-string parsing and a
# JSON response header. CGI scripts run under uhttpd, which sets
# QUERY_STRING / REMOTE_ADDR in the environment per the CGI spec.

. /etc/pisowifi/config.sh
# One clock reading per request - see now() in config.sh.
NOW_PINNED="$(date +%s)"
. /etc/pisowifi/license.sh

# qs_get <name> -> prints the value of QUERY_STRING param <name>.
# Params used by this project (mac, amount, secret) never need characters
# outside [A-Za-z0-9:_-], so this intentionally skips full percent-decoding.
# Shell only: helper programs cost ~10 ms each on this CPU, per request.
# set -f: the split words come from the client; they must not glob files.
qs_get() {
	_qs_ifs="$IFS"; IFS='&'; set -f
	for _qs in $QUERY_STRING; do
		case "$_qs" in "$1="*)
			IFS="$_qs_ifs"; set +f
			echo "${_qs#*=}"
			return 0
			;;
		esac
	done
	IFS="$_qs_ifs"; set +f
}

json_header() {
	printf 'Content-Type: application/json\r\n\r\n'
}

sanitize_mac() {
	case "$1" in
		*[!a-f0-9:]*) echo "$1" | tr 'A-Z' 'a-z' | tr -cd 'a-f0-9:' ;;
		*) echo "$1" ;; # already clean (what mac_for_ip gives): no tr
	esac
}

# 0 (true) if a shared secret is too weak to protect the coin endpoints:
# shorter than 16 chars, or exactly 12 hex digits - the ESP32's own MAC with
# colons stripped, which older Flasher builds used as the secret. A MAC
# can be read off the network, and anyone who has it can forge coins via
# /cgi-bin/credit. The current Flasher generates a random 24-char secret.
secret_is_weak() {
	[ "${#1}" -lt 16 ] && return 0
	case "$1" in
		[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]) return 0 ;;
	esac
	return 1
}

# Written by esp32-poll/credit on every successfully-authenticated request
# (shared secret match) - tmpfs (STATE_DIR), not flash, since this gets
# written roughly every 2s. The one signal cgi-bin/status's coinslot_online
# actually uses (see esp32_seen_recently below).
ESP32_LAST_SEEN_FILE="$STATE_DIR/esp32_last_seen"

# Call once from any endpoint the ESP32 itself has just authenticated to
# with the shared secret (esp32-poll, credit) - records that it's alive
# right now, and self-heals the stored Reserved IP if DHCP actually gave
# it a different address than whatever's configured there. A DHCP
# reservation created for a MAC that already holds an active lease at a
# different IP does NOT take effect until that lease is renewed
# (typically only on reboot/reconnect) - previously this meant a fully
# powered-on, correctly-paired ESP32 polling every ~2s could still get
# rejected (and show "offline") indefinitely, until someone power-cycled
# it so it re-DHCPed onto the reserved address. The shared secret is this
# project's own real authentication for these endpoints (see each one's
# own header comment); the configured IP is now just a best-effort hint
# kept in sync FROM that authenticated traffic, never a hard gate on it.
# Commits (a flash write) only on an actual change, not every poll.
esp32_mark_seen() {
	now > "$ESP32_LAST_SEEN_FILE"
	[ "$REMOTE_ADDR" = "$ESP32_IP" ] && return
	uci set pisowifi.settings.esp32_ip="$REMOTE_ADDR"
	uci commit pisowifi
}

# 0/1 - whether an authenticated ESP32 request has landed within the last
# few poll intervals. It polls every ~2s; a 10s window tolerates a couple
# of missed/slow polls without flapping "online" on every minor hiccup.
esp32_seen_recently() {
	[ -f "$ESP32_LAST_SEEN_FILE" ] || { echo 0; return; }
	read -r last < "$ESP32_LAST_SEEN_FILE"
	if [ "$(( $(now) - last ))" -le 10 ]; then echo 1; else echo 0; fi
}

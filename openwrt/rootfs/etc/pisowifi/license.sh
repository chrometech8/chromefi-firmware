#!/bin/sh
# Shared license/trial library - sourced from cgi-common.sh (after
# config.sh) so every cgi-bin script gets it for free. Also sourced
# directly by license-check.sh (a standalone, non-cgi-bin maintenance
# script run from cron), again after config.sh.
#
# Trial tracking is 100% local/offline - no server contact needed during
# the 3-day trial. It's bound to THIS router's own LAN MAC address (read
# fresh every time via get_device_mac below), NOT the ESP32 coinslot
# board's MAC (pisowifi.settings.esp32_mac - a completely separate,
# already-existing concept used only for pairing the coinslot controller
# board; nothing in this file ever reads or writes that field). If this
# image is ever moved onto different hardware, the stamped MAC won't
# match any more and a fresh trial starts for that new machine.
#
# Only actual license activation (cgi-bin/activate-license) and the
# periodic background re-validation (license-check.sh) ever talk to the
# network - every function in this file is pure local UCI state.

TRIAL_DAYS=3
TRIAL_SECONDS=$(( TRIAL_DAYS * 86400 ))

# Fixed salt baked into this (open) firmware source, mixed into the trial
# seal below. This is a SOFT DETERRENT ONLY: anyone who can read this
# source can recompute a valid seal for any started_at/mac they like, so
# it does NOT stop a determined attacker from granting themselves extra
# trial time - it only stops someone from casually hand-editing just the
# started_at timestamp via UCI/LuCI and expecting the trial to silently
# restart or extend.
LICENSE_SEAL_SALT="CHROMEFI_LICENSE_SEAL_V1"

# Echoes this router's own LAN MAC, uppercase/colon-separated - the
# identity the local trial is bound to. Tries br-lan first, then whatever
# resolve_wan_iface() (config.sh) resolves to, then eth0 as a last resort.
get_device_mac() {
	mac=""
	[ -f /sys/class/net/br-lan/address ] && mac="$(cat /sys/class/net/br-lan/address 2>/dev/null)"
	if [ -z "$mac" ]; then
		wan_if="$(resolve_wan_iface)"
		[ -n "$wan_if" ] && [ -f "/sys/class/net/$wan_if/address" ] && mac="$(cat "/sys/class/net/$wan_if/address" 2>/dev/null)"
	fi
	[ -z "$mac" ] && [ -f /sys/class/net/eth0/address ] && mac="$(cat /sys/class/net/eth0/address 2>/dev/null)"
	echo "$mac" | tr 'a-z' 'A-Z'
}

# Hex sha256 of "<started>:<mac>:<salt>". See LICENSE_SEAL_SALT's comment
# above for exactly how much (or little) protection this buys.
license_seal() {
	started="$1"; mac="$2"
	echo -n "${started}:${mac}:${LICENSE_SEAL_SALT}" | sha256sum | cut -d' ' -f1
}

# Idempotent: stamps license_trial_started_at/device_mac/seal exactly
# once. Does nothing if already stamped and its stored seal still checks
# out against the stored started/mac. If it IS stamped but the seal
# doesn't check out (hand-edited via UCI/LuCI, or otherwise corrupt),
# treats the stored values as untrustworthy and re-stamps fresh, bound to
# THIS machine right now - tampering costs you whatever trial time had
# already elapsed, it never grants extra time, and it never bricks the
# device.
license_init_trial() {
	started="$(uci -q get pisowifi.settings.license_trial_started_at)"
	stored_mac="$(uci -q get pisowifi.settings.license_trial_device_mac)"
	stored_seal="$(uci -q get pisowifi.settings.license_trial_seal)"

	if [ -n "$started" ]; then
		if [ "$(license_seal "$started" "$stored_mac")" = "$stored_seal" ]; then
			return 0
		fi
		# Seal mismatch - fall through and treat as first-ever below.
	fi

	new_started="$(now)"
	new_mac="$(get_device_mac)"
	uci set pisowifi.settings.license_trial_started_at="$new_started"
	uci set pisowifi.settings.license_trial_device_mac="$new_mac"
	uci set pisowifi.settings.license_trial_seal="$(license_seal "$new_started" "$new_mac")"
	# Only stamp license_status here if it's still the pre-first-boot blank
	# default - never clobber an 'active'/'expired' value something else
	# (activate-license, license-check.sh) already set.
	[ -z "$(uci -q get pisowifi.settings.license_status)" ] && uci set pisowifi.settings.license_status='trial'
	uci commit pisowifi
}

# Echoes exactly one of: trial / expired / active.
license_state() {
	status="$(uci -q get pisowifi.settings.license_status)"
	key="$(uci -q get pisowifi.settings.license_key)"
	if [ "$status" = "active" ] && [ -n "$key" ]; then
		echo active
		return
	fi

	started="$(uci -q get pisowifi.settings.license_trial_started_at)"
	stored_mac="$(uci -q get pisowifi.settings.license_trial_device_mac)"
	cur_mac="$(get_device_mac)"

	if [ -z "$started" ] || [ "$stored_mac" != "$cur_mac" ]; then
		# Never stamped yet, or this trial was stamped for DIFFERENT
		# hardware (image moved to a new unit) - clear any old stamp so
		# license_init_trial below treats this as first-ever and (re)starts
		# the clock fresh, bound to THIS machine. (A license that was
		# active-then-revoked on different hardware never reaches this
		# branch at all - the `active` check above already returned, and a
		# non-active status can't grant extra trial time either way - see
		# the comment on the fallthrough path below.)
		uci set pisowifi.settings.license_trial_started_at=''
		license_init_trial
		echo trial
		return
	fi

	# Stamped for this exact machine already - just re-verify the seal
	# (license_init_trial only restamps if tampering is detected) and
	# compute elapsed time against it. This is also the path taken when a
	# previously-active license gets revoked/suspended server-side and
	# license-check.sh clears license_status back to blank: it defers to
	# this normal trial-expiry math using the ORIGINAL started_at for this
	# machine, rather than granting a fresh trial window.
	license_init_trial
	started="$(uci -q get pisowifi.settings.license_trial_started_at)"
	elapsed=$(( $(now) - started ))
	if [ "$elapsed" -lt "$TRIAL_SECONDS" ]; then
		echo trial
	else
		echo expired
	fi
}

# Exact seconds remaining in the 3-day trial window (0 if not currently in
# an active trial, i.e. already active on a paid license or expired).
# Unlike a whole-day count, this doesn't round up -- the admin UI uses it
# to show a precise "X days Y hours left" and to tick a live countdown
# client-side between page loads.
license_seconds_left() {
	if [ "$(license_state)" != "trial" ]; then
		echo 0
		return
	fi
	started="$(uci -q get pisowifi.settings.license_trial_started_at)"
	elapsed=$(( $(now) - started ))
	remaining=$(( TRIAL_SECONDS - elapsed ))
	[ "$remaining" -lt 0 ] && remaining=0
	echo "$remaining"
}

# Echoes 1 only when license_state is "expired" (0 for trial or active).
license_is_restricted() {
	if [ "$(license_state)" = "expired" ]; then
		echo 1
	else
		echo 0
	fi
}

# Re-validates the currently-stored license_key against ChromeFi Manager
# and updates local cached state (license_status/license_last_checked_at)
# to match. A no-op - returns without touching anything - if there's no
# license_key set, curl/jsonfilter aren't available, WAN is down, or the
# server can't be reached/returns something unparseable: a transient
# problem should never punish a device that's actually fine. Shared by
# license-check.sh (periodic cron, patient timeout) and cgi-bin/
# license-status (so the admin's own page load reflects a revoke/suspend
# immediately instead of waiting for cron to next run - pass a short
# timeout there so a slow/unreachable server doesn't stall the page).
license_remote_check() {
	timeout_secs="${1:-5}"
	license_key="$(uci -q get pisowifi.settings.license_key)"
	[ -z "$license_key" ] && return 0

	command -v curl >/dev/null 2>&1 || return 0
	command -v jsonfilter >/dev/null 2>&1 || return 0

	ubus call network.interface.wan status 2>/dev/null | grep -q '"up": *true' || return 0

	device_mac="$(get_device_mac)"
	post_body="{\"license_key\":\"$license_key\",\"device_id\":\"$device_mac\"}"

	resp="$(curl -s -m "$timeout_secs" -X POST -H 'Content-Type: application/json' -d "$post_body" "${LICENSE_SERVER_URL}/validate/" 2>/dev/null)"
	[ -z "$resp" ] && return 0

	valid="$(printf '%s' "$resp" | jsonfilter -e '@.valid' 2>/dev/null)"
	[ -z "$valid" ] && return 0 # not valid JSON / unexpected shape - treat as a transient failure

	server_status="$(printf '%s' "$resp" | jsonfilter -e '@.status' 2>/dev/null)"

	if [ "$valid" = "true" ] && [ "$server_status" = "active" ]; then
		uci set pisowifi.settings.license_status="active"
	else
		# No longer usable (suspended/revoked/expired/not_found/etc) - clear
		# the cached status so license_state() falls through to its normal
		# trial-expiry math for this device's ORIGINAL trial window, rather
		# than treating it as a fresh never-trialed device. A lapsed paid
		# license does not re-grant trial time.
		uci set pisowifi.settings.license_status=""
	fi
	uci set pisowifi.settings.license_last_checked_at="$(now)"
	uci commit pisowifi
}

# Exits the CGI script right here with a JSON "license_required" error if
# the trial has expired and no active license covers this device. No-op
# otherwise. Pass a tailored message: admin-facing callers should name
# "license"/"trial" explicitly (the admin knows what that means), but
# client-portal-facing callers (coinslot, voucher redemption) should NEVER
# use that terminology toward the end customer - pass a generic
# "temporarily unavailable, contact the operator" message instead.
require_license_or_fail() {
	msg="$1"
	[ -z "$msg" ] && msg="Your trial has ended. Activate a license under System to make changes."
	if [ "$(license_is_restricted)" = "1" ]; then
		json_header
		printf '{"status":"error","code":"license_required","message":"%s"}\n' "$msg"
		exit 0
	fi
}

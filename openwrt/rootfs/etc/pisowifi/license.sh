#!/bin/sh
# Shared license/trial library - sourced from cgi-common.sh (after
# config.sh) so every cgi-bin script gets it for free. Also sourced
# directly by license-check.sh (a standalone, non-cgi-bin maintenance
# script run from cron), again after config.sh.
#
# Trial tracking works fully offline - a brand-new device with no WAN
# access yet still gets its 3-day window starting right now, no server
# contact required. It's bound to THIS router's own LAN MAC address (read
# fresh every time via get_device_mac below), NOT the ESP32 coinslot
# board's MAC (pisowifi.settings.esp32_mac - a completely separate,
# already-existing concept used only for pairing the coinslot controller
# board; nothing in this file ever reads or writes that field). If this
# image is ever moved onto different hardware, the stamped MAC won't
# match any more and a fresh trial starts for that new machine.
#
# Whenever WAN IS available, though, a device also registers/reconciles
# its trial start with ChromeFi Manager (license_sync_trial_with_server),
# keyed by this same hardware MAC. That's what keeps a factory-reset-
# style reflash (which wipes this device's own local stamp, unlike a
# plain in-place sysupgrade) from granting a fresh trial window for a
# device that's already used one: the server remembers the earliest
# start it's ever seen for that MAC even after the local copy is gone.
#
# Only actual license activation (cgi-bin/activate-license) and the
# periodic background re-validation (license-check.sh) ever talk to the
# network - every function in this file is pure local UCI state.

TRIAL_DAYS=3
TRIAL_SECONDS=$(( TRIAL_DAYS * 86400 ))

# An activated license is only trusted this long without hearing back from
# ChromeFi Manager (license_last_checked_at, set by every answer to a
# check, good or bad). Otherwise a router that can't - or is kept from -
# reaching the Manager would stay licensed forever, even after its key was
# released and activated on another machine. Past it the state is
# "unverified": restricted like an expired trial, and it clears by itself
# within minutes of the Manager answering again (heartbeat.sh runs the
# check, as does opening the System page).
LICENSE_OFFLINE_DAYS=7
LICENSE_OFFLINE_SECONDS=$(( LICENSE_OFFLINE_DAYS * 86400 ))

# license_unverified: true when the active license has gone
# LICENSE_OFFLINE_DAYS without an answer from the Manager. A clock behind
# the last check (just booted, not set yet) never counts against it. A
# router activated before this check existed, with no check on record,
# starts counting from now rather than from 1970.
license_unverified() {
	cfg_read _lu_checked license_last_checked_at
	case "$_lu_checked" in ''|*[!0-9]*)
		_lu_checked="$(now)"
		cfg_dirty; uci set pisowifi.settings.license_last_checked_at="$_lu_checked"
		uci commit pisowifi
		;;
	esac
	[ $(( $(now) - _lu_checked )) -gt "$LICENSE_OFFLINE_SECONDS" ]
}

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

# Echoes the running ChromeFi firmware version (/etc/chromefi-version,
# stamped at image build), reduced to version-label characters so it can go
# straight into a JSON body. Sent with every license/trial check-in so
# ChromeFi Manager can show owners and admins which machines need updating.
get_firmware_version() {
	v=""
	[ -r /etc/chromefi-version ] && read -r v < /etc/chromefi-version
	printf '%s' "$v" | tr -cd 'A-Za-z0-9._+-' | cut -c1-50
}

# Hex sha256 of "<started>:<mac>:<salt>". See LICENSE_SEAL_SALT's comment
# above for exactly how much (or little) protection this buys.
license_seal() {
	started="$1"; mac="$2"
	echo -n "${started}:${mac}:${LICENSE_SEAL_SALT}" | sha256sum | cut -d' ' -f1
}

# Best-effort: asks ChromeFi Manager whether THIS device_mac already has a
# known trial start on file, and reports `candidate_started` so the server
# can register it if not. Echoes whichever of the two is earlier (the
# server never moves a device's trial LATER - see licenses.services.
# record_device_trial_seen on that side) and sets
# license_trial_synced='1' on any successful response, so
# license_resync_trial_if_needed below stops retrying once this has
# actually been confirmed once. A no-op that just echoes
# `candidate_started` back unchanged if curl/jsonfilter are missing, WAN
# is down, or the server can't be reached - this must never block or slow
# down a fresh device's first boot just because it has no internet yet.
license_sync_trial_with_server() {
	mac="$1"; candidate_started="$2"

	command -v curl >/dev/null 2>&1 || { echo "$candidate_started"; return; }
	command -v jsonfilter >/dev/null 2>&1 || { echo "$candidate_started"; return; }
	wan_is_up || {
		echo "$candidate_started"
		return
	}

	_lst_version="$(get_firmware_version)"
	post_body="{\"device_id\":\"$mac\",\"started_at\":$candidate_started,\"firmware_version\":\"$_lst_version\",\"device_model\":\"$(chromefi_device_model)\"}"
	resp="$(curl -s -m 5 -X POST -H 'Content-Type: application/json' -d "$post_body" "${LICENSE_SERVER_URL}/trial-seen/" 2>/dev/null)"
	if [ -z "$resp" ]; then
		echo "$candidate_started"
		return
	fi

	server_started="$(printf '%s' "$resp" | jsonfilter -e '@.started_at' 2>/dev/null)"
	case "$server_started" in
		''|*[!0-9]*)
			# Not valid JSON / unexpected shape - treat as a transient
			# failure, same as license_remote_check does.
			echo "$candidate_started"
			return
			;;
	esac

	cfg_dirty; uci set pisowifi.settings.license_trial_synced='1'
	uci set pisowifi.settings.license_trial_synced_version="$_lst_version"
	uci commit pisowifi
	echo "$server_started"
}

# Idempotent: stamps license_trial_started_at/device_mac/seal exactly
# once. Does nothing if already stamped and its stored seal still checks
# out against the stored started/mac. If it IS stamped but the seal
# doesn't check out (hand-edited via UCI/LuCI, or otherwise corrupt),
# treats the stored values as untrustworthy and re-stamps fresh, bound to
# THIS machine right now - tampering costs you whatever trial time had
# already elapsed, it never grants extra time, and it never bricks the
# device.
#
# A factory-reset-style reflash (not a plain in-place sysupgrade, which
# already keeps /etc/config/* on its own) wipes this same local stamp,
# which would otherwise make this branch treat a device that already
# fully used its trial as brand-new. license_sync_trial_with_server
# closes that: if ChromeFi Manager already has an earlier record for
# this exact device_mac (hardware, unchanged by any reflash), that
# earlier timestamp is what actually gets stamped here instead of "now" -
# only a device with no WAN access at this exact moment falls back to
# "now", and license_resync_trial_if_needed retries that correction
# later once it does have one.
license_init_trial() {
	cfg_read started license_trial_started_at
	cfg_read stored_mac license_trial_device_mac
	cfg_read stored_seal license_trial_seal

	if [ -n "$started" ]; then
		if [ "$(license_seal "$started" "$stored_mac")" = "$stored_seal" ]; then
			return 0
		fi
		# Seal mismatch - fall through and treat as first-ever below.
	fi

	new_mac="$(get_device_mac)"
	new_started="$(license_sync_trial_with_server "$new_mac" "$(now)")"
	cfg_dirty; uci set pisowifi.settings.license_trial_started_at="$new_started"
	cfg_dirty; uci set pisowifi.settings.license_trial_device_mac="$new_mac"
	cfg_dirty; uci set pisowifi.settings.license_trial_seal="$(license_seal "$new_started" "$new_mac")"
	# Only stamp license_status here if it's still the pre-first-boot blank
	# default - never clobber an 'active'/'expired' value something else
	# (activate-license, license-check.sh) already set.
	cfg_read _lt_status license_status
	[ -z "$_lt_status" ] && uci set pisowifi.settings.license_status='trial'
	uci commit pisowifi
}

# Retries license_sync_trial_with_server for a device that stamped its
# trial while WAN was down (so license_init_trial's own attempt, above,
# had nothing to sync with) - called from license-check.sh's existing 6h
# cron, not from any cgi-bin request path, since this is the only place
# that needs to retry at all. No-op once license_trial_synced is already
# '1' for the firmware version running now; cheap enough to just check every run rather than tracking its own
# separate schedule.
license_resync_trial_if_needed() {
	cfg_read _lt_synced license_trial_synced
	cfg_read _lt_synced_version license_trial_synced_version
	# Once more after each firmware update, so ChromeFi Manager's Trial page
	# shows the version the router runs now, not the one its trial began on.
	[ "$_lt_synced" = "1" ] && [ "$_lt_synced_version" = "$(get_firmware_version)" ] && return

	cfg_read started license_trial_started_at
	[ -z "$started" ] && return
	cfg_read mac license_trial_device_mac

	synced_started="$(license_sync_trial_with_server "$mac" "$started")"
	if [ "$synced_started" != "$started" ]; then
		cfg_dirty; uci set pisowifi.settings.license_trial_started_at="$synced_started"
		cfg_dirty; uci set pisowifi.settings.license_trial_seal="$(license_seal "$synced_started" "$mac")"
		uci commit pisowifi
	fi
}

# Echoes exactly one of: trial / expired / active / unverified (active, but
# not confirmed with ChromeFi Manager for LICENSE_OFFLINE_DAYS).
license_state() {
	cfg_read status license_status
	cfg_read key license_key
	if [ "$status" = "active" ] && [ -n "$key" ]; then
		if license_unverified; then
			echo unverified
		else
			echo active
		fi
		return
	fi

	cfg_read started license_trial_started_at
	cfg_read stored_mac license_trial_device_mac
	cur_mac="$(get_device_mac)"

	if [ -z "$started" ] || [ "$stored_mac" != "$cur_mac" ]; then
		# Never stamped yet, or this trial was stamped for DIFFERENT
		# hardware (image moved to a new unit) - clear any old stamp so
		# license_init_trial below treats this as first-ever and (re)starts
		# the clock, bound to THIS machine. (A license that was
		# active-then-revoked on different hardware never reaches this
		# branch at all - the `active` check above already returned, and a
		# non-active status can't grant extra trial time either way - see
		# the comment on the fallthrough path below.)
		#
		# Does NOT assume "trial" outright here - falls through to the
		# same elapsed-time check below instead. license_init_trial can
		# stamp a PAST timestamp in this exact branch (a factory-reset
		# -style reflash that license_sync_trial_with_server managed to
		# correct against ChromeFi Manager's own record for this device's
		# hardware MAC): that device needs to come back as "expired"
		# immediately, not get a fresh trial window just because its own
		# local stamp was wiped.
		cfg_dirty; uci set pisowifi.settings.license_trial_started_at=''
	fi

	# Stamped for this exact machine already - just re-verify the seal
	# (license_init_trial only restamps if tampering is detected) and
	# compute elapsed time against it. This is also the path taken when a
	# previously-active license gets revoked/suspended server-side and
	# license-check.sh clears license_status back to blank: it defers to
	# this normal trial-expiry math using the ORIGINAL started_at for this
	# machine, rather than granting a fresh trial window.
	license_init_trial
	cfg_read started license_trial_started_at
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
	cfg_read started license_trial_started_at
	elapsed=$(( $(now) - started ))
	remaining=$(( TRIAL_SECONDS - elapsed ))
	[ "$remaining" -lt 0 ] && remaining=0
	echo "$remaining"
}

# Echoes 1 when license_state is "expired" or "unverified" (0 for trial or
# active).
license_is_restricted() {
	case "$(license_state)" in
		expired|unverified) echo 1 ;;
		*) echo 0 ;;
	esac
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
	cfg_read license_key license_key
	[ -z "$license_key" ] && return 0

	command -v curl >/dev/null 2>&1 || return 0
	command -v jsonfilter >/dev/null 2>&1 || return 0

	wan_is_up || return 0

	device_mac="$(get_device_mac)"
	post_body="{\"license_key\":\"$license_key\",\"device_id\":\"$device_mac\",\"firmware_version\":\"$(get_firmware_version)\",\"device_model\":\"$(chromefi_device_model)\"}"

	resp="$(curl -s -m "$timeout_secs" -X POST -H 'Content-Type: application/json' -d "$post_body" "${LICENSE_SERVER_URL}/validate/" 2>/dev/null)"
	[ -z "$resp" ] && return 0

	valid="$(printf '%s' "$resp" | jsonfilter -e '@.valid' 2>/dev/null)"
	[ -z "$valid" ] && return 0 # not valid JSON / unexpected shape - treat as a transient failure

	server_status="$(printf '%s' "$resp" | jsonfilter -e '@.status' 2>/dev/null)"

	if [ "$valid" = "true" ] && [ "$server_status" = "active" ]; then
		cfg_dirty; uci set pisowifi.settings.license_status="active"
	else
		# No longer usable (suspended/revoked/expired/not_found/etc) - clear
		# the cached status so license_state() falls through to its normal
		# trial-expiry math for this device's ORIGINAL trial window, rather
		# than treating it as a fresh never-trialed device. A lapsed paid
		# license does not re-grant trial time.
		cfg_dirty; uci set pisowifi.settings.license_status=""
	fi
	cfg_dirty; uci set pisowifi.settings.license_last_checked_at="$(now)"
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
		# The admin-facing message is about the trial; an unverified
		# license needs the internet, not a new key. (The client-facing
		# one stays generic either way.)
		case "$msg" in *trial*)
			[ "$(license_state)" = "unverified" ] &&
				msg="This router hasn't been able to confirm its license with ChromeFi Manager for $LICENSE_OFFLINE_DAYS days. Connect it to the internet: it unlocks within a few minutes."
			;;
		esac
		json_header
		printf '{"status":"error","code":"license_required","message":"%s"}\n' "$msg"
		exit 0
	fi
}

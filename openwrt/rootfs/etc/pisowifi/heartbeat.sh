#!/bin/sh
# Every 2 minutes from cron (/etc/uci-defaults/99-chromefi-heartbeat-cron):
# tells ChromeFi Manager this router is alive, with a short status report
# (device-status.sh: uptime, load, memory, WAN, clients...), and carries
# out what the manager asks back. Today that's only "update to the latest
# firmware", sent when the owner or an admin presses "Update now" - and
# the machine's alias, both ways (alias_sync below). It also hands over
# copies the Manager keeps on the machine's record: the admin page password
# after a change, and the ESP32 coinslot's shared secret until confirmed.
#
# Only for an activated router: its license key + MAC pair is what
# authenticates it, the same as license-check.sh. The update runs the
# admin page's own path (firmware-update.sh), which downloads the image
# from the fixed FIRMWARE_UPDATE_CHECK_URL; the manager's answer only says
# "update", never where from.
#
#   heartbeat.sh          cron: waits a per-router offset first
#   heartbeat.sh --now    send right away (testing, and the boot hook)
#
# Exits non-zero when it couldn't reach the manager (no connection, or no
# answer), so the boot hook knows to try again.

. /etc/pisowifi/cgi-common.sh
. /etc/pisowifi/device-status.sh
. /etc/pisowifi/firmware-update.sh
# cgi-common.sh pins the clock for one CGI request; this script can sleep
# first, so read the real time (the coinslot check compares against it).
NOW_PINNED=""

# Kept in DATA_DIR, which survives a firmware update (sysupgrade.conf).
HEARTBEAT_ERROR_FILE="$DATA_DIR/heartbeat_update_error"
HEARTBEAT_FLASHED_FILE="$DATA_DIR/heartbeat_update_flashed"

# A clock months off (after a reset, on an ISP that blocks NTP) breaks
# every HTTPS call - this one, and trial/license checks for routers not
# activated yet - so fix it first, whatever comes next.
wan_is_up && clock_from_manager

cfg_read license_key license_key
[ -z "$license_key" ] && exit 0
command -v curl >/dev/null 2>&1 || exit 0
command -v jsonfilter >/dev/null 2>&1 || exit 0

device_mac="$(get_device_mac)"

# Spread the fleet over the 2-minute window instead of every router
# calling at the same second: a fixed 0-59 s offset from this router's MAC.
if [ "$1" != "--now" ]; then
	_hb_octet="${device_mac##*:}"
	case "$_hb_octet" in [0-9A-F][0-9A-F]) sleep $(( $(printf '%d' "0x$_hb_octet") % 60 )) ;; esac
fi

# One at a time: a firmware download can outlast the cron interval.
exec 9>"$STATE_DIR/heartbeat.lock"
flock -n 9 || exit 0

wan_is_up || exit 1

# The machine's alias goes both ways. Renamed here (System page,
# machine-alias): machine_alias_dirty=1 and the next heartbeat carries it.
# Renamed in ChromeFi Manager: every answer carries the Manager's alias,
# and the router takes it unless it has a rename of its own still unsent.
# A rename made while a heartbeat is out wins over that heartbeat's answer:
# the flag is read again after it, and stays set until the Manager echoes
# this router's own value.
alias_sync() {
	[ "$(printf '%s' "$1" | jsonfilter -t '@.alias' 2>/dev/null)" = "string" ] || return 0
	_as_remote="$(alias_clean "$(printf '%s' "$1" | jsonfilter -e '@.alias')")"
	alias_fits "$_as_remote" || return 0
	_as_local="$(uci -q get pisowifi.settings.machine_alias)"
	if [ "$(uci -q get pisowifi.settings.machine_alias_dirty)" = "1" ]; then
		[ "$_as_remote" = "$_as_local" ] || return 0
		uci set pisowifi.settings.machine_alias_dirty='0'
	else
		[ "$_as_remote" = "$_as_local" ] && return 0
		uci set pisowifi.settings.machine_alias="$_as_remote"
		logger -t chromefi-heartbeat "machine renamed in ChromeFi Manager"
	fi
	uci commit pisowifi
}

# The admin page password to hand to ChromeFi Manager, if any (it keeps a
# copy for an owner who forgets it): the one set on the Settings page and
# not yet confirmed (ADMIN_PW_REPORT_FILE), or else the factory default
# while it's still in use and not reported yet. Prints nothing otherwise,
# and for one the Manager would refuse - which would fail the whole
# heartbeat: over 128 bytes, or with control characters.
admin_password_to_report() {
	if [ -s "$ADMIN_PW_REPORT_FILE" ]; then
		_apr="$(cat "$ADMIN_PW_REPORT_FILE")"
	elif [ ! -e "$ADMIN_PW_DEFAULT_REPORTED" ] &&
		[ "$(uci -q get pisowifi.settings.admin_password_hash)" = "$DEFAULT_ADMIN_PASSWORD_HASH" ]; then
		_apr="$DEFAULT_ADMIN_PASSWORD"
	else
		return 0
	fi
	[ "${#_apr}" -le 128 ] || return 0
	[ "$(printf '%s' "$_apr" | tr -d '\000-\037\177')" = "$_apr" ] || return 0
	printf '%s' "$_apr"
}

# After the Manager confirmed it saved the password sent: drop the pending
# copy (unless it was changed again meanwhile), or mark the default done.
admin_password_reported() {
	if [ -s "$ADMIN_PW_REPORT_FILE" ]; then
		[ "$(cat "$ADMIN_PW_REPORT_FILE")" = "$1" ] && rm -f "$ADMIN_PW_REPORT_FILE"
	elif [ "$1" = "$DEFAULT_ADMIN_PASSWORD" ]; then
		: > "$ADMIN_PW_DEFAULT_REPORTED"
	fi
}

# The ESP32 coinslot shared secret, for ChromeFi Manager's copy on this
# machine's record: printed when it differs from the one the Manager last
# confirmed (SHARED_SECRET_REPORTED), nothing otherwise. Only the characters
# save-settings allows, so it can go into the JSON body as it is.
shared_secret_mark() {
	printf '%s' "$license_key:$device_mac:$1" | sha256sum | awk '{print $1}'
}

shared_secret_to_report() {
	_ssr="$(uci -q get pisowifi.settings.shared_secret)"
	[ -n "$_ssr" ] && [ "${#_ssr}" -le 128 ] || return 0
	case "$_ssr" in *[!A-Za-z0-9_-]*) return 0 ;; esac
	if [ -s "$SHARED_SECRET_REPORTED" ] &&
		[ "$(cat "$SHARED_SECRET_REPORTED")" = "$(shared_secret_mark "$_ssr")" ]; then
		return 0
	fi
	printf '%s' "$_ssr"
}

# heartbeat_post: sends the heartbeat; prints the firmware version the
# manager wants this router on now, or nothing. Fails on no answer.
heartbeat_post() {
	_hb_err=""
	[ -f "$HEARTBEAT_ERROR_FILE" ] && read -r _hb_err < "$HEARTBEAT_ERROR_FILE"
	_hb_err="$(printf '%s' "$_hb_err" | tr -cd 'A-Za-z0-9 ._,:;()/+-' | cut -c1-200)"
	_hb_alias=""
	if [ "$(uci -q get pisowifi.settings.machine_alias_dirty)" = "1" ]; then
		_hb_alias="$(alias_clean "$(uci -q get pisowifi.settings.machine_alias)")"
		if alias_fits "$_hb_alias"; then
			_hb_alias=",\"alias\":\"$_hb_alias\""
		else
			_hb_alias=""
		fi
	fi
	_hb_pw="$(admin_password_to_report)"
	_hb_pw_json=""
	[ -n "$_hb_pw" ] &&
		_hb_pw_json=",\"admin_password\":\"$(printf '%s' "$_hb_pw" | sed 's/\\/\\\\/g; s/"/\\"/g')\""
	_hb_ss="$(shared_secret_to_report)"
	_hb_ss_json=""
	[ -n "$_hb_ss" ] && _hb_ss_json=",\"shared_secret\":\"$_hb_ss\""
	_hb_body="{\"license_key\":\"$license_key\",\"device_id\":\"$device_mac\",\"firmware_version\":\"$(get_firmware_version)\",\"device_model\":\"$(chromefi_device_model)\",\"status\":$(device_status_json),\"update_error\":\"$_hb_err\"$_hb_alias$_hb_pw_json$_hb_ss_json}"
	_hb_resp="$(curl -s -m 15 -w '\n%{http_code}' -X POST -H 'Content-Type: application/json' \
		-d "$_hb_body" "${LICENSE_SERVER_URL}/heartbeat/" 2>/dev/null)" || return 1
	_hb_code="$(printf '%s' "$_hb_resp" | tail -n 1)"
	_hb_resp="$(printf '%s' "$_hb_resp" | sed '$d')"
	if [ "$_hb_code" = "404" ]; then
		# The Manager no longer knows this key + router pair: the key was
		# released (Revoke) or transferred, maybe to another machine. Check
		# the license now instead of at the next 6-hourly check, so this
		# router stops using it within minutes. The check itself only acts
		# on a real answer from the Manager.
		license_remote_check 15 >/dev/null 2>&1
		return 0
	fi
	case "$_hb_code" in 2??) ;; *) return 1 ;; esac
	# Delivered: the manager has the error now.
	[ -n "$_hb_err" ] && rm -f "$HEARTBEAT_ERROR_FILE"
	alias_sync "$_hb_resp" >/dev/null 2>&1
	if [ -n "$_hb_pw" ] &&
		[ "$(printf '%s' "$_hb_resp" | jsonfilter -e '@.admin_password_saved' 2>/dev/null)" = "true" ]; then
		admin_password_reported "$_hb_pw"
	fi
	if [ -n "$_hb_ss" ] &&
		[ "$(printf '%s' "$_hb_resp" | jsonfilter -e '@.shared_secret_saved' 2>/dev/null)" = "true" ]; then
		shared_secret_mark "$_hb_ss" > "$SHARED_SECRET_REPORTED"
	elif [ "$(printf '%s' "$_hb_resp" | jsonfilter -e '@.shared_secret_on_record' 2>/dev/null)" = "false" ]; then
		rm -f "$SHARED_SECRET_REPORTED"  # lost there (e.g. a new Manager secret key): send it again
	fi
	printf '%s' "$_hb_resp" | jsonfilter -e '@.update.version' 2>/dev/null | tr -cd 'A-Za-z0-9._+-'
}

target="$(heartbeat_post)" || exit 1

# The Manager answers, so the license can be confirmed: keep the last check
# fresh (and lift an "unverified" lock - license.sh - within minutes of
# the connection coming back) instead of waiting for the 6-hourly one.
cfg_dirty
cfg_read _hb_checked license_last_checked_at
case "$_hb_checked" in ''|*[!0-9]*) _hb_checked=0 ;; esac
[ $(( $(now) - _hb_checked )) -gt 86400 ] && license_remote_check 15 >/dev/null 2>&1
[ -z "$target" ] && exit 0

current="$(get_firmware_version)"
logger -t chromefi-heartbeat "ChromeFi Manager asked for a firmware update to v$target (running v$current)"

# A flash that "worked" but booted back into the old firmware must not be
# repeated by itself: report it instead. The manager doesn't re-send an
# update on its own either; this guards against a fresh request looping a
# router that can't take this image.
flashed=""
[ -f "$HEARTBEAT_FLASHED_FILE" ] && read -r flashed < "$HEARTBEAT_FLASHED_FILE"
if [ "$flashed" = "$target" ]; then
	echo "already flashed v$target once and it is still on v$current; update it from the router admin page" \
		> "$HEARTBEAT_ERROR_FILE"
	heartbeat_post >/dev/null
	exit 0
fi

if ! fw_update_download; then
	logger -t chromefi-heartbeat "update failed: $FW_UPDATE_ERROR"
	echo "$FW_UPDATE_ERROR" > "$HEARTBEAT_ERROR_FILE"
	heartbeat_post >/dev/null
	exit 0
fi

echo "$FW_UPDATE_VERSION" > "$HEARTBEAT_FLASHED_FILE"
logger -t chromefi-heartbeat "flashing v$FW_UPDATE_VERSION"
fw_update_flash

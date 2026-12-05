#!/bin/sh
# Shared config loader - sourced by cgi-bin scripts and init.d/pisowifi.
# Everything is served through OpenWrt's one default uhttpd instance on
# :80 now (home=/www, cgi_prefix=/cgi-bin, both already its stock
# defaults) - no custom per-app uhttpd instances/ports any more.

# --- Settings, read once and cached in RAM ----------------------------------
# Every CGI request sources this file. Reading each option with its own
# `uci get` cost ~17 process launches - about 250 ms per request on the
# CF-EW71's MIPS CPU, more than half of what the portal's status poll took.
# Instead one `uci show` dumps pisowifi.settings (+ the guest SSID) into
# SETTINGS_CACHE as shell assignments (`_s_<option>='value'`; uci quotes
# values shell-safely), and later requests just source that file.
#
# The cache is trusted only while it is strictly newer than both config
# files, and it is stamped with the time from BEFORE uci was read - so a
# commit landing while (or in the same second as) the cache is built always
# makes it stale, never leaves stale values looking current. Uncommitted
# `uci set`s (a non-empty change file in /tmp/.uci - commit leaves an empty
# one behind) bypass the cache entirely.
SETTINGS_CACHE="/tmp/pisowifi/settings.cache"
settings_load() {
	if [ -s "$SETTINGS_CACHE" ] && [ /etc/config/pisowifi -ot "$SETTINGS_CACHE" ] &&
		[ /etc/config/wireless -ot "$SETTINGS_CACHE" ] &&
		[ ! -s /tmp/.uci/pisowifi ] && [ ! -s /tmp/.uci/wireless ]; then
		. "$SETTINGS_CACHE"
		return
	fi
	mkdir -p /tmp/pisowifi
	_sl_tmp="$SETTINGS_CACHE.$$"
	# Root-only: it holds the shared secret and the admin password hash.
	_sl_umask="$(umask)"
	umask 077
	: > "$_sl_tmp.stamp"
	{ uci -q show pisowifi.settings; uci -q show wireless.guest.ssid; } |
		sed -n "s/^pisowifi\.settings\.\([a-z0-9_]*\)=\('.*'\)$/_s_\1=\2/p
			s/^wireless\.guest\.ssid=\('.*'\)$/_s_guest_ssid=\1/p" > "$_sl_tmp"
	umask "$_sl_umask"
	. "$_sl_tmp"
	if [ -s /tmp/.uci/pisowifi ] || [ -s /tmp/.uci/wireless ]; then
		rm -f "$_sl_tmp" "$_sl_tmp.stamp" # includes staged values: don't keep
	else
		touch -r "$_sl_tmp.stamp" "$_sl_tmp" && mv -f "$_sl_tmp" "$SETTINGS_CACHE"
		rm -f "$_sl_tmp" "$_sl_tmp.stamp"
	fi
}
# cfg_read <var> <option>: sets <var> to pisowifi.settings.<option>, from the
# cache - unless this shell has written settings itself (cfg_dirty), in
# which case uci is asked so the shell sees its own uncommitted writes.
cfg_read() {
	if [ -n "$_cfg_dirty" ]; then
		eval "$1=\"\$(uci -q get pisowifi.settings.$2)\""
	else
		eval "$1=\"\${_s_$2}\""
	fi
}
cfg_dirty() { _cfg_dirty=1; }
settings_load

RATE_SECONDS_PER_PESO="$_s_rate_seconds_per_peso"
CLAIM_WINDOW_SECS="$_s_claim_window_secs"
ESP32_IP="$_s_esp32_ip"
ESP32_MAC="$_s_esp32_mac"
SHARED_SECRET="$_s_shared_secret"
PORTAL_TITLE="$_s_portal_title"
ADMIN_PASSWORD_HASH="$_s_admin_password_hash"
COINSLOT_ENABLED="$_s_coinslot_enabled"
ESP32_COIN_PIN="$_s_esp32_coin_pin"
ESP32_RELAY_PIN="$_s_esp32_relay_pin"
RELAY_ACTIVE_WINDOW_SECS="$_s_relay_active_window_secs"
# Single source of truth is the wireless config itself (wireless.guest),
# not a copy in here - the admin dashboard's "WiFi Network Name" setting
# reads/writes that uci section directly. Never wireless.esp32mgmt: that
# network is fixed and the dashboard never touches it.
GUEST_SSID="$_s_guest_ssid"
# One of: cyan, violet, emerald, sunset - must match frontend/src/themes.ts.
# Applied to both the client portal (reads this via cgi-bin/status, no
# admin auth needed) and the admin dashboard (via get-settings).
THEME="$_s_theme"
# Bumped by cgi-bin/upload-portal-bg and cgi-bin/remove-portal-bg - lets
# the portal cache-bust its <img> request for cgi-bin/portal-bg whenever
# the vendo owner changes the image, without needing a fresh filename.
PORTAL_BG_V="$_s_portal_bg_v"
# Base URL of the ChromeFi Manager licenses API - used by cgi-bin/
# activate-license and license-check.sh. Real default lives in
# rootfs/etc/config/pisowifi; this fallback only matters if that option is
# ever unset by hand.
LICENSE_SERVER_URL="$_s_license_server_url"
# Public "latest published firmware" endpoint - used by cgi-bin/
# check-firmware-update and apply-firmware-update. Same real-default/
# fallback split as LICENSE_SERVER_URL above.
FIRMWARE_UPDATE_CHECK_URL="$_s_firmware_update_check_url"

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
# Count of coin batches accepted since boot, bumped by credit.cgi. Must match
# the path hard-coded in cgi-bin/coin-seq (which skips this file for speed).
COIN_SEQ_FILE="$STATE_DIR/coin_seq"

# Earnings/vouchers - persistent (part of the overlay), survives reboot.
DATA_DIR="/etc/pisowifi/data"
# The overlay is small on the Netis OAP300 (8 MB flash: about 560 KiB in
# all, against several MB on the EW-71), so an image upload must leave
# this much free for settings, earnings and records.
OVERLAY_RESERVE_KB=128
# overlay_room_for <bytes> [file it replaces]: 0 when writing that many
# bytes still leaves OVERLAY_RESERVE_KB free on /overlay. Never refuses
# when df can't tell (no overlay mounted).
overlay_room_for() {
	_or_free=$(df -k /overlay 2>/dev/null | awk 'NR == 2 { print $4 }')
	case "$_or_free" in ''|*[!0-9]*) return 0 ;; esac
	_or_old=0
	[ -n "$2" ] && [ -f "$2" ] && _or_old=$(wc -c < "$2")
	[ $(( _or_free + (_or_old - $1) / 1024 )) -ge "$OVERLAY_RESERVE_KB" ]
}
# The admin page password, after a change there, until heartbeat.sh has
# handed it to ChromeFi Manager (which keeps a copy for an owner who
# forgets it); root-only, deleted once the Manager confirms.
ADMIN_PW_REPORT_FILE="$DATA_DIR/admin_password_report"
# The factory default (etc/config/pisowifi). While still in use the
# heartbeat reports it once, marked done by ADMIN_PW_DEFAULT_REPORTED; a
# hard reset wipes DATA_DIR, so a router back on the default reports it
# again.
DEFAULT_ADMIN_PASSWORD="admin"
# sha256("chromefi:admin"), as stored in admin_password_hash.
DEFAULT_ADMIN_PASSWORD_HASH="7e1a88ad0f199c57686b66b03e362bc685f14ca7947119267fec394eec297448"
ADMIN_PW_DEFAULT_REPORTED="$DATA_DIR/admin_password_default_reported"
# sha256 of "license key:MAC:shared secret" for the ESP32 coinslot secret
# ChromeFi Manager last confirmed it saved (it keeps a copy on the machine's
# record for re-provisioning the coinslot). heartbeat.sh sends the secret
# whenever this doesn't match: changed on the Settings page, a new license,
# or the Manager saying it has no readable copy.
SHARED_SECRET_REPORTED="$DATA_DIR/shared_secret_reported"
TRANSACTIONS_LOG="$DATA_DIR/transactions.log"
# The log above keeps only recent transactions (TX_KEEP_DAYS, at most
# TX_KEEP_LINES): it would otherwise grow for years, until reading it takes
# seconds and it fills the flash. Older days live on as one summary line per
# day in TX_DAILY_FILE, written by tx-rollup.sh once a day:
#   "<local day start> <coin pesos> <coin tx> <voucher tx> <voucher value>
#    <sessions> <session secs sum> <session count> <first tx epoch>
#    <pesos per hour x24, comma-separated> <tx per hour x24>
#    <coin amounts 'pesos:count,...' or -> <campaigns 'id:tx:pesos:secs:last,...' or ->"
# Days without transactions have no line (readers count them as zero),
# except that the last finished day always has one, short if empty
# ("<day> 0 0 0 0 0 0 0 0 - - - -": a "-" hour list reads as zeros), so the
# last line says how far summaries reach: readers take days before that from
# the summaries and the rest from the log (tx_rolled_until, tx_since below).
TX_DAILY_FILE="$DATA_DIR/tx_daily.txt"
TX_KEEP_DAYS=45
TX_KEEP_LINES=8000
# tx_prune lets the log run this far past TX_KEEP_LINES before rewriting it
# (flash wear: about weekly, not daily).
TX_PRUNE_SLACK=1000
# The Netis OAP300 has ~560 KiB of overlay in all (8 MB flash): 8000 lines
# (~400 KB before compression) could fill it. 2000 still covers a busy
# vendo's last week or two line by line; older days stay in the summaries.
_tx_board=""
read -r _tx_board < /tmp/sysinfo/board_name 2>/dev/null
[ "$_tx_board" = "netis,oap300" ] && TX_KEEP_LINES=2000 TX_PRUNE_SLACK=250
# Lines pruned from the front of the log so far: transaction ids are this
# plus the line number, so they stay the same after a prune.
TX_ID_BASE_FILE="$DATA_DIR/tx_id_base"
# Taken by every log writer and by the pruner, so a coin logged while the
# log is being rewritten is never lost.
TX_LOCK="$STATE_DIR/tx.lock"

# tx_append <line>: adds one transaction to the log.
tx_append() {
	{
		flock -x 9 2>/dev/null
		echo "$*" >> "$TRANSACTIONS_LOG"
	} 9>> "$TX_LOCK"
}

# Start of the first day the daily summaries don't cover yet (0 = none yet).
tx_rolled_until() {
	_tru=0
	if [ -s "$TX_DAILY_FILE" ]; then
		set -- $(tail -n 1 "$TX_DAILY_FILE")
		case "$1" in '' | *[!0-9]*) ;; *) _tru=$(( $1 + 86400 )) ;; esac
	fi
	echo "$_tru"
}

# tx_since <epoch>: the log's lines from <epoch> on. Reads only the end of
# the file when that's enough (the log is in time order), so a reader that
# wants the last day or two doesn't pay for the whole log.
tx_since() {
	[ -s "$TRANSACTIONS_LOG" ] || return 0
	# The last 3000 lines, unless even their first is from <epoch> on (then
	# older lines may count too, and the whole log is read).
	if [ "${1:-0}" -gt 0 ]; then
		tail -n 3000 "$TRANSACTIONS_LOG" | awk -v s="$1" 'NR == 1 && $1 + 0 >= s { exit 3 } $1 + 0 >= s'
		[ $? -eq 3 ] || return 0
	fi
	awk -v s="${1:-0}" '$1 + 0 >= s' "$TRANSACTIONS_LOG"
}
VOUCHERS_FILE="$DATA_DIR/vouchers.txt"
# One line per coin-rate tier: "<amount_pesos> <minutes> <mbps>". Also
# persistent - this is pricing, not session state.
RATES_FILE="$DATA_DIR/rates.txt"
# One MAC per line (lowercase) - devices the admin has blocked from using
# the system at all. Persistent (an admin policy decision, not session
# state) and mirrored live into the nft "blocked" set by gen-nft.sh.
BLOCKED_FILE="$DATA_DIR/blocked_macs.txt"
# Devices the admin has set up on the IP Binding page, one per line:
#   "<mac>|<allowed 0/1>|<allowed until epoch, 0 = no end>|<name>|<notes>"
# "Allowed" devices skip the portal and use the internet free (nft set
# "vip", seeded by gen-nft.sh). A device's fixed IP is not kept here: it is
# a DHCP reservation in uci (dhcp.cf_<mac without colons>), which dnsmasq
# reads and lan-guard.sh moves along with the LAN subnet.
DEVICES_FILE="$DATA_DIR/devices.txt"
# Scheduled promos - format next to campaigns_active() below.
CAMPAIGNS_FILE="$DATA_DIR/campaigns.txt"
# Optional banner per campaign, "<id>.jpg", shown on the portal while it runs.
CAMPAIGN_IMG_DIR="$DATA_DIR/campaign_images"

# " <id>:<version> ..." for every campaign with an image; the version (file
# time) changes the image URL whenever the owner uploads a new one.
campaign_images() {
	printf ' '
	for _ci_f in "$CAMPAIGN_IMG_DIR"/*.jpg; do
		[ -s "$_ci_f" ] || continue
		_ci_id="${_ci_f##*/}"
		_ci_id="${_ci_id%.jpg}"
		printf '%s:%s ' "$_ci_id" "$(date -r "$_ci_f" +%s 2>/dev/null || echo 1)"
	done
}
# Data Usage history, written by usage-sample.sh (cron, every 5 minutes):
#   USAGE_HOURLY_FILE  "<hour epoch> <wan rx bytes> <wan tx bytes>", one line
#                      per finished hour, ~400 days kept
#   USAGE_DEVICES_FILE "<local day start epoch> <mac> <down> <up>", ~31 days
#   USAGE_PLAN_FILE    "<plan mbps> <monthly cap GB>" the owner entered (0 = not set)
# The hour in progress lives in USAGE_STATE_DIR (RAM) and only reaches flash
# when the hour ends, to keep flash writes down.
USAGE_HOURLY_FILE="$DATA_DIR/usage_hourly.txt"
USAGE_DEVICES_FILE="$DATA_DIR/usage_devices.txt"
USAGE_PLAN_FILE="$DATA_DIR/usage_plan.txt"
USAGE_STATE_DIR="/tmp/pisowifi/usage"
# Router performance for the dashboard's graph, written by perf-sample.sh
# (cron, every minute): PERF_HISTORY_FILE holds "<epoch> <cpu %> <memory %>",
# one line per minute, the last hour only. RAM only: it starts over after a
# reboot and never wears the flash. The cpu.* files are cpu_busy_pct state.
PERF_STATE_DIR="/tmp/pisowifi/perf"
PERF_HISTORY_FILE="$PERF_STATE_DIR/history"
PERF_HISTORY_POINTS=60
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
# Active sessions live in RAM (SESSIONS_DIR), which a reboot, firmware
# update or power cut wipes. This flash copy holds each one's time left:
# "<session file name> <remaining_secs> <total_pesos>" per line. Written by
# sessions_save (below) after every change and every 5 minutes; read back
# at boot by sessions_restore. Time doesn't run while the router is off.
SESSIONS_SAVED_FILE="$DATA_DIR/sessions_saved.txt"
# One file per device (named like the session files) holding the Mbps cap
# of the speed voucher it redeemed. While one exists the device gets that
# cap instead of its coin-rate tier. Persistent so a paused voucher
# session resumes at its voucher speed. See set_voucher_speed().
VSPEED_DIR="$DATA_DIR/vspeed"

# Only launch mkdir/touch when something is actually missing - this runs on
# every request, and each process launch costs ~10 ms on this CPU.
[ -d "$SESSIONS_DIR" ] && [ -d "$DATA_DIR" ] && [ -d "$VSPEED_DIR" ] ||
	mkdir -p "$SESSIONS_DIR" "$DATA_DIR" "$VSPEED_DIR"
for _f in "$TRANSACTIONS_LOG" "$VOUCHERS_FILE" "$BLOCKED_FILE" "$PAUSED_SESSIONS_FILE"; do
	[ -e "$_f" ] || : >> "$_f"
done
if [ ! -s "$RATES_FILE" ]; then
	printf '5 30 5\n10 60 10\n20 120 20\n' > "$RATES_FILE"
fi

# NOW_PINNED: set once per CGI request by cgi-common.sh, so one request sees
# one consistent time and skips launching date(1) for every helper that asks
# (status alone asked ~6 times). Long-running scripts (daemon, cron) leave
# it unset and get the live clock.
now() { if [ -n "$NOW_PINNED" ]; then echo "$NOW_PINNED"; else date +%s; fi; }

# How busy the CPU was (0-100, all cores together) since the last call that
# used the same state file ("<total jiffies> <idle jiffies> <last %>"), from
# the "cpu" line of /proc/stat. Builtins only: the dashboard calls this on
# every refresh. Prints nothing on the first call or after the counters
# restart. Under ~half a second since that call (two dashboard tabs open)
# is too short to measure, so it prints the last result again and keeps the
# state, letting the next call measure the full interval.
cpu_busy_pct() {
	_cb_state="$1"
	read -r _ _cb_u _cb_n _cb_s _cb_i _cb_w _cb_q _cb_sq _cb_st _ < /proc/stat || return 0
	_cb_idle=$(( _cb_i + ${_cb_w:-0} ))
	_cb_tot=$(( _cb_u + _cb_n + _cb_s + _cb_idle + ${_cb_q:-0} + ${_cb_sq:-0} + ${_cb_st:-0} ))
	_cb_pt=""; _cb_pi=""; _cb_pp=""
	[ -r "$_cb_state" ] && read -r _cb_pt _cb_pi _cb_pp < "$_cb_state"
	case "$_cb_pt$_cb_pi" in
		''|*[!0-9]*) echo "$_cb_tot $_cb_idle" > "$_cb_state"; return 0 ;;
	esac
	_cb_dt=$(( _cb_tot - _cb_pt ))
	_cb_di=$(( _cb_idle - _cb_pi ))
	if [ "$_cb_dt" -lt 0 ] || [ "$_cb_di" -lt 0 ]; then
		echo "$_cb_tot $_cb_idle" > "$_cb_state"
		return 0
	fi
	if [ "$_cb_dt" -lt 50 ]; then
		[ -n "$_cb_pp" ] && echo "$_cb_pp"
		return 0
	fi
	[ "$_cb_di" -le "$_cb_dt" ] || _cb_di="$_cb_dt"
	_cb_pct=$(( (_cb_dt - _cb_di) * 100 / _cb_dt ))
	echo "$_cb_tot $_cb_idle $_cb_pct" > "$_cb_state"
	echo "$_cb_pct"
}

# The internet connection, whatever the ISP setup: a cable to the modem
# (DHCP, static, PPPoE - netifd "wan"), a WiFi uplink to the ISP's router
# ("wwan"), USB phone tethering... The interface on the IPv4 default
# route's device that holds an IPv4 address (a "wan6" on the same device
# doesn't), or "wan" while there's no default route (line down).
wan_iface() {
	_wi_dev="$(ip -4 route show default 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit } }')"
	if [ -n "$_wi_dev" ]; then
		for _wi_c in $(ubus call network.interface dump 2>/dev/null | jsonfilter -e "@.interface[@.l3_device='$_wi_dev'].interface" 2>/dev/null); do
			case "$_wi_c" in *[!A-Za-z0-9_-]*) continue ;; esac
			if [ -n "$(ubus call "network.interface.$_wi_c" status 2>/dev/null | jsonfilter -e '@["ipv4-address"][0].address' 2>/dev/null)" ]; then
				echo "$_wi_c"
				return
			fi
		done
	fi
	echo wan
}

# Sets the clock from the Date header of the ChromeFi Manager's web server,
# for when NTP can't: some ISPs block it, and until the clock is right no
# HTTPS works (certificates look not-yet-valid), so the license check and
# the heartbeat fail. Matters after a hard reset or a long power-off, when
# the clock starts out weeks or months behind.
#
# Only before NTP has set the clock this boot (hotplug.d/ntp marks it), and
# only when it is more than 5 minutes off, so a normal boot (clock restored
# to within minutes) is left to NTP. The certificate can't be checked with
# a wrong clock, hence -k; nothing but the time is taken from the answer,
# and NTP still takes over whenever it syncs. Paid session times move with
# the clock, same as on an NTP step (hotplug.d/ntp/30-chromefi-sessions).
clock_from_manager() {
	[ -e "$STATE_DIR/ntp_synced" ] && return 0
	command -v curl >/dev/null 2>&1 || return 0
	_cm_host="${LICENSE_SERVER_URL#*://}"
	_cm_host="${_cm_host%%/*}"
	case "$_cm_host" in '' | *[!A-Za-z0-9.:-]*) return 0 ;; esac
	_cm_date="$(curl -skI -m 10 "https://$_cm_host/" 2>/dev/null | tr -d '\r' | sed -n 's/^[Dd]ate: *//p' | head -n 1)"
	[ -n "$_cm_date" ] || return 0
	_cm_ts="$(date -u -D '%a, %d %b %Y %H:%M:%S GMT' -d "$_cm_date" +%s 2>/dev/null)"
	case "$_cm_ts" in '' | *[!0-9]*) return 0 ;; esac
	# Not before 2026: a garbled answer must never wind the clock back.
	[ "$_cm_ts" -ge 1767225600 ] || return 0
	_cm_off=$(( _cm_ts - $(date +%s) ))
	[ "$_cm_off" -gt 300 ] || [ "$_cm_off" -lt -300 ] || return 0
	date -u -s "@$_cm_ts" >/dev/null 2>&1 || return 0
	sessions_shift "$_cm_off"
	logger -t chromefi "clock set from ChromeFi Manager (moved ${_cm_off}s): NTP has not synced yet"
}

# 0 while there is an internet connection: an IPv4 default route through
# any interface (see wan_iface). netifd's "wan" being up is not enough: a
# WAN with an address but no gateway (an upstream that hands out no
# router, a DHCP lease still held from a network the cable has left)
# reaches nothing past its own subnet, and the portal must not tell
# customers the internet is online then.
wan_is_up() {
	# The IPv4 default route, read straight from the kernel's table (the
	# same one `ip -4 route show default` lists): every portal poll asks.
	while read -r _wu_if _wu_dst _wu_rest; do
		[ "$_wu_dst" = "00000000" ] && return 0
	done < /proc/net/route
	return 1
}

# mac_lower <mac>: sets $mac to it in lowercase. Every portal poll looks
# its client up several times, and the address mac_for_ip gives is already
# lowercase: only an uppercase one costs a tr.
mac_lower() {
	case "$1" in
		*[A-F]*) mac="$(echo "$1" | tr 'A-Z' 'a-z')" ;;
		*) mac="$1" ;;
	esac
}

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
		read -r expiry < "$RELAY_ACTIVE_FILE"
		[ "$expiry" -gt "$(now)" ] && { echo 1; return; }
	fi
	echo 0
}

# Seconds left in the relay-active window (0 if inactive). Used by the
# client portal's "insert coins" screen to show a live countdown that
# resets whenever a new coin pushes the window back out.
relay_remaining_secs() {
	if [ -f "$RELAY_ACTIVE_FILE" ]; then
		read -r expiry < "$RELAY_ACTIVE_FILE"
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

# Campaigns (admin: Campaign Management) - promos that give more minutes
# for a coin amount on a schedule. One per line in CAMPAIGNS_FILE:
#   <id>|<enabled 0/1>|<start YYYY-MM-DD or ''>|<end YYYY-MM-DD or ''>|
#   <days: weekday digits, 0=Sun>|<from HH:MM>|<to HH:MM>|<rules>|<name>
# rules is "<pesos>:<minutes>,..." e.g. "5:60,10:180". from == to means
# all day; to earlier than from runs overnight, and the hours after
# midnight belong to the day the window opened (a Friday 10 PM-2 AM promo
# still runs at 1 AM Saturday). Dates and days use the router's local time.

# Prints "<id>|<name>|<rules>|<to HH:MM, '' if all day>" for each campaign
# running now.
campaigns_active() {
	[ -s "$CAMPAIGNS_FILE" ] || return 0
	awk -F'|' \
		-v today="$(date '+%Y-%m-%d %w %H %M')" \
		-v yday="$(date -d "@$(( $(date +%s) - 86400 ))" '+%Y-%m-%d %w' 2>/dev/null)" '
		function hm(s,    p) { split(s, p, ":"); return p[1] * 60 + p[2] }
		BEGIN {
			split(today, t, " "); tdate = t[1]; twd = t[2]; tod = t[3] * 60 + t[4]
			split(yday, y, " "); ydate = y[1]; ywd = y[2]
		}
		$2 != "1" { next }
		{
			s = hm($6); e = hm($7)
			if (s == e) { d = tdate; wd = twd }
			else if (s < e) { if (tod < s || tod >= e) next; d = tdate; wd = twd }
			else if (tod >= s) { d = tdate; wd = twd }
			else if (tod < e && ydate != "") { d = ydate; wd = ywd }
			else next
			if (index($5, wd) == 0) next
			if ($3 != "" && d < $3) next
			if ($4 != "" && d > $4) next
			print $1 "|" $9 "|" $8 "|" (s == e ? "" : $7)
		}
	' "$CAMPAIGNS_FILE"
}

# "<minutes> <campaign id>" from the running campaign that gives the most
# minutes for this coin amount, or nothing if none covers it.
campaign_for_amount() {
	campaigns_active | awk -F'|' -v amt="$1" '
		{
			n = split($3, rules, ",")
			for (i = 1; i <= n; i++) {
				split(rules[i], r, ":")
				if (r[1] == amt && r[2] + 0 > best) { best = r[2] + 0; id = $1 }
			}
		}
		END { if (best > 0) print best, id }
	'
}

# Seconds a single coin of this amount buys right now, and the campaign
# behind it: "<secs> <campaign id or ->". Campaign first, then the exact
# WiFi rate, then the flat per-peso fallback.
coin_value_now() {
	set -- "$1" $(campaign_for_amount "$1")
	if [ -n "$2" ]; then
		echo "$(( $2 * 60 )) $3"
		return
	fi
	_cv_min="$(minutes_for_amount "$1")"
	if [ "$_cv_min" -gt 0 ]; then
		echo "$(( _cv_min * 60 )) -"
	else
		echo "$(( $1 * RATE_SECONDS_PER_PESO )) -"
	fi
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

# session_cap_add <mac> <ip> <remaining secs> <pesos paid>: puts a paid
# device's IP in its speed-cap set: its speed voucher's vspd_<N>, else the
# coin-rate tier its pesos reach (none for a voucher-only session without
# a speed). Used when caps have to be rebuilt: gen-nft.sh's re-admit after
# a table reload, and session_caps_reconcile.
session_cap_add() {
	_ca_vm="$(voucher_mbps "$1")"
	if [ "$_ca_vm" -gt 0 ] && ensure_vspeed_set "$_ca_vm"; then
		nft add element inet pisowifi "vspd_$_ca_vm" "{ $2 timeout ${3}s }" 2>/dev/null
		return
	fi
	set -- "$1" "$2" "$3" $(tier_for_pesos "${4:-0}")
	[ "$4" != "0" ] && nft add element inet pisowifi "tier_$4" "{ $2 timeout ${3}s }" 2>/dev/null
}

# session_caps_reconcile: every paid device whose address is known but
# isn't in any speed-cap set gets its cap back (session_cap_add). Caps are
# keyed by IP, so they go missing when a device's address wasn't known at
# the moment they were set up: after a reboot (gen-nft.sh's re-admit runs
# before anyone has spoken; a phone keeps its address without asking DHCP
# for hours), or when its address changes (lan-guard.sh moving the LAN, a
# new lease). Without this such a device browses uncapped until its next
# coin. Run every minute (session-caps.sh): one nft listing, plus an
# address lookup per paid device.
session_caps_reconcile() {
	_sc_now="$(now)"
	_sc_members=" $(nft list sets inet pisowifi 2>/dev/null | awk '
		$1 == "set" { name = $2; next }
		name ~ /^(tier|vspd)_/ {
			for (i = 1; i <= NF; i++) {
				t = $i; gsub(/[{},]/, "", t)
				if (t ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/) printf "%s ", t
			}
		}') "
	for _sc_f in "$SESSIONS_DIR"/*; do
		[ -e "$_sc_f" ] || continue
		read -r _sc_expiry _sc_pesos < "$_sc_f"
		case "$_sc_expiry" in ''|*[!0-9]*) continue ;; esac
		_sc_left=$(( _sc_expiry - _sc_now ))
		[ "$_sc_left" -gt 0 ] || continue
		_sc_mac="$(basename "$_sc_f" | tr '-' ':')"
		_sc_ip="$(ip_for_mac "$_sc_mac")"
		[ -n "$_sc_ip" ] || continue
		case "$_sc_members" in *" $_sc_ip "*) continue ;; esac
		session_cap_add "$_sc_mac" "$_sc_ip" "$_sc_left" "${_sc_pesos:-0}"
		logger -t chromefi "speed cap restored for $_sc_mac at $_sc_ip"
	done
}

# Moves a client's IP into the nft set for the tier matching its new
# cumulative pesos-paid total, removing it from its previous tier's set
# first (a client is only ever in one tier's set at a time). No-op if the
# IP can't be resolved yet (ARP hasn't caught up) - session-caps.sh adds
# it within a minute, or the next credit does.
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
	echo "$VSPEED_DIR/$(mac_file_name "$1")"
}

# mac_file_name <mac>: the per-client file name for a MAC address,
# "aa-bb-cc-dd-ee-ff" (sessions, voucher speeds). A plain lowercase MAC -
# what mac_for_ip gives - is converted in the shell itself; anything else
# goes through tr as before.
mac_file_name() {
	case "$1" in
		*[!a-f0-9:]*) echo "$1" | tr 'A-Z' 'a-z' | tr -cd 'a-f0-9:' | tr ':' '-' ;;
		*)
			_mf="$1"
			while :; do
				case "$_mf" in *:*) _mf="${_mf%%:*}-${_mf#*:}" ;; *) break ;; esac
			done
			echo "$_mf"
			;;
	esac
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
	# Lines are "<amount> <secs> <campaign>" (credit fixes the value when the
	# coin drops, so a promo ending before "Done Paying" still honours it);
	# a bare "<amount>" from an older build is valued now instead.
	while read -r amount coin_secs _; do
		[ -z "$amount" ] && continue
		case "$coin_secs" in ''|*[!0-9]*) set -- $(coin_value_now "$amount"); coin_secs="$1" ;; esac
		added=$(( added + coin_secs ))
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
	sessions_save
}

# 0/1 - whether a MAC is on the admin's block list.
is_blocked() {
	mac_lower "$1"
	# Usually nobody is blocked: no grep to start then.
	[ -s "$BLOCKED_FILE" ] || return 1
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
	sessions_save
}

# Copies every active session's time left to flash (SESSIONS_SAVED_FILE).
# Written whole and renamed; no write at all when there is nothing to save
# and nothing saved (flash wear).
sessions_save() {
	_ss_now="$(now)"
	_ss_tmp="$SESSIONS_SAVED_FILE.$$"
	: > "$_ss_tmp" || return 1
	for _ss_f in "$SESSIONS_DIR"/*; do
		[ -f "$_ss_f" ] || continue
		_ss_exp=""; _ss_pesos=""
		read -r _ss_exp _ss_pesos < "$_ss_f"
		case "$_ss_exp" in '' | *[!0-9]*) continue ;; esac
		[ "$_ss_exp" -gt "$_ss_now" ] || continue
		echo "${_ss_f##*/} $(( _ss_exp - _ss_now )) ${_ss_pesos:-0}" >> "$_ss_tmp"
	done
	if [ ! -s "$_ss_tmp" ] && [ ! -s "$SESSIONS_SAVED_FILE" ]; then
		rm -f "$_ss_tmp"
		return 0
	fi
	mv -f "$_ss_tmp" "$SESSIONS_SAVED_FILE"
}

# At boot (init.d/pisowifi, before gen-nft.sh re-admits session files):
# recreates each saved session with the time it had left. Skips a device
# that already has a session, or has a paused record (pause and resume
# save right away, but a paused record must never also come back active).
sessions_restore() {
	[ -s "$SESSIONS_SAVED_FILE" ] || return 0
	mkdir -p "$SESSIONS_DIR"
	_sr_now="$(date +%s)"
	_sr_n=0
	while read -r _sr_name _sr_rem _sr_pesos; do
		case "$_sr_name" in '' | *[!a-f0-9-]*) continue ;; esac
		case "$_sr_rem" in '' | *[!0-9]*) continue ;; esac
		[ "$_sr_rem" -gt 0 ] || continue
		[ -e "$SESSIONS_DIR/$_sr_name" ] && continue
		_sr_mac="$(echo "$_sr_name" | tr '-' ':')"
		grep -q "^$_sr_mac " "$PAUSED_SESSIONS_FILE" 2>/dev/null && continue
		echo "$(( _sr_now + _sr_rem )) ${_sr_pesos:-0}" > "$SESSIONS_DIR/$_sr_name"
		_sr_n=$(( _sr_n + 1 ))
	done < "$SESSIONS_SAVED_FILE"
	[ "$_sr_n" -gt 0 ] && logger -t chromefi "restored $_sr_n session(s) with their time left"
	return 0
}

# sessions_shift <secs>: moves every session's expiry by <secs>, when the
# clock steps (hotplug.d/ntp): after a boot the router guesses the time
# until NTP syncs, and the jump to the real time must not eat (or add)
# customers' time. nft timeouts are relative and need no change.
sessions_shift() {
	case "$1" in '' | *[!0-9-]* | -) return 0 ;; esac
	[ "$1" -eq 0 ] && return 0
	for _sh_f in "$SESSIONS_DIR"/*; do
		[ -f "$_sh_f" ] || continue
		_sh_exp=""; _sh_pesos=""
		read -r _sh_exp _sh_pesos < "$_sh_f"
		case "$_sh_exp" in '' | *[!0-9]*) continue ;; esac
		echo "$(( _sh_exp + $1 )) ${_sh_pesos:-0}" > "$_sh_f"
	done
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

# --- Always-allowed devices (IP Binding page) ---------------------------
# Longest nft element timeout used: 20 days, safely under the 2^31 ms some
# kernels cap timeouts at. A device allowed for longer goes in without a
# timeout, and vip_sweep (usage-sample.sh, every 5 minutes) takes it out
# once its time is up - so a long allowance can end up to 5 minutes late.
VIP_TIMEOUT_MAX=1728000

# vip_apply <mac> <allowed 0/1> <until epoch, 0 = no end> - makes the live
# nft "vip" set match one device's rule.
vip_apply() {
	nft delete element inet pisowifi vip "{ $1 }" 2>/dev/null
	[ "$2" = "1" ] || return 0
	if [ "$3" -gt 0 ] 2>/dev/null; then
		_vip_left=$(( $3 - $(now) ))
		[ "$_vip_left" -gt 0 ] || return 0
		if [ "$_vip_left" -le "$VIP_TIMEOUT_MAX" ]; then
			nft add element inet pisowifi vip "{ $1 timeout ${_vip_left}s }" 2>/dev/null
			return 0
		fi
	fi
	nft add element inet pisowifi vip "{ $1 }" 2>/dev/null
}

# Re-adds every allowed device (gen-nft.sh, after the table is rebuilt).
vip_reseed() {
	[ -s "$DEVICES_FILE" ] || return 0
	while IFS='|' read -r _vr_mac _vr_allow _vr_until _vr_rest; do
		[ "$_vr_allow" = "1" ] && vip_apply "$_vr_mac" 1 "${_vr_until:-0}"
	done < "$DEVICES_FILE"
}

# Takes out allowances whose end time has passed (see VIP_TIMEOUT_MAX).
vip_sweep() {
	[ -s "$DEVICES_FILE" ] || return 0
	for _vs_mac in $(awk -F'|' -v now="$(now)" '$2 == "1" && $3 + 0 > 0 && $3 + 0 <= now { print $1 }' "$DEVICES_FILE"); do
		nft delete element inet pisowifi vip "{ $_vs_mac }" 2>/dev/null
	done
}

# ChromeFi Manager's name for this board (downloads device_model): picks
# this board's firmware updates and stock image, and is reported in the
# heartbeat. Anything unrecognised is the EW71, as before boards existed.
chromefi_device_model() {
	_dm_board=""
	read -r _dm_board < /tmp/sysinfo/board_name 2>/dev/null
	case "$_dm_board" in
		netis,oap300) echo netis_oap300 ;;
		*) echo comfast_ew71 ;;
	esac
}

# WiFi interfaces that are up, one name per line, from /sys (no helper
# program: "iw dev" takes ~220 ms on this CPU, a big share of a dashboard
# refresh). cfg80211 drivers (EW71, ath9k) have phy80211; Realtek's
# rtl8192cd (OAP300) has only wireless extensions, the "wireless"
# directory. Down ones are skipped: rtl8192cd keeps its spare interfaces
# (wlan0-va1, wlan0-vxd) around, down.
wifi_ifaces_up() {
	for _wi in /sys/class/net/*; do
		[ -e "$_wi/phy80211" ] || [ -d "$_wi/wireless" ] || continue
		_wi_st=""
		read -r _wi_st < "$_wi/operstate" 2>/dev/null
		case "$_wi_st" in up | unknown) echo "${_wi##*/}" ;; esac
	done
}

# Clients associated to one WiFi interface: "iw station dump" for
# cfg80211, the driver's own table for rtl8192cd ("-- STA info table --
# (active: N)" on its first line).
wifi_station_count() {
	if [ -e "/sys/class/net/$1/phy80211" ]; then
		iw dev "$1" station dump 2>/dev/null | grep -c '^Station'
	elif [ -r "/proc/$1/sta_info" ]; then
		sed -n '1s/.*(active: \([0-9]*\)).*/\1/p' "/proc/$1/sta_info"
	else
		echo 0
	fi
}

# Clients on all WiFi interfaces that are up.
wifi_client_total() {
	_wct=0
	for _wct_i in $(wifi_ifaces_up); do
		_wct_n="$(wifi_station_count "$_wct_i")"
		case "$_wct_n" in '' | *[!0-9]*) _wct_n=0 ;; esac
		_wct=$(( _wct + _wct_n ))
	done
	echo "$_wct"
}

# 0/1: is any WiFi access point up?
wifi_ap_up() {
	[ -n "$(wifi_ifaces_up)" ] && echo 1 || echo 0
}

# A paused session is forfeited (simply dropped, nothing left to resume)
# if nobody taps Resume within this many seconds of pausing.
PAUSE_MAX_SECS=$(( 30 * 86400 ))

# System page switches (cgi-bin/system-options), uci pisowifi.settings.
#   pause_enabled: customers may pause their time (portal Pause button).
#     Unset = on. Off only stops NEW pauses; time already paused can still
#     be resumed.
#   ssh_enabled: the SSH server runs at all. Unset = on, so ChromeTech
#     support always has a way in unless the owner deliberately closes it.
#     Off also closes the wired port, WiFi included. Locked out with SSH
#     off: failsafe mode, openwrt/tools/recovery/FAILSAFE.md.
#   ssh_wifi_enabled: SSH may also be reached over the WiFi (e.g. a
#     technician whose PC has no cable, for the Flasher's return-to-stock
#     tool). Unset = off: gen-nft.sh's bridge guard drops port 22 from every
#     WiFi interface, so customers on the open WiFi can't even try the root
#     password. Not kept by a factory reset.
pause_allowed() {
	cfg_read _pa pause_enabled
	[ "$_pa" != "0" ]
}

# Makes the SSH server (dropbear) match ssh_enabled: run at boot by
# init.d/pisowifi (a firmware update re-enables dropbear's boot link), and
# on every change. Touches rc.d only when it doesn't match already.
ssh_apply() {
	cfg_read _sa ssh_enabled
	[ -x /etc/init.d/dropbear ] || return 0
	if [ "$_sa" = "0" ]; then
		/etc/init.d/dropbear enabled && /etc/init.d/dropbear disable
		/etc/init.d/dropbear stop >/dev/null 2>&1
	else
		/etc/init.d/dropbear enabled || /etc/init.d/dropbear enable
		pidof dropbear >/dev/null || /etc/init.d/dropbear start >/dev/null 2>&1
	fi
	return 0
}

# Loads or removes gen-nft.sh's WiFi SSH guard (GUARD_FILE) to match
# ssh_wifi_enabled: run by gen-nft.sh on every rebuild, and on every change.
SSH_GUARD_FILE="$STATE_DIR/chromefi-guard.nft"
ssh_wifi_apply() {
	cfg_read _swa ssh_wifi_enabled
	if [ "$_swa" = "1" ]; then
		nft delete table bridge chromefi_guard 2>/dev/null
		return 0
	fi
	if ! nft -f "$SSH_GUARD_FILE" 2>/dev/null; then
		nft delete table bridge chromefi_guard 2>/dev/null
		logger -t chromefi "SSH WiFi guard not loaded (kmod-nft-bridge missing?) - SSH reachable from WiFi, still password-protected"
	fi
	return 0
}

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
	mac_lower "$1"
	# Usually no session is paused: no awk to start then.
	[ -s "$PAUSED_SESSIONS_FILE" ] || { echo "0 0 0"; return; }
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
	sessions_save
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
	sessions_save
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
	mac=""
	case "$ip" in
		127.*|::1|'') echo ""; return ;; # the router itself: no neighbour, no ping
		*.*)
			# IPv4 - every portal client: the kernel's ARP table, read in the
			# shell itself (every portal poll starts here). Flags 0x0 is an
			# entry still unresolved.
			while read -r _mi_ip _mi_hw _mi_flags _mi_mac _mi_mask _mi_dev; do
				if [ "$_mi_ip" = "$ip" ] && [ "$_mi_dev" = "$LAN_IFACE" ] && [ "$_mi_flags" != "0x0" ]; then
					mac="$_mi_mac"
					break
				fi
			done < /proc/net/arp
			;;
	esac
	[ -z "$mac" ] && mac="$(ip neigh show dev "$LAN_IFACE" 2>/dev/null | awk -v ip="$ip" '$1==ip && $0 ~ /lladdr/ {for(i=1;i<=NF;i++) if($i=="lladdr") print $(i+1)}')"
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

# The kernel device to count internet traffic on. A cable to the modem
# (netifd "wan", DHCP/static/PPPoE alike) keeps its port, as always, so
# traffic history stays on the same counters; any other uplink (a WiFi
# uplink, USB tethering - see wan_iface) uses the default route's device.
resolve_wan_iface() {
	w="$_s_wan_ifname_override"
	[ -z "$w" ] && [ "$(wan_iface)" = wan ] && w="$(uci -q get network.wan.device)"
	[ -z "$w" ] && w="$(ip -4 route show default 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit } }')"
	echo "$w"
}

# The machine's alias, the owner's name for it in ChromeFi Manager. Kept in
# pisowifi.settings.machine_alias; machine_alias_dirty=1 means it was
# changed here and heartbeat.sh still has to send it (see there).
ALIAS_MAX_CHARS=60

# alias_clean <text>: drops what a hand-built JSON body can't carry
# (quotes, backslashes, control characters) and trims spaces.
alias_clean() {
	printf '%s' "$1" | tr -d '\000-\037\177"\\' | sed 's/^ *//; s/ *$//'
}

# alias_fits <text>: at most ALIAS_MAX_CHARS characters, the Manager's
# limit (a longer one would make it refuse the whole heartbeat). Counts
# UTF-8 characters, not bytes: continuation bytes are left out.
alias_fits() {
	[ "$(printf '%s' "$1" | tr -d '\200-\277' | wc -c)" -le "$ALIAS_MAX_CHARS" ]
}

# From the settings cache, not a uci call: this runs on every request.
LAN_IFACE="${_s_lan_ifname_override:-br-lan}"

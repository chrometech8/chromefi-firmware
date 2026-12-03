#!/bin/sh
# device_status_json: one-line JSON status report of this router, sent by
# heartbeat.sh to ChromeFi Manager, which shows it when a machine is
# clicked on the Machines page. Same sources as cgi-bin/system-health and
# cgi-bin/network. Field names and types must match ChromeFi Manager's
# licenses.serializers.DeviceStatusSerializer. Needs cgi-common.sh sourced
# (config.sh for SESSIONS_DIR, esp32_seen_recently for the coinslot).
#
# Best-effort: anything missing reads as 0 / false / "" instead of failing
# the whole report. Shell builtins and /proc wherever possible, since this
# runs every 2 minutes on a small CPU.

device_status_json() {
	_ds_up=0
	read -r _ds_up _ < /proc/uptime
	_ds_up="${_ds_up%%.*}"

	_ds_load="0"
	read -r _ds_load _ < /proc/loadavg

	_ds_mem_total=0
	_ds_mem_avail=0
	while read -r _ds_k _ds_v _; do
		case "$_ds_k" in
			MemTotal:) _ds_mem_total="$_ds_v" ;;
			MemAvailable:) _ds_mem_avail="$_ds_v"; break ;;
		esac
	done < /proc/meminfo

	# shellcheck disable=SC2046
	set -- $({ df /overlay 2>/dev/null || df / 2>/dev/null; } | awk 'NR == 2 { print $2, $3; exit }')
	_ds_storage_total="${1:-0}"
	_ds_storage_used="${2:-0}"

	_ds_wifi=0
	for _ds_d in /sys/class/net/*/phy80211; do
		[ -e "$_ds_d" ] || continue
		_ds_ifc="${_ds_d%/phy80211}"
		_ds_n="$(iw dev "${_ds_ifc##*/}" station dump 2>/dev/null | grep -c '^Station')"
		_ds_wifi=$(( _ds_wifi + ${_ds_n:-0} ))
	done

	_ds_sessions=0
	for _ds_f in "$SESSIONS_DIR"/*; do
		[ -f "$_ds_f" ] && _ds_sessions=$(( _ds_sessions + 1 ))
	done

	u=0 p="" ip="" ut=0
	_ds_wan="$(ubus call network.interface.wan status 2>/dev/null)"
	[ -n "$_ds_wan" ] && eval "$(jsonfilter -s "$_ds_wan" \
		-e 'u=@.up' -e 'p=@.proto' -e 'ip=@["ipv4-address"][0].address' -e 'ut=@.uptime' 2>/dev/null)"
	_ds_wan_up=false
	[ "$u" = 1 ] || [ "$u" = true ] && _ds_wan_up=true
	# Only what the manager's validator accepts.
	_ds_proto="$(printf '%s' "$p" | tr -cd 'a-z0-9_-' | cut -c1-16)"
	_ds_ip="$(printf '%s' "$ip" | tr -cd '0-9.')"
	case "$ut" in '' | *[!0-9]*) ut=0 ;; esac
	[ "$_ds_wan_up" = true ] || ut=0

	_ds_coin=false
	[ "$(esp32_seen_recently)" = 1 ] && _ds_coin=true

	_ds_portal=false
	case "$(nft list tables 2>/dev/null)" in
		*"inet pisowifi"*) pidof dnsmasq >/dev/null 2>&1 && _ds_portal=true ;;
	esac

	case "$_ds_up" in '' | *[!0-9]*) _ds_up=0 ;; esac
	case "$_ds_load" in '' | *[!0-9.]*) _ds_load=0 ;; esac

	printf '{"uptime_secs":%s,"load_1m":%s,"mem_total_kb":%s,"mem_available_kb":%s,' \
		"$_ds_up" "$_ds_load" "${_ds_mem_total:-0}" "${_ds_mem_avail:-0}"
	printf '"storage_total_kb":%s,"storage_used_kb":%s,"wifi_clients":%s,"active_sessions":%s,' \
		"$_ds_storage_total" "$_ds_storage_used" "$_ds_wifi" "$_ds_sessions"
	printf '"wan_up":%s,"wan_proto":"%s","wan_ip":"%s","wan_uptime_secs":%s,' \
		"$_ds_wan_up" "$_ds_proto" "$_ds_ip" "$ut"
	printf '"coinslot_online":%s,"portal_ok":%s}' "$_ds_coin" "$_ds_portal"
}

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

	# CPU busy % over one second (load average alone hides a pegged
	# single core behind a low-looking number, and vice versa).
	read -r _ _ds_u1 _ds_n1 _ds_s1 _ds_i1 _ds_w1 _ds_q1 _ds_sq1 _ < /proc/stat
	sleep 1
	read -r _ _ds_u2 _ds_n2 _ds_s2 _ds_i2 _ds_w2 _ds_q2 _ds_sq2 _ < /proc/stat
	_ds_busy=$(( (_ds_u2 + _ds_n2 + _ds_s2 + _ds_q2 + _ds_sq2) - (_ds_u1 + _ds_n1 + _ds_s1 + _ds_q1 + _ds_sq1) ))
	_ds_all=$(( _ds_busy + (_ds_i2 + _ds_w2) - (_ds_i1 + _ds_w1) ))
	_ds_cpu=0
	[ "$_ds_all" -gt 0 ] && _ds_cpu=$(( _ds_busy * 100 / _ds_all ))
	_ds_cpus="$(grep -c '^processor' /proc/cpuinfo 2>/dev/null)"
	case "$_ds_cpus" in '' | *[!0-9]* | 0) _ds_cpus=1 ;; esac

	# Kernel out-of-memory kills since boot (as far back as the kernel log
	# goes): a router that ran out of RAM drops customers mid-session.
	_ds_oom="$(dmesg 2>/dev/null | grep -c 'Out of memory')"
	case "$_ds_oom" in '' | *[!0-9]*) _ds_oom=0 ;; esac

	# Hottest thermal zone in whole degrees C, on hardware that has one.
	_ds_temp=""
	for _ds_t in /sys/class/thermal/thermal_zone*/temp; do
		[ -r "$_ds_t" ] || continue
		read -r _ds_v < "$_ds_t"
		case "$_ds_v" in '' | *[!0-9]*) continue ;; esac
		_ds_v=$(( _ds_v / 1000 ))
		[ -z "$_ds_temp" ] || [ "$_ds_v" -gt "$_ds_temp" ] && _ds_temp="$_ds_v"
	done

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

	# DHCP pool use: when it's full, new phones can't join the WiFi at all.
	_ds_leases=0
	[ -f /tmp/dhcp.leases ] && _ds_leases="$(grep -c . /tmp/dhcp.leases)"
	_ds_pool="$(uci -q get dhcp.lan.limit)"
	case "$_ds_leases" in '' | *[!0-9]*) _ds_leases=0 ;; esac
	case "$_ds_pool" in '' | *[!0-9]*) _ds_pool=0 ;; esac

	u=0 p="" ip="" ut=0 dev=""
	_ds_wan="$(ubus call "network.interface.$(wan_iface)" status 2>/dev/null)"
	[ -n "$_ds_wan" ] && eval "$(jsonfilter -s "$_ds_wan" \
		-e 'u=@.up' -e 'p=@.proto' -e 'ip=@["ipv4-address"][0].address' -e 'ut=@.uptime' \
		-e 'dev=@.device' 2>/dev/null)"
	# Cable/link to the modem. Unknown (no such device, e.g. WiFi or USB
	# upstream without carrier info) reads as plugged in, not as an error.
	_ds_carrier=true
	case "$dev" in
		'' | *[!A-Za-z0-9._-]*) ;;
		*) [ -r "/sys/class/net/$dev/carrier" ] && [ "$(cat "/sys/class/net/$dev/carrier" 2>/dev/null)" = 0 ] && _ds_carrier=false ;;
	esac
	_ds_wan_up=false
	[ "$u" = 1 ] || [ "$u" = true ] && _ds_wan_up=true
	# Only what the manager's validator accepts.
	_ds_proto="$(printf '%s' "$p" | tr -cd 'a-z0-9_-' | cut -c1-16)"
	_ds_ip="$(printf '%s' "$ip" | tr -cd '0-9.')"
	case "$ut" in '' | *[!0-9]*) ut=0 ;; esac
	[ "$_ds_wan_up" = true ] || ut=0

	_ds_coin=false
	[ "$(esp32_seen_recently)" = 1 ] && _ds_coin=true

	_ds_tables="$(nft list tables 2>/dev/null)"
	_ds_fw=false _ds_guard=false _ds_dns=false
	case "$_ds_tables" in *"inet pisowifi"*) _ds_fw=true ;; esac
	case "$_ds_tables" in *"bridge chromefi_guard"*) _ds_guard=true ;; esac
	pidof dnsmasq >/dev/null 2>&1 && _ds_dns=true
	_ds_portal=false
	[ "$_ds_fw" = true ] && [ "$_ds_dns" = true ] && _ds_portal=true

	case "$_ds_up" in '' | *[!0-9]*) _ds_up=0 ;; esac
	case "$_ds_load" in '' | *[!0-9.]*) _ds_load=0 ;; esac

	printf '{"uptime_secs":%s,"load_1m":%s,"mem_total_kb":%s,"mem_available_kb":%s,' \
		"$_ds_up" "$_ds_load" "${_ds_mem_total:-0}" "${_ds_mem_avail:-0}"
	printf '"storage_total_kb":%s,"storage_used_kb":%s,"wifi_clients":%s,"active_sessions":%s,' \
		"$_ds_storage_total" "$_ds_storage_used" "$_ds_wifi" "$_ds_sessions"
	printf '"wan_up":%s,"wan_proto":"%s","wan_ip":"%s","wan_uptime_secs":%s,' \
		"$_ds_wan_up" "$_ds_proto" "$_ds_ip" "$ut"
	printf '"coinslot_online":%s,"portal_ok":%s,' "$_ds_coin" "$_ds_portal"
	printf '"cpu_pct":%s,"cpu_count":%s,"oom_kills":%s,"dhcp_leases":%s,"dhcp_pool_size":%s,' \
		"$_ds_cpu" "$_ds_cpus" "$_ds_oom" "$_ds_leases" "$_ds_pool"
	printf '"wan_carrier":%s,"firewall_ok":%s,"guard_ok":%s,"dns_ok":%s' \
		"$_ds_carrier" "$_ds_fw" "$_ds_guard" "$_ds_dns"
	[ -n "$_ds_temp" ] && printf ',"temp_c":%s' "$_ds_temp"
	printf '}'
}

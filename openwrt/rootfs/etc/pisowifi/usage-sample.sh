#!/bin/sh
# Records internet usage for the admin's Data Usage page. Run by cron every
# 5 minutes (99-chromefi-usage-cron). File formats: config.sh, next to
# USAGE_HOURLY_FILE.
#
# Each run reads two kinds of byte counters and adds what they grew by
# since the last run to the hour in progress:
#   - the WAN interface's rx/tx (everything through the router), and
#   - each device's download/upload, from the nft sets the captive portal
#     already counts per IP (cgi-bin/sessions shows the same numbers live).
# A counter that went DOWN was reset (reboot, or the device's set entry
# was removed and re-added), so its whole current value is new traffic.
# When the hour changes, the finished hour is written to flash.

. /etc/pisowifi/config.sh

S="$USAGE_STATE_DIR"
mkdir -p "$S" "$DATA_DIR"
# One run at a time: a slow run must not race the next cron tick.
mkdir "$S/lock" 2>/dev/null || exit 0
trap 'rmdir "$S/lock"' EXIT

# Unrelated to usage, but this already runs every 5 minutes: end
# always-allowed devices whose time is up (IP Binding page; config.sh).
vip_sweep
# Active sessions' time left to flash, so a power cut doesn't wipe it.
sessions_save
# Same for the transaction log's daily summaries and size cap (tx-rollup.sh).
. /etc/pisowifi/tx-rollup.sh
tx_rollup
tx_prune

now_ts="$(date +%s)"
hour=$(( now_ts - now_ts % 3600 ))
tz="$(date +%z 2>/dev/null)"
case "$tz" in [+-][0-9][0-9][0-9][0-9]) ;; *) tz="+0000" ;; esac
uptime="$(cut -d. -f1 /proc/uptime 2>/dev/null)"
case "$uptime" in ''|*[!0-9]*) uptime=0 ;; esac

# --- current counters ---------------------------------------------------
wan_if="$(resolve_wan_iface)"
rx=0; tx=0
if [ -n "$wan_if" ] && [ -r "/sys/class/net/$wan_if/statistics/rx_bytes" ]; then
	rx="$(cat "/sys/class/net/$wan_if/statistics/rx_bytes")"
	tx="$(cat "/sys/class/net/$wan_if/statistics/tx_bytes")"
fi
nft_set_bytes download_bytes > "$S/cur_down"
nft_set_bytes upload_bytes > "$S/cur_up"
ip -4 neigh show dev "$LAN_IFACE" 2>/dev/null \
	| awk '{ for (i = 1; i <= NF; i++) if ($i == "lladdr") print $1, tolower($(i + 1)) }' > "$S/neigh"

# --- add the growth to the hour in progress -------------------------------
# acc: "H <hour> <rx> <tx>" then "D <mac> <down> <up>" per device. With no
# previous reading, only trust the counters as "new" just after a boot.
if [ ! -f "$S/last" ] && [ "$uptime" -ge 900 ]; then
	# Started mid-uptime (first install, or /tmp was cleared): take a
	# baseline now and count from the next run.
	{
		echo "W $rx $tx"
		awk -v curd="$S/cur_down" -v curu="$S/cur_up" 'BEGIN {
			while ((getline l < curd) > 0) { split(l, f, " "); d[f[1]] = f[2]; ips[f[1]] = 1 }
			while ((getline l < curu) > 0) { split(l, f, " "); u[f[1]] = f[2]; ips[f[1]] = 1 }
			for (ip in ips) printf "I %s %.0f %.0f\n", ip, d[ip], u[ip]
		}'
	} > "$S/last"
	echo "$now_ts" > "$S/sampled_at"
	exit 0
fi
[ -f "$S/acc" ] || echo "H $hour 0 0" > "$S/acc"

awk -v rx="$rx" -v tx="$tx" -v last="$S/last" -v accf="$S/acc" \
	-v curd="$S/cur_down" -v curu="$S/cur_up" -v neigh="$S/neigh" -v newlast="$S/last.new" '
	function grow(cur, prev) { cur += 0; prev += 0; return cur >= prev ? cur - prev : cur }
	BEGIN {
		while ((getline l < last) > 0) {
			split(l, f, " ")
			if (f[1] == "W") { lrx = f[2]; ltx = f[3] }
			else if (f[1] == "I") { ld[f[2]] = f[3]; lu[f[2]] = f[4] }
		}
		while ((getline l < neigh) > 0) { split(l, f, " "); mac[f[1]] = f[2] }
		while ((getline l < curd) > 0) { split(l, f, " "); cd[f[1]] = f[2]; ips[f[1]] = 1 }
		while ((getline l < curu) > 0) { split(l, f, " "); cu[f[1]] = f[2]; ips[f[1]] = 1 }

		while ((getline l < accf) > 0) {
			split(l, f, " ")
			if (f[1] == "H") { h = f[2]; arx = f[3]; atx = f[4] }
			else if (f[1] == "D") { dd[f[2]] = f[3]; du[f[2]] = f[4] }
		}
		arx += grow(rx, lrx); atx += grow(tx, ltx)
		# %.0f, never %d or print: byte counts pass 2^31, where %d clamps
		# and print can switch to 1e+09 notation.
		printf "W %.0f %.0f\n", rx, tx > newlast
		for (ip in ips) {
			printf "I %s %.0f %.0f\n", ip, cd[ip], cu[ip] > newlast
			m = mac[ip]
			if (m == "") continue # left the network; its last few minutes are lost
			dd[m] += grow(cd[ip], ld[ip]); du[m] += grow(cu[ip], lu[ip])
		}
		printf "H %s %.0f %.0f\n", h, arx, atx > accf ".new"
		for (m in dd) if (dd[m] + du[m] > 0) printf "D %s %.0f %.0f\n", m, dd[m], du[m] > accf ".new"
	}
' && mv "$S/last.new" "$S/last" && mv "$S/acc.new" "$S/acc"

# --- a finished hour goes to flash ------------------------------------------
acc_hour="$(awk '$1 == "H" { print $2; exit }' "$S/acc")"
if [ -n "$acc_hour" ] && [ "$acc_hour" != "$hour" ]; then
	touch "$USAGE_HOURLY_FILE" "$USAGE_DEVICES_FILE"
	awk '$1 == "H" { printf "%s %.0f %.0f\n", $2, $3, $4 }' "$S/acc" >> "$USAGE_HOURLY_FILE"
	# ~400 days of hours.
	if [ "$(wc -l < "$USAGE_HOURLY_FILE")" -gt 9700 ]; then
		tail -n 9600 "$USAGE_HOURLY_FILE" > "$USAGE_HOURLY_FILE.tmp" && mv "$USAGE_HOURLY_FILE.tmp" "$USAGE_HOURLY_FILE"
	fi
	# Devices: merge into the hour's local day, keep ~31 days.
	awk -v tz="$tz" -v h="$acc_hour" -v accf="$S/acc" '
		BEGIN {
			off = (substr(tz, 2, 2) * 3600 + substr(tz, 4, 2) * 60) * (substr(tz, 1, 1) == "-" ? -1 : 1)
			day = h - ((h + off) % 86400 + 86400) % 86400
			while ((getline l < accf) > 0) {
				split(l, f, " ")
				if (f[1] == "D") { k = day " " f[2]; d[k] += f[3]; u[k] += f[4]; order[++n] = k }
			}
		}
		$1 + 0 < day - 31 * 86400 { next }
		{ k = $1 " " $2; d[k] += $3; u[k] += $4; if (!(k in seen)) { seen[k] = 1; keys[++m] = k } }
		END {
			for (i = 1; i <= m; i++) printf "%s %.0f %.0f\n", keys[i], d[keys[i]], u[keys[i]]
			for (i = 1; i <= n; i++) if (!(order[i] in seen)) { seen[order[i]] = 1; printf "%s %.0f %.0f\n", order[i], d[order[i]], u[order[i]] }
		}
	' "$USAGE_DEVICES_FILE" > "$USAGE_DEVICES_FILE.tmp" && mv "$USAGE_DEVICES_FILE.tmp" "$USAGE_DEVICES_FILE"
	echo "H $hour 0 0" > "$S/acc"
fi

# For the page: when the recorder last ran (a stale time means cron stopped).
echo "$now_ts" > "$S/sampled_at"

#!/bin/sh
# Records CPU and memory use once a minute for the admin dashboard's
# Router performance graph. Run by cron (99-chromefi-perf-cron). Keeps the
# last PERF_HISTORY_POINTS minutes in RAM; format: config.sh, next to
# PERF_HISTORY_FILE.

. /etc/pisowifi/config.sh

[ -d "$PERF_STATE_DIR" ] || mkdir -p "$PERF_STATE_DIR"

# CPU busy since the previous run (cron's own state, so dashboard refreshes
# don't shorten the interval). The first run only takes a baseline.
cpu="$(cpu_busy_pct "$PERF_STATE_DIR/cpu.cron")"
[ -n "$cpu" ] || exit 0

mem_t=0; mem_a=0
while read -r k v _; do
	case "$k" in
		MemTotal:) mem_t="$v" ;;
		MemAvailable:) mem_a="$v"; break ;;
	esac
done < /proc/meminfo
mem=0
[ "$mem_t" -gt 0 ] && mem=$(( (mem_t - mem_a) * 100 / mem_t ))

{
	[ -f "$PERF_HISTORY_FILE" ] && tail -n $(( PERF_HISTORY_POINTS - 1 )) "$PERF_HISTORY_FILE"
	echo "$(date +%s) $cpu $mem"
} > "$PERF_HISTORY_FILE.tmp" && mv "$PERF_HISTORY_FILE.tmp" "$PERF_HISTORY_FILE"

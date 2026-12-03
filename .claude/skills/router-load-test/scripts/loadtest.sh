#!/bin/sh
# Router load-test kit (see ../SKILL.md). Runs in WSL, from any directory:
#
#   sh loadtest.sh survey                      memory/process survey of the router
#   sh loadtest.sh stage [slots] [minutes]     copy this checkout's scripts to /tmp/perf
#                                              on the router + a test uhttpd on :8081
#   sh loadtest.sh compare                     staged vs installed: same output? how fast?
#   sh loadtest.sh profile                     time each helper the CGI calls
#   sh loadtest.sh load <phones> [port] [think] [secs] [timeout]
#                                              phones polling from this PC over the LAN
#   sh loadtest.sh cleanup                     stop the test uhttpd, delete /tmp/perf
#
# Environment: ROUTER_PASS (router root password - ask the user, never
# write it into a file), ROUTER (default 10.0.0.1), CGIS (CGIs to stage,
# default "status"), CGI (the one to load/compare, default status),
# FUNCS (for profile; ';'-separated, default: the helpers status calls).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../../.." && pwd)"
ROOTFS="$REPO/openwrt/rootfs"
ROUTER="${ROUTER:-10.0.0.1}"
CGIS="${CGIS:-status}"
CGI="${CGI:-status}"
KNOWN=/tmp/cf_known_hosts_loadtest
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# on_router <script-file>: runs it on the router as root. A temporary
# known_hosts: a reflashed router has a new host key, and the user's own
# ~/.ssh/known_hosts is never touched (delete $KNOWN after a reflash).
on_router() {
	[ -n "${ROUTER_PASS:-}" ] || { echo "Set ROUTER_PASS to the router's root password (ask the user)." >&2; exit 2; }
	command -v sshpass >/dev/null 2>&1 || { echo "sshpass is missing: sudo apt install sshpass" >&2; exit 2; }
	SSHPASS="$ROUTER_PASS" sshpass -e ssh -o ConnectTimeout=8 -o PubkeyAuthentication=no \
		-o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KNOWN" -o LogLevel=ERROR \
		root@"$ROUTER" sh -s < "$1"
}

survey() {
	cat > "$TMP/r.sh" <<'EOF'
echo "== uptime"; uptime
echo "== memory (kB)"; grep -E '^(MemTotal|MemFree|MemAvailable|Cached|Shmem|Slab|SUnreclaim|AnonPages|Committed_AS)' /proc/meminfo
echo "== reserve: min_free_kbytes=$(cat /proc/sys/vm/min_free_kbytes)  (the kernel kills processes as free memory nears this)"
echo "== /tmp (RAM)"; df -k /tmp | tail -1
echo "== top processes by RSS (kB)"
for p in /proc/[0-9]*; do
	r=$(sed -n 's/^VmRSS:[^0-9]*\([0-9]*\).*/\1/p' $p/status 2>/dev/null)
	[ -n "$r" ] && echo "$r $(sed -n 's/^Name:\t//p' $p/status) $(tr '\0' ' ' < $p/cmdline 2>/dev/null | cut -c1-70)"
done | sort -rn | head -15
echo "== processes: $(ls /proc | grep -c '^[0-9]')"
echo "== conntrack: $(cat /proc/sys/net/netfilter/nf_conntrack_count) of $(cat /proc/sys/net/netfilter/nf_conntrack_max)"
echo "== uhttpd: max_requests=$(uci -q get uhttpd.main.max_requests) max_connections=$(uci -q get uhttpd.main.max_connections)"
echo "== out-of-memory kills in the log: $(logread | grep -ciE 'out of memory|oom-kill')"
EOF
	on_router "$TMP/r.sh"
}

stage() {
	slots="${1:-10}"; minutes="${2:-10}"
	{
		echo 'rm -rf /tmp/perf; mkdir -p /tmp/perf/www/cgi-bin'
		for f in config.sh cgi-common.sh license.sh admin-common.sh; do
			echo "cat > /tmp/perf/$f <<'CF_STAGE_EOF'"; cat "$ROOTFS/etc/pisowifi/$f"; echo CF_STAGE_EOF
		done
		for c in $CGIS; do
			echo "cat > /tmp/perf/www/cgi-bin/$c <<'CF_STAGE_EOF'"; cat "$ROOTFS/www/cgi-bin/$c"; echo CF_STAGE_EOF
		done
		cat <<EOF
cd /tmp/perf
sed -i -E 's#/etc/pisowifi/(config|license|cgi-common|admin-common)\.sh#/tmp/perf/\1.sh#g' *.sh www/cgi-bin/*
chmod +x www/cgi-bin/*
for p in \$(pgrep -f "uhttpd -f -p 0.0.0.0:8081"); do kill \$p; done
sleep 1
# Stops itself (and deletes /tmp/perf) after $minutes minutes even if cleanup is forgotten.
( uhttpd -f -p 0.0.0.0:8081 -h /tmp/perf/www -x /cgi-bin -n $slots -N 100 -t 60 -T 30 -k 20 -A 1 & pid=\$!; sleep $((minutes * 60)); kill \$pid; rm -rf /tmp/perf ) >/dev/null 2>&1 </dev/null &
sleep 1
netstat -ltn | grep -q ':8081 ' && echo "staged: $CGIS on :8081, $slots scripts at a time, for $minutes min (live portal on :80 untouched)" || echo "test uhttpd did not start"
EOF
	} > "$TMP/r.sh"
	on_router "$TMP/r.sh"
}

compare() {
	cat > "$TMP/r.sh" <<EOF
CGI=$CGI
EOF
	cat >> "$TMP/r.sh" <<'EOF'
[ -x /tmp/perf/www/cgi-bin/$CGI ] || { echo "stage first"; exit 1; }
export REQUEST_METHOD=GET QUERY_STRING=
up() { cut -d' ' -f1 /proc/uptime; }
clients="$(awk 'NR>1 && $6=="br-lan" && $3!="0x0" {print $1}' /proc/net/arp) 10.0.99.99 127.0.0.1"
same=1
for ip in $clients; do
	export REMOTE_ADDR=$ip
	a="$(sh /www/cgi-bin/$CGI 2>&1)"; b="$(sh /tmp/perf/www/cgi-bin/$CGI 2>&1)"
	if [ "$a" = "$b" ]; then echo "same  $ip"; else echo "DIFF  $ip"; echo " installed: $a"; echo " staged:    $b"; same=0; fi
done
echo "== time per request, run directly (10 runs each)"
for ip in $clients; do
	export REMOTE_ADDR=$ip
	for v in /www/cgi-bin/$CGI /tmp/perf/www/cgi-bin/$CGI; do
		t0=$(up); i=0; while [ $i -lt 10 ]; do sh $v >/dev/null 2>&1; i=$((i+1)); done; t1=$(up)
		awk -v a=$t0 -v b=$t1 -v v=$v -v ip=$ip 'BEGIN { printf "%-15s %-32s %5.0f ms\n", ip, v, (b - a) * 100 }'
	done
done
[ $same = 1 ] && echo "OUTPUT IDENTICAL" || echo "OUTPUT DIFFERS"
EOF
	on_router "$TMP/r.sh"
}

profile() {
	funcs="${FUNCS:-mac_for_ip \$ip;is_blocked \$mac;tier_for_pesos 10;voucher_mbps \$mac;paused_read \$mac;wan_is_up;pause_allowed}"
	{
		echo "CGI=$CGI"
		printf 'FUNCS=%s\n' "'$funcs'"
		cat <<'EOF'
base=/etc/pisowifi; www=/www
[ -d /tmp/perf ] && { base=/tmp/perf; www=/tmp/perf/www; echo "(profiling the staged copy)"; }
# A connected client, preferably one with a session.
ses=$(ls /tmp/pisowifi/sessions 2>/dev/null | head -1 | tr '-' ':')
ip=$(awk -v m="$ses" 'NR>1 && $4==m && $3!="0x0" {print $1; exit}' /proc/net/arp)
[ -n "$ip" ] || ip=$(awk 'NR>1 && $6=="br-lan" && $3!="0x0" {print $1; exit}' /proc/net/arp)
export REQUEST_METHOD=GET QUERY_STRING= REMOTE_ADDR=$ip
echo "client $ip (session: ${ses:-none})"
up() { cut -d' ' -f1 /proc/uptime; }
t() { t0=$(up); i=0; while [ $i -lt 10 ]; do eval "$1" >/dev/null 2>&1; i=$((i+1)); done; t1=$(up)
	awk -v a=$t0 -v b=$t1 -v w="$2" 'BEGIN { printf "%6.1f ms  %s\n", (b - a) * 100, w }'; }
t "sh $www/cgi-bin/$CGI" "whole $CGI"
t "sh -c :" "starting a shell"
t "sh -c '. $base/cgi-common.sh'" "sourcing cgi-common.sh (+config.sh, license.sh)"
. $base/cgi-common.sh >/dev/null 2>&1
mac="$(mac_for_ip "$ip")"
IFS=';'; for f in $FUNCS; do IFS=' '; t "x=\$($f)" "$(eval echo "$f")"; done
EOF
	} > "$TMP/r.sh"
	on_router "$TMP/r.sh"
}

load() {
	phones="${1:?phones}"; port="${2:-80}"; think="${3:-4}"; secs="${4:-30}"; timeout="${5:-60}"
	url="http://$ROUTER:$port/cgi-bin/$CGI"
	cat > "$TMP/sampler.sh" <<EOF
min=999999; maxp=0; end=\$(( \$(date +%s) + $secs ))
while [ \$(date +%s) -lt \$end ]; do
	a=\$(sed -n 's/^MemAvailable:[^0-9]*\([0-9]*\).*/\1/p' /proc/meminfo)
	p=0; for d in /proc/[0-9]*; do p=\$((p + 1)); done # no ls: processes exit mid-listing
	[ "\$a" -lt "\$min" ] && min=\$a; [ "\$p" -gt "\$maxp" ] && maxp=\$p
	sleep 1
done
echo "router: lowest MemAvailable \${min} kB, most processes \$maxp, load \$(cut -d' ' -f1-3 /proc/loadavg), oom kills in log \$(logread | grep -ciE 'out of memory|oom-kill')"
EOF
	on_router "$TMP/sampler.sh" > "$TMP/router.txt" 2>&1 &
	sampler=$!
	end=$(( $(date +%s) + secs ))
	i=0
	while [ $i -lt "$phones" ]; do
		(
			# Phones don't all start on the same second.
			sleep "$(awk -v r=$i 'BEGIN { srand(r); printf "%.2f", rand() * 4 }')"
			last=$(date +%s.%N); maxgap=0; ok=0; gaveup=0
			while [ "$(date +%s)" -lt $end ]; do
				r=$(curl -s -o /dev/null -m "$timeout" -w '%{http_code} %{time_total}' "$url")
				if [ "${r%% *}" = 200 ]; then
					now=$(date +%s.%N); ok=$((ok + 1))
					echo "${r#* }" >> "$TMP/times"
					maxgap=$(awk -v a=$last -v b=$now -v m=$maxgap 'BEGIN { g = b - a; print (g > m) ? g : m }')
					last=$now
					[ "$think" != 0 ] && sleep "$think"
				else
					gaveup=$((gaveup + 1))
				fi
			done
			echo "$ok $gaveup $maxgap"
		) >> "$TMP/phones" &
		i=$((i + 1))
	done
	wait
	echo "$phones phones on :$port/$CGI, polling every ${think}s for ${secs}s:"
	[ -s "$TMP/times" ] || : > "$TMP/times"
	sort -n "$TMP/times" | awk -v secs="$secs" '
		{ a[NR] = $1 }
		END {
			if (NR == 0) { print "  no answers at all"; exit }
			p95 = int(NR * 0.95); if (p95 < 1) p95 = 1
			printf "  answers %d (%.1f/s): typical %.0f ms, 95%% within %.0f ms, slowest %.0f ms\n", NR, NR / secs, a[int((NR + 1) / 2)] * 1000, a[p95] * 1000, a[NR] * 1000
		}'
	sort -k3 -n "$TMP/phones" | awk -v think="$think" '
		{ g[NR] = $3; to += $2 }
		END { printf "  longest wait between fresh answers (incl. the %ss poll gap): typical phone %.1fs, worst phone %.1fs; gave up %d times\n", think, g[int((NR + 1) / 2)], g[NR], to }'
	wait "$sampler" 2>/dev/null
	sed 's/^/  /' "$TMP/router.txt"
}

cleanup() {
	cat > "$TMP/r.sh" <<'EOF'
for p in $(pgrep -f "uhttpd -f -p 0.0.0.0:8081"); do kill $p; done
rm -rf /tmp/perf
sleep 1
netstat -ltn | grep -q ':8081 ' && echo "test uhttpd still running" || echo "clean: no test uhttpd, no /tmp/perf"
EOF
	on_router "$TMP/r.sh"
}

cmd="${1:-}"; [ $# -gt 0 ] && shift
case "$cmd" in
	survey|stage|compare|profile|load|cleanup) "$cmd" "$@" ;;
	*) sed -n '2,16p' "$0"; exit 1 ;;
esac

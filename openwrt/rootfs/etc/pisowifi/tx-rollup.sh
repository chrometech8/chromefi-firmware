#!/bin/sh
# Daily summaries of the transaction log, and its size cap. Sourced by
# usage-sample.sh (cron, every 5 minutes) after config.sh; file formats
# next to TX_DAILY_FILE in config.sh.
#
# tx_rollup: once a day, after midnight, adds a summary line for every
#   finished day the summaries don't cover yet. Cheap the rest of the time
#   (it only looks at the last summary line).
# tx_prune: drops summarized days from the front of the log once it holds
#   more than TX_KEEP_DAYS days or TX_KEEP_LINES lines (with some slack, so
#   the log is rewritten about weekly, not daily - flash wear).
#
# Both stream the log through awk and never hold it in memory: this router
# has ~16 MB of free RAM in all.

# Local midnight today and the UTC offset, as "<offset secs> <today start>".
_tx_today() {
	_txt_tz="$(date +%z 2>/dev/null)"
	case "$_txt_tz" in [+-][0-9][0-9][0-9][0-9]) ;; *) _txt_tz="+0000" ;; esac
	awk -v now="$1" -v tz="$_txt_tz" 'BEGIN {
		off = (substr(tz, 1, 1) == "-" ? -1 : 1) * (substr(tz, 2, 2) * 3600 + substr(tz, 4, 2) * 60)
		print off, int((now + off) / 86400) * 86400 - off
	}'
}

tx_rollup() {
	[ -s "$TRANSACTIONS_LOG" ] || return 0
	_txr_now="$(date +%s)"
	set -- $(_tx_today "$_txr_now")
	_txr_off="$1"
	_txr_today="$2"
	_txr_rolled="$(tx_rolled_until)"
	# Nothing new to summarize until a day has finished.
	[ "$_txr_rolled" -gt 0 ] && [ "$_txr_rolled" -ge "$_txr_today" ] && return 0
	# The clock must be right: a router without a battery clock boots at an
	# old date until NTP syncs, and summarizing then would file days wrongly.
	_txr_last="$(tail -n 1 "$TRANSACTIONS_LOG")"
	_txr_last="${_txr_last%% *}"
	case "$_txr_last" in '' | *[!0-9]*) _txr_last=0 ;; esac
	[ "$_txr_last" -gt $(( _txr_now + 300 )) ] && return 0

	_txr_new="$STATE_DIR/.tx_daily_new.$$"
	awk -v now="$_txr_now" -v off="$_txr_off" -v T="$_txr_today" -v rolled="$_txr_rolled" -v rates="$RATES_FILE" '
		function day(t) { return int((t + off) / 86400) * 86400 - off }
		function csv24(a, ds,    h, s) { s = ""; for (h = 0; h < 24; h++) s = s (h ? "," : "") (a[ds, h] + 0); return s }
		BEGIN { ns = 0 }
		FILENAME == rates { if ($1 != "") price[$2 * 60] = $1 + 0; next }
		{
			t = $1 + 0; src = $2; mac = $3; secs = $5 + 0
			if (t <= 0) next
			# Sessions (same rebuild as the dashboard): a payment while the
			# device still has time extends its session. Every line counts
			# here, so a session started yesterday and extended today has
			# its full length.
			if ((mac in cur) && send[cur[mac]] > t) send[cur[mac]] += secs
			else { cur[mac] = ns; sst[ns] = t; send[ns] = t + secs; ns++ }

			if (t < rolled || t >= T) next
			ds = day(t)
			seen[ds] = 1
			if (!(ds in fst) || t < fst[ds]) fst[ds] = t
			h = int(((t + off) % 86400) / 3600)
			if (src == "coin") {
				p = $4 + 0
				rev[ds] += p; ctx[ds]++; hr[ds, h] += p; ht[ds, h]++
				if (!((ds, p) in den)) dl[ds] = dl[ds] (dl[ds] == "" ? "" : ",") p
				den[ds, p]++
				if ($6 ~ /^[0-9]+$/) {
					c = $6 + 0
					if (!((ds, c) in cc)) cl[ds] = cl[ds] (cl[ds] == "" ? "" : ",") c
					cc[ds, c]++; cr[ds, c] += p; cs[ds, c] += secs
					if (t > clast[ds, c]) clast[ds, c] = t
				}
			} else if (src == "voucher") {
				# Its own price (6th field), else the rate price.
				vtx[ds]++; vval[ds] += ($6 ~ /^[0-9]+$/) ? $6 + 0 : price[secs] + 0; ht[ds, h]++
			}
		}
		END {
			for (n = 0; n < ns; n++) {
				if (sst[n] < rolled || sst[n] >= T) continue
				ds = day(sst[n]); seen[ds] = 1
				sess[ds]++
				if (send[n] > sst[n]) { dn[ds]++; dsum[ds] += (send[n] < now ? send[n] : now) - sst[n] }
			}
			start = rolled
			if (start == 0) for (ds in seen) if (start == 0 || ds + 0 < start) start = ds + 0
			if (start == 0) exit
			for (ds = start; ds < T; ds += 86400) {
				# A day without transactions gets no line (readers count a
				# missing day as zero), except the last finished day, which
				# marks how far summaries reach (tx_rolled_until): then a
				# short one. Lines are kept for good, and a router without a
				# battery clock that jumps months ahead when NTP syncs would
				# otherwise file a full line of zeros for every day skipped.
				if (!(ds in seen)) {
					if (ds + 86400 >= T) printf "%d 0 0 0 0 0 0 0 0 - - - -\n", ds
					continue
				}
				dens = "-"
				if (dl[ds] != "") {
					dens = ""; m = split(dl[ds], k, ",")
					for (i = 1; i <= m; i++) dens = dens (i > 1 ? "," : "") k[i] ":" den[ds, k[i]]
				}
				camps = "-"
				if (cl[ds] != "") {
					camps = ""; m = split(cl[ds], k, ",")
					for (i = 1; i <= m; i++) { c = k[i]; camps = camps (i > 1 ? "," : "") c ":" cc[ds, c] ":" cr[ds, c] ":" cs[ds, c] ":" clast[ds, c] }
				}
				printf "%d %d %d %d %d %d %d %d %d %s %s %s %s\n", ds, rev[ds], ctx[ds], vtx[ds], vval[ds], sess[ds], dsum[ds], dn[ds], fst[ds], csv24(hr, ds), csv24(ht, ds), dens, camps
			}
		}
	' "$RATES_FILE" "$TRANSACTIONS_LOG" > "$_txr_new" || { rm -f "$_txr_new"; return 1; }

	if [ -s "$_txr_new" ]; then
		# Written whole and renamed, so a power cut can't leave half a line.
		{ [ -f "$TX_DAILY_FILE" ] && cat "$TX_DAILY_FILE"; cat "$_txr_new"; } > "$TX_DAILY_FILE.tmp" &&
			mv "$TX_DAILY_FILE.tmp" "$TX_DAILY_FILE"
	fi
	rm -f "$_txr_new"
}

tx_prune() {
	[ -s "$TRANSACTIONS_LOG" ] || return 0
	_txp_rolled="$(tx_rolled_until)"
	# Only summarized days may go.
	[ "$_txp_rolled" -gt 0 ] || return 0
	_txp_now="$(date +%s)"
	_txp_cutoff=$(( _txp_now - TX_KEEP_DAYS * 86400 ))
	read -r _txp_oldest _ < "$TRANSACTIONS_LOG"
	case "$_txp_oldest" in '' | *[!0-9]*) _txp_oldest=0 ;; esac
	_txp_total="$(wc -l < "$TRANSACTIONS_LOG")"
	# Slack: a week past the age limit, or TX_PRUNE_SLACK lines past the line limit.
	[ "$_txp_oldest" -lt $(( _txp_cutoff - 7 * 86400 )) ] || [ "$_txp_total" -gt $(( TX_KEEP_LINES + TX_PRUNE_SLACK )) ] || return 0

	{
		flock -x 9 2>/dev/null
		_txp_total="$(wc -l < "$TRANSACTIONS_LOG")"
		# Keep everything from the first line that is either not summarized
		# yet, or both recent enough and within the newest TX_KEEP_LINES.
		# Only a prefix is dropped, so ids (base + line number) still match.
		if awk -v rolled="$_txp_rolled" -v cutoff="$_txp_cutoff" -v skip=$(( _txp_total - TX_KEEP_LINES )) '
			!keep && ($1 + 0 >= rolled || ($1 + 0 >= cutoff && NR > skip)) { keep = 1 }
			keep { print }
		' "$TRANSACTIONS_LOG" > "$TRANSACTIONS_LOG.tmp"; then
			_txp_kept="$(wc -l < "$TRANSACTIONS_LOG.tmp")"
			_txp_base=0
			[ -f "$TX_ID_BASE_FILE" ] && read -r _txp_base < "$TX_ID_BASE_FILE"
			case "$_txp_base" in '' | *[!0-9]*) _txp_base=0 ;; esac
			echo $(( _txp_base + _txp_total - _txp_kept )) > "$TX_ID_BASE_FILE.tmp" &&
				mv "$TX_ID_BASE_FILE.tmp" "$TX_ID_BASE_FILE" &&
				mv "$TRANSACTIONS_LOG.tmp" "$TRANSACTIONS_LOG"
			logger -t chromefi "transaction log: kept $_txp_kept of $_txp_total lines (older days are in the daily summaries)"
		fi
		rm -f "$TRANSACTIONS_LOG.tmp"
	} 9>> "$TX_LOCK"
}

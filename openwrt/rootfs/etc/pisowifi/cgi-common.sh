#!/bin/sh
# Sourced by every cgi-bin script. Provides query-string parsing and a
# JSON response header. CGI scripts run under uhttpd, which sets
# QUERY_STRING / REMOTE_ADDR in the environment per the CGI spec.

. /etc/pisowifi/config.sh
. /etc/pisowifi/license.sh

# qs_get <name> -> prints the value of QUERY_STRING param <name>.
# Params used by this project (mac, amount, secret) never need characters
# outside [A-Za-z0-9:_-], so this intentionally skips full percent-decoding.
qs_get() {
	name="$1"
	echo "$QUERY_STRING" | tr '&' '\n' | awk -F= -v k="$name" '$1==k {print substr($0, length(k)+2); exit}'
}

json_header() {
	printf 'Content-Type: application/json\r\n\r\n'
}

sanitize_mac() {
	echo "$1" | tr 'A-Z' 'a-z' | tr -cd 'a-f0-9:'
}

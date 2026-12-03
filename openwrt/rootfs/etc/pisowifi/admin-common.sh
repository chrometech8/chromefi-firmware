#!/bin/sh
# Sourced by admin dashboard cgi-bin scripts. Session auth is deliberately
# simple (random token in a /tmp file, not uhttpd's own auth) so we have
# full control over login/logout without relying on uhttpd config quirks.

. /etc/pisowifi/cgi-common.sh

SESSION_TTL_SECS=28800 # 8 hours

sha256_hex() {
	printf '%s' "$1" | sha256sum | awk '{print $1}'
}

random_token() {
	head -c 32 /dev/urandom | sha256sum | awk '{print $1}'
}

cookie_value() {
	# Cookie: a=1; pwadmin=XYZ; b=2
	# Shell only, as qs_get (cgi-common.sh): this runs on every admin request.
	_cv_ifs="$IFS"; IFS=';'; set -f
	for _cv in $HTTP_COOKIE; do
		while :; do case "$_cv" in ' '*) _cv="${_cv# }" ;; *) break ;; esac; done
		case "$_cv" in "$1="*)
			IFS="$_cv_ifs"; set +f
			_cv="${_cv#*=}"
			echo "${_cv%%=*}"
			return 0
			;;
		esac
	done
	IFS="$_cv_ifs"; set +f
}

create_admin_session() {
	token="$(random_token)"
	echo "$token $(( $(now) + SESSION_TTL_SECS ))" > "$ADMIN_SESSION_FILE"
	# SameSite=Strict: the browser never attaches this cookie to a request
	# started by another site, so a malicious page can't drive admin
	# endpoints (save settings, vouchers, firmware) with the owner's session.
	printf 'Set-Cookie: pwadmin=%s; Path=/; HttpOnly; SameSite=Strict\r\n' "$token"
}

destroy_admin_session() {
	rm -f "$ADMIN_SESSION_FILE"
	printf 'Set-Cookie: pwadmin=deleted; Path=/; Max-Age=0; HttpOnly; SameSite=Strict\r\n'
}

# Exits the CGI script with a 401 JSON body if the caller isn't logged in.
require_admin_auth() {
	token="$(cookie_value pwadmin)"
	if [ -z "$token" ] || [ ! -f "$ADMIN_SESSION_FILE" ]; then
		json_header
		echo '{"status":"error","message":"not authenticated"}'
		exit 0
	fi
	read -r stored_token stored_expiry < "$ADMIN_SESSION_FILE"
	if [ "$token" != "$stored_token" ] || [ "$stored_expiry" -le "$(now)" ]; then
		json_header
		echo '{"status":"error","message":"session expired"}'
		exit 0
	fi
}

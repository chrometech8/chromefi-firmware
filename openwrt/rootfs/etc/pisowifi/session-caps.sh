#!/bin/sh
# Every minute from cron (99-chromefi-caps-cron): gives paid devices whose
# speed cap went missing (address unknown at boot, or changed since) their
# cap back. See session_caps_reconcile in config.sh.
. /etc/pisowifi/config.sh

# Nothing to do before the firewall table exists (early boot, or a reload
# in progress: gen-nft.sh re-admits everyone itself).
nft list table inet pisowifi >/dev/null 2>&1 || exit 0

exec 9>"$STATE_DIR/session-caps.lock"
flock -n 9 || exit 0

session_caps_reconcile

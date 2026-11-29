#!/bin/sh
# Periodic background re-validation of an already-activated license -
# NOT a cgi-bin script, run standalone from cron (see
# /etc/uci-defaults/99-chromefi-license-cron). Catches a license being
# revoked/suspended from ChromeFi Manager after activation even if nobody
# ever opens the admin System page (which also triggers the same check on
# its own, immediately, via cgi-bin/license-status - see license.sh's
# license_remote_check). 15s timeout here since a cron job can afford to
# be patient; the page-load path uses a shorter one instead.

. /etc/pisowifi/config.sh
. /etc/pisowifi/license.sh

license_remote_check 15

# Retries registering this device's trial start with ChromeFi Manager if
# license_init_trial's own attempt had no WAN to work with at the time -
# see license_resync_trial_if_needed's own comment for why this matters
# (closing the "factory-reset for a fresh trial" loophole for a device
# that just happened to be offline at that exact moment).
license_resync_trial_if_needed

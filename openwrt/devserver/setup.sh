#!/bin/sh
# One-time setup, run in WSL (needs sudo once - fully reversible with
# `sudo rm -rf /etc/pisowifi` afterwards).
#
# Our cgi-bin scripts `. /etc/pisowifi/foo.sh` with an absolute path, so
# testing them unmodified means that path has to resolve to the real repo
# scripts. This symlinks them in rather than copying, so editing a script
# in the repo takes effect on the next request with no re-setup needed.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
PISOWIFI_SRC="$HERE/../rootfs/etc/pisowifi"

sudo mkdir -p /etc/pisowifi
# Owned by you, not root: on the real router these cgi-bin scripts run as
# root and can mkdir/write under /etc/pisowifi freely (e.g. the data/
# subdir for vouchers/transactions). Here they run as your own user, so
# the directory needs to actually be writable by you.
sudo chown "$(id -u):$(id -g)" /etc/pisowifi

for f in "$PISOWIFI_SRC"/*.sh; do
	ln -sf "$f" "/etc/pisowifi/$(basename "$f")"
done

echo "Linked:"
ls -l /etc/pisowifi

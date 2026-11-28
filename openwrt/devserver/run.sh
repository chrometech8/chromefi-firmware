#!/bin/sh
# Serves the real cgi-bin scripts locally (both portal and admin API),
# no router/flash needed. The frontend's `npm run dev` proxies /cgi-bin
# requests here - see frontend/vite.config.ts.
# Run in WSL: ./setup.sh once, then ./run.sh each time.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"

if [ ! -d /etc/pisowifi ]; then
	echo "Run ./setup.sh first (one-time, needs sudo)." >&2
	exit 1
fi

export PATH="$HERE/stubs:$PATH"
export UCI_DEV_STATE="$HERE/.state"
export UCI_SEED_PISOWIFI="$HERE/../rootfs/etc/config/pisowifi"

python3 "$HERE/server.py" "$HERE/../rootfs/www" 8090

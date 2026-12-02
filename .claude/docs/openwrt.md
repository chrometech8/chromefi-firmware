# OpenWrt router (`openwrt/`)

- `rootfs/` is overlaid onto the image: `etc/pisowifi/*.sh` are shared helpers (`cgi-common.sh`, `admin-common.sh`, `license*.sh`, `gen-nft.sh`), `www/cgi-bin/*` are the portal and admin API endpoints (POSIX `sh`, no bash), config lives in UCI (`etc/config/pisowifi`).
- `frontend/` is the captive portal and admin UI (Vite + React + TypeScript). `npm run dev` proxies `/cgi-bin` to the devserver; `npm run build` type-checks and builds.
- `image/build-image.sh` builds the sysupgrade image with the OpenWrt Image Builder; `image/VERSION` is the image version.
- `tools/` holds on-device install/provision scripts.
- Clients always reach the portal/admin at `10.0.0.1` (`PORTAL_ADDR` in `config.sh`). If the WAN upstream also uses 10.0.0.x, `etc/pisowifi/lan-guard.sh` (run from `etc/hotplug.d/iface/30-chromefi-lan-guard`) moves the real LAN to `172.31.88.0/24`, and moves it back when the clash is gone. `gen-nft.sh` redirects `10.0.0.1` to the router itself, so that address keeps working either way. Don't hardcode the LAN IP anywhere else; the ESP32 talks to its DHCP gateway (`ROUTER_API_HOST "auto"`).

## Devserver

`devserver/` runs the real `cgi-bin` scripts locally with stubbed `uci` / `ubus` / `jsonfilter` (`devserver/stubs/`) on port 8090. In WSL: `./setup.sh` once (needs sudo), then `./run.sh`. State is kept in `devserver/.state/` (gitignored). A single endpoint can also be exercised directly by setting the CGI env vars (`REQUEST_METHOD`, `QUERY_STRING`, ...) and invoking the script with the stubs on `PATH`.

`devserver/syntax_check.sh` runs `sh -n` over every CGI, helper, init script and uci-default in this checkout.

## Conventions

CGI scripts are BusyBox `ash`: no bashisms, no arrays, no `[[ ]]`. Source the shared helpers instead of duplicating logic between endpoints. Every endpoint returns JSON with the correct `Content-Type` header, including on errors.

The local `chromefi/openwrt/` folder outside this repo is an untracked working copy; this repo is canonical. If both are being edited, keep them in sync deliberately rather than assuming.

# OpenWrt router (`openwrt/`)

- `rootfs/` is overlaid onto the image: `etc/pisowifi/*.sh` are shared helpers (`cgi-common.sh`, `admin-common.sh`, `license*.sh`, `gen-nft.sh`), `www/cgi-bin/*` are the portal and admin API endpoints (POSIX `sh`, no bash), config lives in UCI (`etc/config/pisowifi`).
- `frontend/` is the captive portal and admin UI (Vite + React + TypeScript). `npm run dev` proxies `/cgi-bin` to the devserver; `npm run build` type-checks and builds.
- `image/build-image.sh` builds the sysupgrade image with the OpenWrt Image Builder; `image/VERSION` is the image version.
- `tools/` holds on-device install/provision scripts.

## Devserver

`devserver/` runs the real `cgi-bin` scripts locally with stubbed `uci` / `ubus` / `jsonfilter` (`devserver/stubs/`) on port 8090. In WSL: `./setup.sh` once (needs sudo), then `./run.sh`. State is kept in `devserver/.state/` (gitignored). A single endpoint can also be exercised directly by setting the CGI env vars (`REQUEST_METHOD`, `QUERY_STRING`, ...) and invoking the script with the stubs on `PATH`.

`devserver/syntax_check.sh` runs `sh -n` over every CGI and helper; note its `ROOT` is hardcoded to a local path, adjust it to this checkout before running.

## Conventions

CGI scripts are BusyBox `ash`: no bashisms, no arrays, no `[[ ]]`. Source the shared helpers instead of duplicating logic between endpoints. Every endpoint returns JSON with the correct `Content-Type` header, including on errors.

The local `chromefi/openwrt/` folder outside this repo is an untracked working copy; this repo is canonical. If both are being edited, keep them in sync deliberately rather than assuming.

# OpenWrt router (`openwrt/`)

- `rootfs/` is overlaid onto the image: `etc/pisowifi/*.sh` are shared helpers (`cgi-common.sh`, `admin-common.sh`, `license*.sh`, `gen-nft.sh`), `www/cgi-bin/*` are the portal and admin API endpoints (POSIX `sh`, no bash), config lives in UCI (`etc/config/pisowifi`).
- `frontend/` is the captive portal and admin UI (Vite + React + TypeScript). `npm run dev` proxies `/cgi-bin` to the devserver; `npm run build` type-checks and builds.
- `image/build-image.sh` builds the Comfast EW-71 sysupgrade image with the OpenWrt Image Builder; `image/VERSION` is its version.
- `boards/oap300/` builds the same system for the Netis OAP300 (RTL8197F, 8 MB flash) from source: `build.sh` (WSL or Linux, `OAP300_DEV=1` adds WAN SSH for the bench, never for a release) layers the RX23302 OpenWrt port, then this board's DTS, kernel patches, image script and fixes, then `rootfs/` + `frontend/dist`. Its own version is `boards/oap300/VERSION`. Outputs `image/output/chromefi-oap300-v<version>-{sysupgrade,recovery}.bin`. Details and bring-up history: `netis-oap300/PLAN.md` outside this repo.
- Shared code must work on both boards. `config.sh` has the board helpers: `chromefi_device_model` (`comfast_ew71` / `netis_oap300`, sent to Manager with every license check, trial report and heartbeat, and used for the update URL), and `wifi_ifaces_up` / `wifi_client_total`, which read nl80211 (`iw`) on the EW-71 and the Realtek driver's `/proc/wlanX/sta_info` on the OAP300 (no nl80211, no `iw`, no `iwinfo`). Don't call `iw` or `iwinfo` directly.
- The OAP300 has ~560 KiB of overlay in all, so anything written to `/etc/pisowifi/data` must stay small; image uploads go through `overlay_room_for` (keeps `OVERLAY_RESERVE_KB` free). Its image has no package manager.
- `tools/` holds on-device install/provision scripts.
- Clients always reach the portal/admin at `10.0.0.1` (`PORTAL_ADDR` in `config.sh`). If the WAN upstream also uses 10.0.0.x, `etc/pisowifi/lan-guard.sh` (run from `etc/hotplug.d/iface/30-chromefi-lan-guard`) moves the real LAN to `172.31.88.0/24`, and moves it back when the clash is gone. `gen-nft.sh` redirects `10.0.0.1` to the router itself, so that address keeps working either way. Don't hardcode the LAN IP anywhere else; the ESP32 talks to its DHCP gateway (`ROUTER_API_HOST "auto"`).

## Devserver

`devserver/` runs the real `cgi-bin` scripts locally with stubbed `uci` / `ubus` / `jsonfilter` (`devserver/stubs/`) on port 8090. In WSL: `./setup.sh` once (needs sudo), then `./run.sh`. State is kept in `devserver/.state/` (gitignored). A single endpoint can also be exercised directly by setting the CGI env vars (`REQUEST_METHOD`, `QUERY_STRING`, ...) and invoking the script with the stubs on `PATH`.

`devserver/syntax_check.sh` runs `sh -n` over every CGI, helper, init script and uci-default in this checkout.

## Security model

The guest WiFi is open, so every customer shares the LAN with the router's services. `rootfs/etc/uci-defaults/99-chromefi-security` (also re-runs after every sysupgrade) and `gen-nft.sh` enforce:

- Root has ChromeTech's support password (SHA-512 hash in `99-chromefi-security`, re-applied on every update). SSH password login stays on; the `bridge chromefi_guard` table drops port 22 from WiFi ports, so SSH is wired-port only (needs `kmod-nft-bridge`). The owner can lift that from System → Features & Access → SSH over WiFi (`ssh_wifi_enabled`, off by default, not kept by a factory reset; `config.sh ssh_wifi_apply` loads or drops the guard), for a technician without a cable. Don't bake personal SSH keys into the image.
- Code lock: `/etc/init.d/chromefi-codelock` read-only bind-mounts `/www` and the ChromeFi scripts from `/rom` at boot, so edits on a unit fail and modified copies are ignored and logged (`logread | grep codelock`). Code changes ship only via a new image, never by copying files onto a unit. `build-image.sh` sets exec bits because the ROM copies can't be chmod'ed. `/etc/config` and `/etc/pisowifi/data/` stay writable.
- Guest and ESP32-link WiFi use `isolate` + `bridge_isolate`: customers can reach the router, never each other or the ESP32.
- New shared secrets must pass `secret_is_weak` (16+ chars, not a MAC). The Flasher generates random 24-char ones. Never derive a secret from anything observable.
- Admin login locks a client IP for 5 minutes after 5 wrong passwords; the session cookie is `SameSite=Strict`. The default `admin` password is intentional; don't force a change.

## Hardware recovery

Every EW-71 in the fleet is CF-EW71 v2 with Puya flash (JEDEC `85 20 18`), which no published COMFAST stock kernel supports: flashing a downloaded COMFAST image bricks them (kernel panic, no network). The only good stock image is `CF-EW71-stock-PUYA.bin` (dumped from a factory-fresh unit on 2026-12-04, in `D:\Desktop\chrometech\comfast-backups\`, outside git). The Flasher's Chromefi-rts tool tab (`flasher/app/rts.py`) puts a running ChromeFi unit back on it over SSH. It's for admin and technician accounts only, and only for a licensed, active machine: Manager's `/api/downloads/stock/` checks both. It frees the license in Manager right before flashing. `openwrt/tools/recovery/chromefi_to_stock.py` is the same tool as a staff-only script. Bricked units recover over UART + U-Boot TFTP; U-Boot runs at ~121400 baud and only uses the WAN port. Never write one unit's ART (MACs, radio calibration) to another. Stock's upgrade page always carries its settings into ChromeFi; `rootfs/lib/preinit/79_chromefi_vendor_config` discards a bundle with COMFAST-only files and no `etc/config/pisowifi`, and keeps ChromeFi's own update bundles. Preinit hooks get the hook name as `$1`. Runbook and tools: `openwrt/tools/recovery/README.md`.

Netis OAP300: no second firmware bank, but the bootloader has a recovery page that takes a file even when nothing boots: hold Reset (under the ports) while powering on, PC on the LAN port at 192.168.1.66, upload `chromefi-oap300-v*-recovery.bin` at http://192.168.1.6 (`netis-oap300/tools/recovery/upload_recovery.py`). That is also the first install from stock. Its image layout (kernel at 0x35000, rootfs at 0x2F0000 with the bootloader's sum in the last 2 bytes of its final 4K block, overlay split off right after) is fixed by what the bootloader scans for: change it only with `boards/oap300/scripts/oap300-image.py`, the DTS and `platform.sh` together. Never write one unit's `netis` hw block (MACs, calibration) to another.

## Conventions

CGI scripts are BusyBox `ash`: no bashisms, no arrays, no `[[ ]]`. Source the shared helpers instead of duplicating logic between endpoints. Every endpoint returns JSON with the correct `Content-Type` header, including on errors.

The local `chromefi/openwrt/` folder outside this repo is an untracked working copy; this repo is canonical. If both are being edited, keep them in sync deliberately rather than assuming.

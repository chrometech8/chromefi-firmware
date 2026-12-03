# chromefi-firmware

Builds the ChromeFi PisoWifi router image (`openwrt/`), the ESP32
coinslot firmware (`esp32/pisowifi_coinslot/`), and the ChromeFi Flasher
desktop app (`flasher/`) -- and publishes finished builds straight to
ChromeFi Manager, no manual admin upload.

## Releasing a new build

All three releases are manual (`workflow_dispatch`) -- shipping new
firmware or a new build of the app customers use to flash hardware isn't
a routine web redeploy, so publishing is a deliberate action:

- **Actions -> release-openwrt -> Run workflow** -- builds the router
  sysupgrade `.bin` (Image Builder, not a full source build -- a few
  minutes, not hours) and uploads it.
- **Actions -> release-esp32 -> Run workflow** -- builds the ESP32
  firmware (PlatformIO) and uploads it as a zip (bootloader/partitions/
  boot_app0/firmware `.bin`s + `manifest.json`). Also drops the freshly
  built firmware into `flasher/firmware/` -- the Flasher app's own
  bundled seed/fallback versions.
- **Actions -> release-flasher -> Run workflow** -- builds the Windows
  desktop app (PyInstaller, `windows-latest` runner -- the only one of
  the three that can't run on `ubuntu-latest`) and uploads it as a zip of
  the whole `ChromeFi Flasher/` onedir folder.

Each workflow auto-increments its own `VERSION` file (`openwrt/image/
VERSION`, `esp32/pisowifi_coinslot/VERSION`, `flasher/VERSION`) and
commits that bump back to `main` on success, so two releases never
collide on the same version number, and the bump only ever happens once
the build (and upload) has actually succeeded.

## How publishing works

All three workflows `POST` the finished build to ChromeFi Manager's
`/api/downloads/ingest/` endpoint, authenticated with a shared secret
(`FIRMWARE_CI_INGEST_TOKEN`, a GitHub secret here) -- the exact same
upload code path the admin "Images" page in ChromeFi Manager itself uses,
just triggered by CI instead of a human clicking Upload. That token must
be set as a matching secret in both this repo and `chrometech8/chromefi`
(ChromeFi Manager's own repo), since the latter is what actually checks
it.

See `ANTENNA_IMAGE_BUILD.md` (in the `chromefi` project) for the fuller
picture of local/manual building, if you want to build without CI.

## Router recovery

- Locked out of a router that still boots (SSH turned off, admin password
  lost, unreachable at 10.0.0.1):
  [openwrt/tools/recovery/FAILSAFE.md](openwrt/tools/recovery/FAILSAFE.md).
- Router doesn't boot, or a flash failed (serial console, U-Boot, TFTP):
  [openwrt/tools/recovery/README.md](openwrt/tools/recovery/README.md).

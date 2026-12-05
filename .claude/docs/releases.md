# Releases

Three manual (`workflow_dispatch`) workflows in `.github/workflows/`: `release-openwrt`, `release-esp32`, `release-flasher` (the last runs on `windows-latest`). Each builds the version currently in its `VERSION` file (`release-openwrt` builds both routers from the one `openwrt/image/VERSION`: the EW-71 with the Image Builder and the OAP300 from source, in parallel, and publishes them as `comfast_ew71` and `netis_oap300` only when both built; its `boards` input can release just one, leaving the other's image in Manager as it is; the OAP300 build takes over an hour), uploads it to ChromeFi Manager's `/api/downloads/ingest/` with `FIRMWARE_CI_INGEST_TOKEN`, then bumps `VERSION` and commits the bump to `main` with `[skip ci]`. So after a release, pull before editing a `VERSION` file.

Repo Actions secrets: `FIRMWARE_CI_INGEST_TOKEN` (must match the same secret in `chromefi-manager`) and `ESP32_SHARED_SECRET` (optional fallback, injected into the ESP32 build).

Releases are triggered by a person, never by the session. When a fix needs to reach hardware or users, say which workflow has to be run: router-side changes need `release-openwrt` (no ESP32 reflash), ESP32 changes need `release-esp32` and usually `release-flasher` so the bundled fallback updates, Flasher changes need `release-flasher`.

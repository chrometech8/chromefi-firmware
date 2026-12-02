# ESP32 coinslot (`esp32/pisowifi_coinslot/`)

PlatformIO project (`platformio.ini`, sources in `src/`, Arduino framework). It counts coin pulses and reports credits to the router, which pairs with it by MAC and shared secret.

Build: `build-firmware.sh` (runs `pio run`, then packages the bootloader/partitions/boot_app0/firmware `.bin`s and `manifest.json`, and copies the result into `flasher/firmware/` as the Flasher's bundled fallback). `VERSION` is the firmware version.

## Secrets and config

`src/config.h` holds compile-time defaults behind `#ifndef` guards. `SHARED_SECRET` defaults to a placeholder; the real value comes from the `ESP32_SHARED_SECRET` GitHub Actions secret, which `build-firmware.sh` injects through `PLATFORMIO_BUILD_FLAGS` (`-D SHARED_SECRET=...`). Never commit a real secret into `config.h`. The per-device secret provisioned by the Flasher is the normal path; the baked-in one is only a fallback.

## Conventions

Read the Wi-Fi MAC only after `WiFi.mode(WIFI_STA)` and retry while it reads all zeros; an all-zero MAC must never be printed as the device identity. Changes to the serial lines the Flasher parses (`MAC:` etc.) or to the router request format are protocol changes: update `flasher/app/provisioning.py` and the router's CGI in the same change.

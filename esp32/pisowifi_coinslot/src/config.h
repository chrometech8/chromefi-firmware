#pragma once

// Fixed, hidden WiFi network just for ESP32<->router traffic - baked in
// at build time, the same for every unit, and NEVER touched by the admin
// dashboard's guest-WiFi branding setting. That separation is deliberate:
// if the ESP32 shared the guest-facing SSID, renaming or re-keying that
// network from the dashboard would knock every coinslot offline with no
// way to tell it the new credentials (it can't learn them over a
// connection it just lost). Must match wireless.esp32mgmt in the
// router's own uci-defaults script.
#define WIFI_SSID        "ChromeFi-ESP32-Link"
#define WIFI_PASSWORD    "xb7wRxgVV66DM4ZPymsr"

// "auto" = talk to whatever gateway DHCP gave us on the link network above,
// which is always the router itself. Don't hardcode the router's LAN IP
// here: the router moves its LAN off 10.0.0.1 on its own when the upstream
// network also uses 10.0.0.x (see /etc/pisowifi/lan-guard.sh), and a fixed
// IP would then point at the wrong place. Only set a literal IP to aim a
// unit somewhere other than its own gateway (e.g. a dev server). Port 80
// is OpenWrt's stock uhttpd default - there is no separate API port any
// more, everything (portal, admin, credit) is served from one instance.
#define ROUTER_API_HOST  "auto"
#define ROUTER_API_PORT  80

// Must match pisowifi.settings.shared_secret in /etc/config/pisowifi.
// The real production value is never committed here - it's injected at
// build time from the ESP32_SHARED_SECRET GitHub Actions secret (see
// build-firmware.sh and release-esp32.yml), via a -D SHARED_SECRET=...
// compiler flag that overrides this #define. This placeholder is only
// what a local/dev build without that env var set ends up with, and
// deliberately won't match any real router's configured secret.
#ifndef SHARED_SECRET
#define SHARED_SECRET    "dev-placeholder-set-ESP32_SHARED_SECRET"
#endif

// --- GPIO pins ---
// Both reconfigurable per device over serial at first provisioning (see
// the CFG: line format in pisowifi_coinslot.ino), and again anytime
// afterward from the admin dashboard's Coinslot page (polled from
// esp32-poll) - these are only the fallback defaults until either sets
// real values in NVS. Match the VendoLabs coinslot board's own
// silkscreen: "Coinslot Signal Pin = 15", "Relay Control Pin = 2" (its
// "Charging Relay Pin (CH) = 32" is unrelated and not used here).

// Coin acceptor pulse input (INPUT_PULLUP). Idle = HIGH, pulse = LOW.
#define COIN_PIN         15

// Relay module control output, switching 12V power to the coin acceptor.
// This board's silkscreen says "Trigger Type = High": a HIGH signal
// energizes the relay. Flip RELAY_ACTIVE_LEVEL if a different board
// revision's relay is wired active-LOW instead.
//
// Reverted 2026-11-27: flipping this to LOW did not change the observed
// symptom (coinslot still showed powered regardless), which means the
// coinslot's power indicator isn't actually gated by this relay/pin at
// all - see the live debugging session for what's actually going on
// before changing this again.
#define RELAY_PIN            2
#define RELAY_ACTIVE_LEVEL   HIGH
#define RELAY_INACTIVE_LEVEL (RELAY_ACTIVE_LEVEL == LOW ? HIGH : LOW)

// Gap (ms) since the last pulse edge before a coin "train" is considered
// finished and the total is sent to the router. Matches common CH-926
// style acceptors (one clean pulse per coin, ~80-120ms pulse width).
#define PULSE_TIMEOUT_MS 400

// Pulse filter: a pulse counts only if the line stays LOW at least
// PULSE_MIN_MS and at most PULSE_MAX_MS. Electrical noise (relay switching,
// a motor nearby) and contact bounce are microseconds to a few ms long, so
// they never count as pesos; a line held low for longer (acceptor losing
// power, a loose wire) doesn't either. Real pulses (~20ms on fast-mode
// acceptors, ~80-120ms on the usual CH-926 setting) sit well inside.
#define PULSE_MIN_MS 12
#define PULSE_MAX_MS 400

// Many acceptors emit a stray pulse while powering up. Pulses in the first
// POWER_UP_IGNORE_MS after the relay switches the acceptor on are dropped.
#define POWER_UP_IGNORE_MS 500

// How long to keep retrying a coin credit the router never answered (WiFi
// blip, router busy) before giving up. Retries are safe: each batch carries
// a sequence id the router credits only once. Well inside the router's own
// claim window (90s by default).
#define CREDIT_RETRY_WINDOW_MS 30000

import secrets
import string
import time

import serial

SECRET_ALPHABET = string.ascii_letters + string.digits
SECRET_LENGTH = 24


def generate_secret():
    """A fresh random shared secret, unique per device. Letters and digits
    only: the ESP32 sends it as a raw URL query value and the router does no
    percent-decoding. Never derive it from anything observable like the MAC -
    anyone on the WiFi can read a MAC and would then be able to forge coins."""
    return "".join(secrets.choice(SECRET_ALPHABET) for _ in range(SECRET_LENGTH))


def provision_device(port, router_host, router_port, shared_secret,
                      coin_pin, relay_pin, log_fn,
                      mac_fn=lambda mac: None, secret_fn=lambda secret: None, baud=115200):
    """Opens the serial port after flashing and sends the device its
    router/pin config. Matches the CFG: protocol in pisowifi_coinslot.ino.
    WiFi credentials are NOT part of this - every unit joins the same
    network, so WIFI_SSID/WIFI_PASSWORD are compiled into the firmware
    image itself (esp32/pisowifi_coinslot/src/config.h) rather than
    provisioned per device.

    If shared_secret is falsy, a random one is generated for this device
    (generate_secret). secret_fn is called with whichever secret was used so
    the caller can show it for pasting into the router's Settings page.
    mac_fn is called with the device's MAC once seen (the firmware prints
    "MAC:<address>" at boot), for the Coinslot page's DHCP reservation."""
    detected_mac = None

    try:
        with serial.Serial(port, baud, timeout=1) as ser:
            # Opening the port itself can reset the ESP32 again on boards
            # wired for auto-reset (DTR/RTS toggling on open, independent
            # of the reset esptool already did after flashing) - so rather
            # than guess a fixed delay and write blind, wait for the
            # device's own "READY" line before sending anything. This also
            # covers the (rarer) case where no second reset happens and
            # the device is already past boot by the time we open the port
            # - CFG_CUR is printed right alongside READY, so catching
            # either one means we're not about to write into a boot storm.
            log_fn(f"Waiting for device to be ready on {port} @ {baud}...")
            ready = False
            boot_deadline = time.time() + 10
            while time.time() < boot_deadline:
                raw = ser.readline()
                if not raw:
                    continue
                text = raw.decode("utf-8", errors="replace").strip()
                if not text:
                    continue
                log_fn(f"device: {text}")
                if text.startswith("MAC:"):
                    candidate = text[4:].strip().upper()
                    # A real station MAC is never all-zero - the firmware
                    # itself waits briefly for a valid one before ever
                    # printing this line; ignore a placeholder if it
                    # still shows up.
                    if candidate != "00:00:00:00:00:00":
                        detected_mac = candidate
                        mac_fn(detected_mac)
                if text == "READY" or text.startswith("CFG_CUR:"):
                    ready = True
                    break

            if not ready:
                log_fn("ERROR: device never signaled it was ready (no 'READY' line seen)")
                return False

            effective_secret = shared_secret
            if not effective_secret:
                effective_secret = generate_secret()
                log_fn("No shared secret given - generated a random one for this device "
                       "(shown in the Shared Secret field; paste it into the router's Settings page)")
            elif len(effective_secret) < 16 or any(c not in SECRET_ALPHABET + "_-" for c in effective_secret):
                log_fn("ERROR: shared secret must be at least 16 characters of letters, numbers, _ or - "
                       "(leave it blank to generate a strong random one)")
                return False

            secret_fn(effective_secret)
            line = f"CFG:{router_host}|{router_port}|{effective_secret}|{coin_pin}|{relay_pin}\n"
            ser.reset_input_buffer()
            ser.write(line.encode("utf-8"))
            ser.flush()

            deadline = time.time() + 6
            acked = False
            while time.time() < deadline:
                raw = ser.readline()
                if not raw:
                    continue
                text = raw.decode("utf-8", errors="replace").strip()
                if not text:
                    continue
                log_fn(f"device: {text}")

                if text.startswith("MAC:"):
                    mac_fn(text[4:].strip().upper())
                    if acked:
                        break
                    continue

                if text == "CFG_OK":
                    acked = True
                    deadline = time.time() + 2  # a little extra time for the MAC line
                    continue

                if text.startswith("CFG_ERR"):
                    log_fn(f"Device rejected config: {text}")
                    return False

            if acked:
                log_fn("Device configured successfully.")
                return True

            log_fn("ERROR: timed out waiting for device to acknowledge config")
            return False
    except serial.SerialException as e:
        log_fn(f"ERROR: could not open {port}: {e}")
        return False

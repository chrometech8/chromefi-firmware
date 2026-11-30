import time

import serial


def provision_device(port, router_host, router_port, shared_secret,
                      coin_pin, relay_pin, log_fn,
                      mac_fn=lambda mac: None, secret_fn=lambda secret: None, baud=115200):
    """Opens the serial port after flashing and sends the device its
    router/pin config. Matches the CFG: protocol in pisowifi_coinslot.ino.
    WiFi credentials are NOT part of this - every unit joins the same
    network, so WIFI_SSID/WIFI_PASSWORD are compiled into the firmware
    image itself (esp32/pisowifi_coinslot/src/config.h) rather than
    provisioned per device.

    If shared_secret is falsy, it's derived from the device's own MAC
    address (colons stripped) once that's known - the firmware prints
    "MAC:<address>" right at boot, before "READY", on every device
    including a brand-new one, so this is available in time for the same
    provisioning pass. mac_fn is called with that address either way, so
    the caller can offer it for pairing in the admin dashboard."""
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
                    # printing this line, but if it still shows up this
                    # guards against deriving every such device's shared
                    # secret from the same degenerate, guessable value.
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
                if not detected_mac:
                    log_fn("ERROR: no shared secret given and the device's MAC was never seen - "
                           "can't derive one to provision with")
                    return False
                effective_secret = detected_mac.replace(":", "")
                log_fn(f"No shared secret given - deriving one from this device's MAC ({effective_secret})")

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

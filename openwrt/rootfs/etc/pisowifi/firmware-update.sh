#!/bin/sh
# Downloading and flashing the latest published ChromeFi firmware. Shared
# by cgi-bin/apply-firmware-update (the admin page's Update button) and
# heartbeat.sh ("Update now" pressed in ChromeFi Manager), so both take
# exactly the same path. Needs config.sh sourced first.
#
# The download URL always comes from the trusted FIRMWARE_UPDATE_CHECK_URL,
# never from a caller: this ends in sysupgrade, so nothing outside the
# router should ever be able to choose the image.
#
# sysupgrade keeps /etc/config/* like any OpenWrt-to-OpenWrt update, PLUS
# /etc/pisowifi/data/ (WiFi Rates, vouchers, blocked MACs, transaction log,
# portal background) via this image's own /etc/sysupgrade.conf entry.

FW_UPDATE_IMAGE="/tmp/chromefi-update.bin"

# fw_update_download: fetches the latest published image and checks it.
# Returns 0 with FW_UPDATE_VERSION set and the image at $FW_UPDATE_IMAGE,
# or 1 with FW_UPDATE_ERROR set to a short message (and no image left).
fw_update_download() {
	FW_UPDATE_VERSION=""
	FW_UPDATE_ERROR=""

	if ! command -v curl >/dev/null 2>&1 || ! command -v jsonfilter >/dev/null 2>&1; then
		FW_UPDATE_ERROR="update unavailable on this build"
		return 1
	fi
	if ! ubus call network.interface.wan status 2>/dev/null | grep -q '"up": *true'; then
		FW_UPDATE_ERROR="no internet connection"
		return 1
	fi

	_fw_resp="$(curl -s -m 10 "${FIRMWARE_UPDATE_CHECK_URL}?device_model=comfast_ew71" 2>/dev/null)"
	if [ -z "$_fw_resp" ]; then
		FW_UPDATE_ERROR="could not reach ChromeFi Manager"
		return 1
	fi
	_fw_url="$(printf '%s' "$_fw_resp" | jsonfilter -e '@.url' 2>/dev/null)"
	FW_UPDATE_VERSION="$(printf '%s' "$_fw_resp" | jsonfilter -e '@.version' 2>/dev/null)"
	if [ -z "$_fw_url" ] || [ -z "$FW_UPDATE_VERSION" ]; then
		FW_UPDATE_ERROR="no published firmware found"
		return 1
	fi

	rm -f "$FW_UPDATE_IMAGE"
	if ! curl -fsS -m 120 -o "$FW_UPDATE_IMAGE" "$_fw_url"; then
		rm -f "$FW_UPDATE_IMAGE"
		FW_UPDATE_ERROR="download failed"
		return 1
	fi

	# A truncated/failed download (an HTML error page, an empty body, a
	# partial transfer) should never reach sysupgrade. 1MB is comfortably
	# below any real sysupgrade image for this hardware but well above what
	# a failed download typically produces.
	_fw_size="$(wc -c < "$FW_UPDATE_IMAGE" 2>/dev/null)"
	if [ -z "$_fw_size" ] || [ "$_fw_size" -lt 1048576 ]; then
		rm -f "$FW_UPDATE_IMAGE"
		FW_UPDATE_ERROR="downloaded image looks truncated or invalid"
		return 1
	fi

	# sysupgrade's own --test mode validates the image (board/arch
	# compatibility, image integrity) WITHOUT flashing anything -- a real
	# safety net against ever applying a bad or mismatched image.
	if ! sysupgrade -T "$FW_UPDATE_IMAGE" >/dev/null 2>&1; then
		rm -f "$FW_UPDATE_IMAGE"
		FW_UPDATE_ERROR="image failed compatibility check - not applied"
		return 1
	fi
	return 0
}

# fw_update_flash: flashes the image fw_update_download left behind. Saves
# sessions' time left to flash first (kept by sysupgrade.conf). No -n flag:
# config is kept, like any normal OpenWrt-to-OpenWrt sysupgrade. Doesn't
# return when it works: the router reboots into the new firmware.
fw_update_flash() {
	sessions_save
	sysupgrade -v "$FW_UPDATE_IMAGE"
}

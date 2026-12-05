#
# RTL8197F device profiles
#

# ELECTRA RX23302 — роутер Ростелекома на RTL8197FH-VG.
#
# Адреса подтверждены выводом собственного bootcode устройства:
#   "Jump to image start=0x80a00000"   → CVIMG_LOADER_START_ADDR
#   dual boot utility: linux_offset=0x30000 → CVIMG_KERNEL_BURN_ADDR
# IMAGE_SIZE = банк 8 МБ минус 0x30000 под bootcode+hwconfig.
define Device/electra_rx23302
  SOC := rtl8197f
  DEVICE_VENDOR := ELECTRA
  DEVICE_MODEL := RX23302
  IMAGE_SIZE := 7936k
  CVIMG_KERNEL_BURN_ADDR := 0x30000
  CVIMG_LOADER_START_ADDR := 0x80A00000
  CVIMG_CUSTOM_SIGNATURE := KE32
endef
TARGET_DEVICES += electra_rx23302

# --- Netis OAP300 (ChromeFi: chromefi-firmware/openwrt/boards/oap300) ---------
#
# Stock bootloader (Realtek boot code v3.4.14b), read from its code:
#   kernel: "cr6c" header, scanned for at 0x10000-0x80000; stock and we use
#           0x35000, load/entry 0x80A00000 (stock kernel header)
#   rootfs: scanned for at 0x2F0000-0x380000 (4K steps); we use 0x2F0000,
#           with the length field + 16-bit sum (scripts/oap300-image.py)
#   recovery upload (Reset at power-on, http://192.168.1.6): blocks
#           cr6c@0x35000 + r6cr@0x2F0000, and files over 5 MB must end with
#           the product tag "OAP300/CUSTOMER"
#
# Images:
#   sysupgrade.bin  kernel padded to 0x2BB000 | rootfs, + fwtool metadata
#   recovery.bin    for the bootloader's System Repair page (first install
#                   from stock, and the way back if a build doesn't boot)
define Build/oap300-image
	$(TOPDIR)/scripts/oap300-image.py $(1) $(IMAGE_KERNEL) $(IMAGE_ROOTFS) $@
endef

define Device/netis_oap300
  SOC := rtl8197f
  DEVICE_VENDOR := Netis
  DEVICE_MODEL := OAP300
  # kernel partition 0x2BB000 + rootfs partition 0x4A8000 (with the overlay)
  IMAGE_SIZE := 7564k
  CVIMG_KERNEL_BURN_ADDR := 0x35000
  CVIMG_LOADER_START_ADDR := 0x80A00000
  CVIMG_CUSTOM_SIGNATURE := cr6c
  IMAGES := sysupgrade.bin recovery.bin
  IMAGE/sysupgrade.bin := oap300-image full | append-metadata
  IMAGE/recovery.bin := oap300-image recovery
endef
TARGET_DEVICES += netis_oap300

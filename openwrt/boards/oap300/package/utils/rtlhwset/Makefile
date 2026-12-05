# SPDX-License-Identifier: GPL-2.0-only
#
# Reads the compressed factory settings (COMPHS) of Realtek SDK boards:
# MAC addresses for board.d / preinit on the Netis OAP300.

include $(TOPDIR)/rules.mk

PKG_NAME:=rtlhwset
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-only

include $(INCLUDE_DIR)/package.mk

define Package/rtlhwset
  SECTION:=utils
  CATEGORY:=Utilities
  TITLE:=Read Realtek compressed factory settings (COMPHS)
  DEPENDS:=@TARGET_rtl819x
endef

define Package/rtlhwset/description
  Decodes the "COMPHS" hardware-settings block that Realtek SDK
  bootloaders keep at flash 0x20000 and prints the factory MAC addresses.
endef

define Build/Compile
	$(TARGET_CC) $(TARGET_CFLAGS) $(TARGET_LDFLAGS) -Wall -Wextra \
		-o $(PKG_BUILD_DIR)/rtlhwset $(PKG_BUILD_DIR)/rtlhwset.c
endef

define Package/rtlhwset/install
	$(INSTALL_DIR) $(1)/usr/sbin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/rtlhwset $(1)/usr/sbin/
endef

$(eval $(call BuildPackage,rtlhwset))

# ChromeFi router: failsafe recovery

How to get back into a ChromeFi router (COMFAST CF-EW71 v2) that still powers on and boots but can't be logged into. Use it when:

- SSH was turned off (System → Features & Access) and the owner can't open the admin page any more (password lost, page unreachable).
- The admin password is lost, so nobody can get in to turn SSH back on.
- A wrong setting (LAN address, WiFi) made the router unreachable at `10.0.0.1`.

Failsafe mode starts the router with its own minimal settings and gives a root shell without a password, over the wired port only. Nothing on the router changes until you change it. Customer data (rates, vouchers, transactions, license, paused and saved session time) is untouched unless you choose the factory reset in [step 6](#6-last-resort-factory-reset).

If the router doesn't boot at all (no lights after power-on, stuck boot, failed flash), failsafe can't help. Go to [README.md](README.md) in this folder (serial console and TFTP).

## Contents

1. [Before you start](#1-before-you-start)
2. [Put the router in failsafe mode](#2-put-the-router-in-failsafe-mode)
3. [Log in](#3-log-in)
4. [Mount the settings](#4-mount-the-settings)
5. [Fix it](#5-fix-it) — SSH back on, admin password reset, LAN address
6. [Last resort: factory reset](#6-last-resort-factory-reset)
7. [Leave failsafe and check](#7-leave-failsafe-and-check)
8. [If failsafe doesn't come up](#8-if-failsafe-doesnt-come-up)

## 1. Before you start

You need:

- A Windows PC with an Ethernet port. Windows 10 and 11 have `ssh` built in.
- The router's PoE injector and an Ethernet cable from the injector's **LAN** port to the PC.
- Access to the router's **reset button**, so this is a bench job, or at least one with the unit in reach.
- This document. Failsafe has no firewall, so do this on the bench, not while customers are connected.

Unplug the PC from every other network (WiFi off too). Failsafe uses `192.168.1.1`, which clashes with most home routers.

**Give the PC a fixed address.** Do this on the Ethernet adapter:

1. Open **Settings → Network & internet → Ethernet → IP assignment → Edit → Manual**, then turn on **IPv4**.
2. Set **IP address** `192.168.1.2`, **Subnet mask** `255.255.255.0`. Leave the gateway and DNS empty.
3. Save.

Or from an administrator PowerShell (check the adapter name with `Get-NetAdapter`):

```powershell
New-NetIPAddress -InterfaceAlias "Ethernet" -IPAddress 192.168.1.2 -PrefixLength 24
```

## 2. Put the router in failsafe mode

1. Unplug the router's power (the PoE cable).
2. Plug it back in and watch the router's **blue WAN LED**. On this board the boot and failsafe signals both use that LED.
3. A few seconds after power-on the WAN LED starts **blinking**. The router waits only about **4 seconds** for a button press at this point, so as soon as it blinks, **press and release the reset button, repeatedly, about twice a second**, until the blinking changes.
4. When failsafe starts, the WAN LED blinks **fast** and keeps blinking.

If you miss the 4-second window, the router just boots normally. Unplug and try again. It usually takes one or two tries. With a serial console attached (see [README.md](README.md)), you can instead press `f` and then Enter when the console shows `Press the [f] key and hit [enter] to enter failsafe mode`.

**Check it worked:** in PowerShell, `ping 192.168.1.1` must answer. If it doesn't after a minute, power-cycle and repeat step 2.

## 3. Log in

```powershell
ssh root@192.168.1.1
```

- There is **no password** in failsafe. Just press Enter if asked.
- If SSH refuses with a "REMOTE HOST IDENTIFICATION HAS CHANGED" warning, clear the old key and retry:

  ```powershell
  ssh-keygen -R 192.168.1.1
  ```

You're in when you see the OpenWrt banner and a `root@(none)` prompt.

## 4. Mount the settings

In failsafe the router runs on the read-only firmware alone. The owner's settings are on the overlay, which has to be mounted before you can see or change them:

```sh
mount_root
```

It prints a few lines about `overlay` and `jffs2`. Ignore warnings. Now `/etc/config/` and `/etc/pisowifi/data/` are the router's real settings and data.

**Change settings only, never code.** ChromeFi's code lock isn't active in failsafe, so `/etc/pisowifi/*.sh` and `/www` are writable here. Don't edit them. A firmware update is the only supported way to change code.

**Optional, recommended before any change:** keep a copy of the settings and data on the PC. Open a **second** PowerShell window, then run:

```powershell
ssh root@192.168.1.1 "tar czf - /etc/config /etc/pisowifi/data" > chromefi-backup.tgz
```

The router has no SFTP, so `scp` doesn't work. This pipes the archive instead.

## 5. Fix it

Run only the parts you need, in the SSH window from step 3.

### Turn SSH back on

```sh
uci set pisowifi.settings.ssh_enabled='1'
uci commit pisowifi
/etc/init.d/dropbear enable
```

SSH will be on again after the reboot in step 7, wired port only, with ChromeTech's support root password.

### Reset the admin password to `admin`

```sh
uci set pisowifi.settings.admin_password_hash='7e1a88ad0f199c57686b66b03e362bc685f14ca7947119267fec394eec297448'
uci commit pisowifi
```

That hash is the factory default password `admin` (`sha256("chromefi:admin")`, as in `rootfs/etc/config/pisowifi`). Tell the owner to log in with `admin` and change it straight away under **System → Admin Password**.

### Router unreachable at 10.0.0.1 (LAN address changed)

Check the address, then put it back:

```sh
uci get network.lan.ipaddr
uci set network.lan.ipaddr='10.0.0.1'
uci commit network
```

### See what's set

```sh
uci show pisowifi.settings | grep -v -e shared_secret -e password_hash
```

This prints the settings without the coinslot secret or the password hash.

## 6. Last resort: factory reset

Only if the fixes above aren't enough. This **erases everything the owner set up**: WiFi name, rates, vouchers, transactions, campaigns, paused and saved session time, the license activation and the admin password. The router goes back to the ChromeFi image's defaults. Take the backup from step 4 first.

In the failsafe shell:

```sh
firstboot -y
reboot -f
```

After the reset the router is at `10.0.0.1`, admin password `admin`, SSH on. The owner has to set it up again and re-activate the license (System → License Activation).

Without failsafe, the same reset can be done with the reset button while the router is running normally: **hold it for at least 5 seconds**, until the WAN LED starts blinking fast, **then release.** A short tap (under a second) only reboots; a press between 1 and 5 seconds does nothing.

## 7. Leave failsafe and check

1. In the SSH window: `reboot -f`. The router restarts normally, taking 1–2 minutes.
2. Set the PC's Ethernet back to **automatic (DHCP)**, or in PowerShell: `Remove-NetIPAddress -IPAddress 192.168.1.2 -Confirm:$false`.
3. Connect the PC to the router again (wired or the guest WiFi).
4. Check:
   - The admin page opens at `http://10.0.0.1/admin/` and the password works.
   - If you turned SSH back on: **System → Features & Access** shows **SSH server running**, and `ssh root@10.0.0.1` works from the wired port.
   - The coinslot shows online and a test coin credits.

## 8. If failsafe doesn't come up

- **No ping at 192.168.1.1:**
  - Check the cable is in the injector's **LAN** port, not **PoE**.
  - Check the PC has `192.168.1.2` and no other network is on.
  - Try pressing the reset button earlier or more often during the blinking.
- **The LED never blinks / the router doesn't boot:** it isn't a failsafe case. Use [README.md](README.md) (serial console, U-Boot, TFTP).
- **`mount_root` fails** (overlay damaged): the factory reset in step 6 (`firstboot -y`) is the way out, then re-flash the current ChromeFi image if the router still misbehaves.

## Why the router can end up locked

- **SSH** is on by default and reachable from the wired port only, unless the owner turns on **SSH over WiFi** (same page, off by default, behind a warning, turned off by a factory reset). The owner can turn it off under System → Features & Access, behind a warning. That setting survives reboots and firmware updates, so only the admin page or this procedure turns it back on.
- **The admin password** is the owner's own. ChromeTech can't recover it, only reset it as above.
- **The root password for SSH** is ChromeTech's support password. Every firmware update sets it again (`rootfs/etc/uci-defaults/99-chromefi-security`). It isn't written down in this repository.

*Written 2026-12-03 for ChromeFi 1.0.18 (OpenWrt 25.12.4, `comfast_cf-ew71-v2`). Checked against a running unit the same day: failsafe address `192.168.1.1`, a 4-second button window (`fs_failsafe_wait_timeout=4`), failsafe SSH without a password, the failsafe LED being the blue WAN LED, and the reset-button behaviour in `/etc/rc.button/reset` (tap reboots, 5 s or more factory-resets). Entering failsafe with the button hasn't been tried on the bench yet. If it behaves differently, update step 2.*

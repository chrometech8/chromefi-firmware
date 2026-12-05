# CF-EW71 v2: stock-firmware backup and U-Boot recovery

Runbook for three jobs on the COMFAST CF-EW71 v2 antenna:

1. **Back up the factory firmware from a brand-new unit, before ChromeFi goes on it.** Done on 2026-12-04, see [Result](#result-2026-12-04). Repeat it only if a new stock build ever turns up.
2. **Put a working ChromeFi unit back on COMFAST stock**, over SSH, with `chromefi_to_stock.py`. See [Return a ChromeFi unit to stock](#return-a-chromefi-unit-to-stock).
3. **Un-brick a unit over the serial console with U-Boot and TFTP.** We did this on 2026-12-02.

Router boots fine but nobody can log in (SSH turned off, admin password lost, unreachable at 10.0.0.1)? That's failsafe mode, not this runbook: see [FAILSAFE.md](FAILSAFE.md).

## Result (2026-12-04)

The backup is done. A factory-fresh Puya unit (MAC `8C:3D:16:0A:59:25`, stock **CF-EW71-V2.6.1.6**) was dumped over U-Boot. Its stock kernel (Linux 3.10.44, `zl@ubuntu`) knows the Puya chip.

| File in `D:\Desktop\chrometech\comfast-backups\` | What it is |
|---|---|
| `CF-EW71-stock-PUYA.bin` | **The fleet-wide back-to-stock image.** 6,619,140 bytes, SHA-256 `f4fd14ade009248429be6ebac623a3d98e7723c19f03c6547c4e265e34ffbd6f`. Kernel + squashfs + end marker only: no ART, no U-Boot, no settings, no MAC. Header/data CRC OK, Puya YES. |
| `8C3D160A5925\` | That unit's own backup: `full-16MB.bin`, `…-ART-unit-specific.bin`, `…-u-boot.bin`, `uboot-printenv.txt`, the boot log and `MD5SUMS.txt`. **Never write any of it to another unit.** |

Tested on that unit the same day:
- stock → ChromeFi v1.0.31 through the stock web UI: works (see the notes in [Step 4](#step-4-test-it-then-use-the-new-unit))
- ChromeFi → stock with `sysupgrade -F -n`, by hand and then with `chromefi_to_stock.py`: works. Stock boots on Puya, rebuilds its settings, keeps the unit's own MACs.

Also proven on a **second** Puya unit (MAC `8C:3D:16:0A:81:39`, its own ART `08ca430f…`), the same day: ChromeFi v1.0.33 → stock with `chromefi_to_stock.py`, stock web UI up in 155 s with that unit's own MAC. So the image is good for the fleet, not just for the unit it came from.

## Why the backup matters

Newer EW71 v2 batches ship with a **Puya P25Q128** SPI flash, JEDEC ID `85 20 18`. Every stock firmware COMFAST publishes for the EW71 uses an old 3.10 kernel that doesn't know that chip. We checked these by unpacking each kernel and searching its flash-ID table:

- CF-EW71-V2.6.0
- VLAN-V2.6.0.2
- VLAN-V2.6.1.1
- VLAN-V2.6.1.2, the newest, from 2023-10

On a Puya unit, every one of them panics at boot:

```
m25p80 spi0.0: unrecognized JEDEC id 852018
Kernel panic - not syncing: VFS: Unable to mount root fs on unknown-block(0,0)
```

A factory-fresh Puya unit is, by definition, running a stock build whose kernel *does* know the chip. Dump it once and we have a working "back to stock" image for these units. It's also the image for testing "stock → ChromeFi via the stock web UI".

### Second option: COMFAST's own newer kernel, re-targeted to the EW71 (untested, no longer needed)

Kept for reference. The dumped image above replaced it.

We scanned the kernels of all 154 CPE/AP firmware archives in COMFAST's media library (2026-12-03). Exactly one knows the Puya chip: **`CF-E314N V2-V2.6.2.0.bin`** (uploaded 2026-11-19, kernel 3.10.44 built Nov 4). Its flash table has `py25q128ha` = `0x852018`. A copy is in `D:\Desktop\chrometech\comfast-backups\vendor\`, along with every official EW71 archive.

COMFAST builds one generic kernel for all of its boards. That E314N kernel still contains the `COMFAST CF-EW71` machine entry; it only differs from the EW71 build in its built-in command line, at offset 0x408 of the unpacked kernel:

```
E314N 2.6.2.0: CMDLINE:board=COMFAST-CF-E314N-PRO console=ttyS0,115200 mtdparts=spi0.0:64k(u-boot)ro,64k(art)ro,1536k(kernel),14592k(rootfs),64k(configs),64k(nvram)ro,16128k@0x20000(firmware)
EW71  2.6.1.2: CMDLINE:board=COMFAST-CF-EW71 console=ttyS0,115200 mtdparts=spi0.0:64k(u-boot)ro,64k(art),1536k(kernel),14592k(rootfs),64k(configs),64k(nvram)ro,16128k@0x20000(firmware)
```

Same flash layout. So a candidate "stock for Puya EW71" image is:
1. Take the E314N 2.6.2.0 kernel and change `board=COMFAST-CF-E314N-PRO` to `board=COMFAST-CF-EW71` plus 5 spaces (same length).
2. Recompress it with LZMA and rebuild the uImage header and data CRCs.
3. Pair it with the **EW71 VLAN-V2.6.1.2 squashfs** (the EW71 web UI and userland), using the layout in `make_stock_image.py`.

This is **not tested on hardware**. Risks:
- kernel modules in the 2.6.1.2 rootfs may not load against the newer kernel build (Wi-Fi especially)
- the E314N rootfs may be needed instead

Test it only on a unit you can recover over U-Boot (appendix). If tomorrow's dump of a new unit works, prefer that image; it's what COMFAST actually ships for this board.

## Ground rules for the new unit

- **Dump it first.** Don't flash ChromeFi and don't change settings in its web UI before the backup is done and checked.
- The dump includes the unit's **ART** partition: radio calibration and MAC addresses, unique to that unit. Keep it as that unit's own backup, and **never write one unit's ART onto another**. The clean image built in step 3 doesn't contain it.
- The dump also holds the stock **`configs`** block (`0xFE0000`): a gzip tar of the factory `/etc` with that unit's MACs (`def_lan_macaddr` …), `shadow` and SSH host keys. It's per unit too; never write it to another unit, or stock would clone that unit's MACs. Installing ChromeFi wipes this block, and stock rebuilds it from the ART on its next first boot, so nothing needs to restore it.
- Dumps don't go in git (see `.gitignore`). Store them in `D:\Desktop\chrometech\comfast-backups\<MAC>\`, MAC without colons (e.g. `8C3D160A5925`). The U-Boot `ethaddr` is a placeholder (`00:aa:bb:cc:dd:ee`); the real MAC is the first 6 bytes of the ART.

## Facts about this hardware (measured, not guessed)

| Thing | Value |
|---|---|
| SoC / flash | QCA9531 (U-Boot says "ap143 - Honey Bee 1.1" or "2.0" depending on the unit), 16 MB SPI NOR. The whole fleet is Puya `py25q128ha`. |
| PoE input | **Only the LAN port takes PoE** on the 2026-12-04 unit: with the PoE cable on WAN it stayed dark. When a step needs the WAN port, keep PoE on LAN and plug the PC's cable straight into WAN (the injector's LAN port stays empty). |
| Serial console | 3.3 V TTL, FTDI adapter showed up as **COM4**. GND→GND, adapter RX→board TX, adapter TX→board RX, **VCC not connected** (the board is PoE-powered) |
| U-Boot / early-kernel baud | **~121400**, not 115200. The board clock puts U-Boot's divisor about 5% off. At 115200, U-Boot output looks like garbage. |
| Linux console baud | 115200 (the kernel sets its own divisor) |
| Autoboot window | 1 second ("Hit any key to stop autoboot"). `serial_bridge.py` at 121400 catches it on its own: it sends 30× Ctrl-C only after it reads that line cleanly, which also proves the baud is right. `spam.txt` is the fallback. |
| U-Boot network port | **WAN port only** (U-Boot `eth0`). On the LAN port U-Boot sends nothing. |
| U-Boot built-in auto-recovery | Every boot it pings **192.168.1.10** and, if that answers, fetches `firmware_auto.bin` by TFTP and flashes it to `0x9F020000` |
| Flash map | `0x9F000000` u-boot (64K) · `0x9F010000` ART (64K) · `0x9F020000` firmware (0xFD0000) · `0x9FFF0000` nvram (64K). Stock splits the firmware area into kernel, rootfs (its settings start right after the squashfs) and a 64K `configs` block at `0x9FFE0000`; ChromeFi uses the whole area. |
| Stock .bin layout | uImage at 0, 0x00 padding, squashfs at `0x180000`, 0xFF padding to 64K, then trailer `de ad c0 de` |
| Stock web UI | http://192.168.10.1 (`admin` / `admin`). System → Upgrade has no "keep settings" option. |
| Stock serial console (V2.6.1.6) | `COMFAST login:` prompt. root with no password, root/admin and admin/admin all fail. Failsafe (`f` + Enter at boot) starts, but gives no shell on serial and no network on either port. So Path A was locked on this build. |
| Missing U-Boot commands | no `crc32`, no `cmp`. Verify with `md.b` spot checks. |

## Tools (this folder; `pip install pyserial paramiko`)

| Script | What it does |
|---|---|
| `serial_bridge.py COM4 121400 --dir work` | Logs the UART to `work/serial.log`. Drop files into `work/`: `tx.txt` (lines to type), `raw.txt`, `baud.txt` (change speed live), `spam.txt` (hold Ctrl-C to catch autoboot), `stop.txt`. |
| `uboot_run.py --dir work "cmd@timeout" …` | Types U-Boot commands one at a time and waits for `ath>` after each one |
| `uboot_dump.py COM4 out.bin [--start --length]` | Dumps flash through `md.b`, 27 s per 64K (about 1 h 55 min for 16 MB). Checks every line, resumes after an interruption. **Stop the bridge first.** The output file is full size from the start, so its size says nothing; progress is the line count of `out.bin.done` (256 = done), e.g. `(Get-Content out.bin.done).Count`. |
| `tftp_server.py IP --serve file --receive dir` | TFTP for U-Boot downloads and for uploads from the unit |
| `make_stock_image.py dump.bin out.bin` | Builds a clean flashable stock image from a dump, checks kernel CRCs, and reports whether the kernel supports Puya `0x852018`. Tested: it rebuilds all four official COMFAST images byte-for-byte from simulated dumps, and built `CF-EW71-stock-PUYA.bin` from a real one. |
| `chromefi_to_stock.py image [--dry-run]` | Puts a running ChromeFi unit back on stock over SSH. See [Return a ChromeFi unit to stock](#return-a-chromefi-unit-to-stock). |

All commands below run from `openwrt\tools\recovery` in PowerShell. `work\` is created automatically.

---

## Backup procedure for the brand-new unit

### Step 1: Wire it up and watch it boot (5 min)

1. Open the case and connect the serial adapter: GND, RX↔TX, TX↔RX, VCC not connected.
2. Plug the PoE cable into the **LAN** port, with the injector's LAN port going to the PC.
3. Start the bridge at the Linux console speed:
   ```powershell
   python serial_bridge.py COM4 115200 --dir work
   ```
4. Power the unit on. The first lines are binary garbage: that's U-Boot at 121400 read at 115200, and it's normal. Wait about 90 s, then open `work\serial.log` and record these lines:
   - **the flash line**. Search for `m25p80` / `spi-nor`. It should name the chip and say `16384 Kbytes`. If it says `unrecognized JEDEC id`, this unit's own firmware doesn't boot either: stop and use Path B.
   - **`Linux version …`** (build date and builder)
   - the **partition table**: lines like `0x000000020000-0x000000xxxxxx : "uImage"`
   - **the final prompt**: either `Please press Enter to activate this console.` or a `login:` prompt.

### Step 2, Path A: from the stock Linux shell (fast, about 10 min)

1. Press Enter by writing a carriage return to `work\raw.txt`: `[IO.File]::WriteAllText("$PWD\work\raw.txt", "`r")`. An empty `tx.txt` does nothing, because the bridge skips empty lines.
   - If you get a root shell (`root@…#`), continue.
   - If you get `login:`, try `root` with an empty password, then `admin`/`admin`. If neither works, use Path B. Don't spend time on stock failsafe: on V2.6.1.6 it gave no shell and no network.
2. Record the details. Paste each line into `work\tx.txt`; the bridge types it:
   ```sh
   cat /proc/mtd; cat /proc/cmdline; cat /etc/openwrt_release /etc/*version* 2>/dev/null
   dmesg | grep -iE "m25p80|spi-nor|jedec|mtd"
   ifconfig br-lan 2>/dev/null || ifconfig
   md5sum /dev/mtd0 /dev/mtd1 /dev/mtd2 /dev/mtd3 /dev/mtd4 /dev/mtd5 /dev/mtd6 2>/dev/null
   which tftp nc wget dd
   ```
3. Give the PC an address on the stock LAN. The stock IP is usually 192.168.10.1; confirm it from `ifconfig`.
   ```powershell
   New-NetIPAddress -InterfaceAlias "Ethernet 2" -IPAddress 192.168.10.50 -PrefixLength 24
   python tftp_server.py 192.168.10.50 --receive D:\Desktop\chrometech\comfast-backups\unit1
   ```
4. On the unit, copy each partition to the PC, one at a time. RAM is small, so delete each file after sending it:
   ```sh
   for n in 0 1 2 3 4 5 6; do [ -e /dev/mtd$n ] || continue; dd if=/dev/mtd$n of=/tmp/mtd$n.bin && tftp -p -l /tmp/mtd$n.bin -r mtd$n.bin 192.168.10.50; rm -f /tmp/mtd$n.bin; done
   ```
   If there's no `tftp` on the unit, copy each file into the web root instead (`ls /www` to find it), download it from `http://192.168.10.1/mtdN.bin`, and delete it afterwards.
5. Check every file with `Get-FileHash -Algorithm MD5 mtdN.bin`. Each hash must equal the `md5sum` from step 2.
6. Rebuild the firmware area. In flash order, concatenate the kernel ("uImage"/"kernel") partition and the "rootfs" partition. Use the `/proc/mtd` names and order. For example, if mtd2 is the uImage and mtd3 is the rootfs:
   ```powershell
   cmd /c copy /b mtd2.bin + mtd3.bin firmware-area.bin
   ```
   If the table has a single `firmware` partition, just use that file.

### Step 2, Path B: through U-Boot, `md.b` over serial (slow but always works)

Use this if Path A is locked. It needs nothing but the serial cable.

1. Any port works for the dump itself. Leave PoE on **LAN** (see PoE input above).
2. Start the bridge at **121400** (or switch a running one with `baud.txt`). Don't create `spam.txt`: the bridge interrupts autoboot by itself once it reads `Hit any key` cleanly.
   ```powershell
   python serial_bridge.py COM4 121400 --dir work
   ```
3. Power the unit on. Within 15 s, `serial.log` shows the U-Boot banner, `[bridge: sent autoboot interrupt]` and `ath> <INTERRUPT>` lines. If the banner is readable but the interrupt missed, create `spam.txt` and power-cycle again.
4. Save the U-Boot environment: `python uboot_run.py --dir work "printenv@10"`. Copy that part of `serial.log` into the unit folder.
5. Stop the bridge (`New-Item work\stop.txt`). Dump the ART first (27 s): it's the irreplaceable part, and its first 6 bytes are the MAC that names the folder.
   ```powershell
   python uboot_dump.py COM4 D:\Desktop\chrometech\comfast-backups\new-unit\art-64K.bin --start 0x9f010000 --length 0x10000
   ```
   Rename the folder to the MAC, then dump the whole chip:
   ```powershell
   python uboot_dump.py COM4 D:\Desktop\chrometech\comfast-backups\<MAC>\full-16MB.bin
   ```
   This takes about 1 h 55 min. If it stops, run the same command again and it resumes. Don't power off the unit during the dump.
6. Verify, since U-Boot has no `md5`/`crc32`. The ART inside `full-16MB.bin` (offset `0x10000`) must equal `art-64K.bin`. Then read a few blocks again with `uboot_dump.py --start <addr> --length 0x10000` into a scratch file, and compare each with the same 64K of the full dump. Pick the kernel start `0x9f020000`, two random rootfs blocks and nvram `0x9fff0000`. All five matched on 2026-12-04.

### Step 2, Path C: CH341A programmer + SOIC-8 clip

Read the chip directly with NeoProgrammer (it supports P25Q128), with the unit unpowered. Save it as `full-16MB.bin`.

### Step 3: Build and check the clean stock image (1 min)

```powershell
python make_stock_image.py D:\...\unit1\full-16MB.bin D:\...\comfast-backups\CF-EW71-stock-PUYA.bin
#  or: python make_stock_image.py firmware-area.bin D:\...\CF-EW71-stock-PUYA.bin
```

Requirements:
- `header CRC OK`, `data CRC OK`
- **`Puya 0x852018 in SPI-NOR table: YES`**. If it says NO, the kernel finds the chip some other way (or the dump is wrong). Don't use the image on Puya units until we've worked out which.

With a full dump, the script also writes the unit's `…u-boot.bin` and `…ART-unit-specific.bin` **next to the output, under the output's generic name**. Move them into the unit's own folder right away, renamed `<MAC>-u-boot.bin` and `<MAC>-ART-unit-specific.bin`, so nobody mistakes them for shared files. Write down the printed SHA-256 and the `Linux version`, and check that the image equals the dump's firmware area (it's the dump from `0x20000`, cut at the end of the squashfs, plus `de ad c0 de`).

### Step 4: Test it, then use the new unit

1. **Stock → ChromeFi test** (passed 2026-12-04). Give the PC a 192.168.10.x address, then in the stock web UI (http://192.168.10.1, `admin`/`admin`) go to System → Upgrade, choose the ChromeFi `…-sysupgrade.bin` and click Update. Stock accepts the OpenWrt sysupgrade image as it is, and **always sends its own settings along** (there's no option to skip it). ChromeFi images built after 2026-12-04 discard those on first boot (`rootfs/lib/preinit/79_chromefi_vendor_config`; serial shows `chromefi: settings bundle is from COMFAST stock firmware; not restoring it`). Older images unpack them, including stock's Wi-Fi config with WPS options, so hostapd starts no Wi-Fi at all (no guest network, coinslot offline). On a unit installed with an older image, hold reset 5 s to clear it. Stock writes it, restarts by itself, and ChromeFi comes up at 10.0.0.1 in about 4 min, with the unit's own ART and MACs. That happened in 2 of 3 installs. In the third, the USB serial adapter dropped off the PC during the upgrade and the unit sat silent until a power cycle, after which ChromeFi did its first boot. The likely cause is that an unpowered adapter left on the board's RX pin feeds it noise, and U-Boot takes any byte in its 1 s window as "stop autoboot". So keep the adapter plugged in and steady, or take its wires off the board, whenever the unit reboots unattended. If 10.0.0.1 isn't up 5 min after Update, power-cycle; the image is fully written by then.
2. **Back-to-stock test** (passed 2026-12-04 by SSH with `chromefi_to_stock.py`, on the unit the image came from and on a second Puya unit; see the next section). A bricked unit takes the same image through the U-Boot appendix.

---

## Return a ChromeFi unit to stock

For technicians this is the **Chromefi-rts tool** tab in the ChromeFi Flasher. It does the same steps. On a real run it handles the PC's network for the stock check by itself. After one Windows permission prompt, it adds 192.168.10.50/24 to the adapter to the router (switching DHCP off for the check if it's on), and leaves it there after the flash so http://192.168.10.1 opens over the cable. It puts the adapter back as it was when the next run starts or the Flasher closes (after 60 minutes at most). It also sets stock's Wi-Fi country to US on its first boot: stock's default, CN, lets its Wi-Fi land on channel 12 or 13 (invisible to many PCs) and makes nearby PCs hide some 5 GHz networks. It also finds a router whose LAN moved to 172.31.0.1. It stops with a clear message if the PC's only internet is through the ChromeFi router. Only admin and technician Manager accounts can use it; an admin sets the Technician role on the Members page. It gets the stock image from ChromeFi Manager only for a router whose license is activated on it and active. Right before it writes stock, it frees that license in Manager so the key can go on another machine. To use it: sign in, enter the router IP and root password, start. The admin uploads `CF-EW71-stock-PUYA.bin` once in Manager under Images > Comfast EW-71 Stock. Technicians see it under Downloads; members never do. Every image issued and every license freed is logged and emailed to the alert recipients.

`chromefi_to_stock.py` below is the same tool as a script, using a local copy of the image. It has no license check, so it's for staff only.

`chromefi_to_stock.py` writes `CF-EW71-stock-PUYA.bin` over a running ChromeFi unit, over SSH. No serial cable is needed. It **wipes ChromeFi**: license, settings, rates, vouchers and sales. It's for staff on the bench, not for owners.

Needs: the PC wired to the router's LAN side and on 10.0.0.x, or on the router's WiFi once its owner turns on System → Features & Access → SSH over WiFi (then the PC also needs internet: add it as always allowed under IP Binding, and after the flash the tool joins stock's open COMFAST_xxxx_2G network to check the unit), SSH on (the default), the root password, and about 7 MB of free RAM (the tool checks). To check the result automatically, the PC also needs a 192.168.10.x address, e.g. `New-NetIPAddress -InterfaceAlias "Ethernet 2" -IPAddress 192.168.10.50 -PrefixLength 24` (remove it afterwards). The Flasher's rts tab does this itself.

```powershell
# prompts for the root password, 3 tries (or set $env:CHROMEFI_ROOT_PASS for the session; never write it into a file)
# At the hidden prompt in Windows PowerShell, Ctrl+V doesn't paste (it types an invisible ^V): right-click, or type it.
python chromefi_to_stock.py D:\Desktop\chrometech\comfast-backups\CF-EW71-stock-PUYA.bin --dry-run
python chromefi_to_stock.py D:\Desktop\chrometech\comfast-backups\CF-EW71-stock-PUYA.bin
```

It checks the image's SHA-256 and layout, the board (`comfast,cf-ew71-v2`), the partition layout and free RAM. It records the MAC plus the U-Boot and ART MD5s, and asks you to type the router's MAC. Then it uploads, re-checks the SHA-256 on the router, runs `sysupgrade -T -F -n` and then `sysupgrade -F -n`. Last, it waits for stock at 192.168.10.1 and checks it answers with the same MAC. `--dry-run` stops after the test and removes the upload. Every run writes `work\to-stock\<MAC>-<time>-<result>.log`.

sysupgrade only writes the firmware area, so U-Boot, ART and nvram stay. On its first boot stock formats its settings and logs `configs:do update configs` on serial; leave it powered for a minute after the web UI appears. Measured on 2026-12-04: checks and upload about 15 s, stock web UI up 145 s after the flash.

If SSH is off or the password is unknown, use FAILSAFE.md to get back in first. A unit that doesn't boot ChromeFi needs the U-Boot appendix; serve `CF-EW71-stock-PUYA.bin` instead of the ChromeFi image there.

---

## Appendix: un-bricking with U-Boot + TFTP (done 2026-12-02)

Use this when the flash holds something that doesn't boot.

1. U-Boot only talks on the **WAN** port. Either put the PoE cable on WAN with the PC on the injector's LAN port, or, if WAN doesn't take PoE (2026-12-04 unit), keep PoE on LAN and plug the PC's cable straight into WAN.
2. Start the bridge at 121400, power on, and wait for the `ath>` prompt. The bridge interrupts autoboot by itself; use `spam.txt` only if it misses.
3. Serve the image from the PC's address on that cable. Python already has a Public-network inbound allow rule.
   ```powershell
   python tftp_server.py 10.0.0.50 --serve chromefi-ew71-vX-sysupgrade.bin
   ```
4. Download it to RAM and check it. `SIZE` is the file size in hex; U-Boot prints it as `Bytes transferred = … (SIZE hex)`.
   ```powershell
   python uboot_run.py --dir work "setenv ipaddr 10.0.0.2@5" "setenv serverip 10.0.0.50@5" "tftp 0x80800000 fw.bin@120"
   python uboot_run.py --dir work "md.b 0x80800000 0x10@10"
   ```
   Compare those first 16 bytes, and the last few bytes at `0x80800000 + SIZE - 0x15`, against the file.
5. Erase the whole firmware area and write the image. The erase leaves u-boot, ART and nvram alone; it takes about 35 s, and the write about 16 s for 9 MB.
   ```powershell
   python uboot_run.py --dir work "erase 0x9f020000 0x9ffeffff@400" "cp.b 0x80800000 0x9f020000 SIZE@400"
   python uboot_run.py --dir work "md.b 0x9f020000 0x10@10"
   ```
   Spot-check the start, the middle and the end against the file.
6. Boot it: `bootm 0x9f020000`. Switch the bridge to 115200 (`baud.txt`) to read the kernel. On first boot, `jffs2 not ready yet` and a settings-partition format are normal. Move the cable back to **LAN**; ChromeFi answers at 10.0.0.1 within about 80 s.

Don't run `saveenv`. Everything above uses temporary `setenv` values only.

Pitfalls we hit:
- Garbled U-Boot output at 115200: the wrong baud, use 121400.
- Silence on the LAN port: U-Boot only uses WAN.
- Crosstalk echo: the adapter hears its own TX as junk like `!!ñ`. Don't treat echoes as replies.
- Don't send blind commands at a wrong baud. Garbled input can become a real command.
- PC Wi-Fi on 192.168.1.x (most home routers) clashes with the 192.168.1.x addresses U-Boot and failsafe use: Windows sends that traffic out over Wi-Fi. A host route (`New-NetRoute -DestinationPrefix 192.168.1.1/32 -InterfaceAlias "Ethernet 2" -PolicyStore ActiveStore`) fixes it, but it disappears whenever the Ethernet link drops (e.g. moving a cable), so add it again after each move. Turning Wi-Fi off is simpler if you don't need it.
- The USB serial adapter can drop off and come back (the log shows `COM4 lost … waiting for it`). Then the console shows nothing; restart the bridge before concluding the router is dead. An unpowered adapter still wired to the board can also stop U-Boot's autoboot (noise on RX), leaving the unit silent at `ath>` after a reboot. Unplug the serial wires from the board before leaving a unit to reboot on its own.

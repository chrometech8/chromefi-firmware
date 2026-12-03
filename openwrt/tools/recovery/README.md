# CF-EW71 v2: stock-firmware backup and U-Boot recovery

Runbook for two jobs on the COMFAST CF-EW71 v2 antenna:

1. **Back up the factory firmware from a brand-new unit, before ChromeFi goes on it.** This is the only source we have of a stock image that boots on newer EW71 batches.
2. **Un-brick a unit over the serial console with U-Boot and TFTP.** We did this on 2026-12-02.

Router boots fine but nobody can log in (SSH turned off, admin password lost, unreachable at 10.0.0.1)? That's failsafe mode, not this runbook: see [FAILSAFE.md](FAILSAFE.md).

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

### Second option: COMFAST's own newer kernel, re-targeted to the EW71 (untested)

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
- The dump includes the unit's **ART** partition: radio calibration and MAC addresses, unique to that unit. Keep it as that unit's own backup, and **never write one unit's ART onto another**. The clean image built in step 4 doesn't contain it.
- Dumps don't go in git (see `.gitignore`). Store them in `D:\Desktop\chrometech\comfast-backups\<unit-label-MAC>\`.

## Facts about this hardware (measured, not guessed)

| Thing | Value |
|---|---|
| SoC / flash | QCA9531 ("ap143 - Honey Bee 1.1"), 16 MB SPI NOR |
| Serial console | 3.3 V TTL, FTDI adapter showed up as **COM4**. GND→GND, adapter RX→board TX, adapter TX→board RX, **VCC not connected** (the board is PoE-powered) |
| U-Boot / early-kernel baud | **~121400**, not 115200. The board clock puts U-Boot's divisor about 5% off. At 115200, U-Boot output looks like garbage. |
| Linux console baud | 115200 (the kernel sets its own divisor) |
| Autoboot window | 1 second ("Hit any key to stop autoboot"). Catch it with `serial_bridge.py` and `spam.txt`. |
| U-Boot network port | **WAN port only** (U-Boot `eth0`). On the LAN port U-Boot sends nothing. |
| U-Boot built-in auto-recovery | Every boot it pings **192.168.1.10** and, if that answers, fetches `firmware_auto.bin` by TFTP and flashes it to `0x9F020000` |
| Flash map | `0x9F000000` u-boot (64K) · `0x9F010000` ART (64K) · `0x9F020000` firmware (0xFD0000) · `0x9FFF0000` nvram (64K) |
| Stock .bin layout | uImage at 0, 0x00 padding, squashfs at `0x180000`, 0xFF padding to 64K, then trailer `de ad c0 de` |
| Stock web UI | http://192.168.10.1 (`admin` / `admin`) |
| Missing U-Boot commands | no `crc32`, no `cmp`. Verify with `md.b` spot checks. |

## Tools (this folder; `pip install pyserial`)

| Script | What it does |
|---|---|
| `serial_bridge.py COM4 121400 --dir work` | Logs the UART to `work/serial.log`. Drop files into `work/`: `tx.txt` (lines to type), `raw.txt`, `baud.txt` (change speed live), `spam.txt` (hold Ctrl-C to catch autoboot), `stop.txt`. |
| `uboot_run.py --dir work "cmd@timeout" …` | Types U-Boot commands one at a time and waits for `ath>` after each one |
| `uboot_dump.py COM4 out.bin [--start --length]` | Dumps flash through `md.b`. Checks every line, resumes after an interruption. **Stop the bridge first.** |
| `tftp_server.py IP --serve file --receive dir` | TFTP for U-Boot downloads and for uploads from the unit |
| `make_stock_image.py dump.bin out.bin` | Builds a clean flashable stock image from a dump, checks kernel CRCs, and reports whether the kernel supports Puya `0x852018`. Tested: it rebuilds all four official COMFAST images byte-for-byte from simulated dumps. |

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
4. Power the unit on. Wait about 90 s, then open `work\serial.log` and record these lines:
   - **the flash line**. Search for `m25p80` / `spi-nor`. It should name the chip and say `16384 Kbytes`. If it says `unrecognized JEDEC id`, this unit's own firmware doesn't boot either: stop and use Path B.
   - **`Linux version …`** (build date and builder)
   - the **partition table**: lines like `0x000000020000-0x000000xxxxxx : "uImage"`
   - **the final prompt**: either `Please press Enter to activate this console.` or a `login:` prompt.

### Step 2, Path A: from the stock Linux shell (fast, about 10 min)

1. Press Enter by writing an empty `work\tx.txt`.
   - If you get a root shell (`root@…#`), continue.
   - If you get `login:`, try `root` with an empty password, then `admin`/`admin`. If neither works, use Path B.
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

1. Put the PoE cable on the **WAN** port. Any port works for the dump itself, but WAN lets you use TFTP afterwards if needed.
2. Start the bridge at **121400** and create `work\spam.txt` *before* powering on:
   ```powershell
   python serial_bridge.py COM4 121400 --dir work
   New-Item work\spam.txt
   ```
3. Power the unit on. Within 15 s, `serial.log` shows the U-Boot banner and `ath> <INTERRUPT>` lines.
4. Delete `work\spam.txt`. Then save the U-Boot environment: `python uboot_run.py --dir work "printenv@10"`.
5. Stop the bridge (`New-Item work\stop.txt`), then dump:
   ```powershell
   python uboot_dump.py COM4 D:\Desktop\chrometech\comfast-backups\unit1\full-16MB.bin
   ```
   This takes about 1.5–2 h for the whole chip. To get the important part in about 45 min, add `--start 0x9f020000 --length 0xfd0000`, then run again later for the full chip. If it stops, run the same command again and it resumes. Don't power off the unit during the dump.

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

The script also writes the unit's `…u-boot.bin` and `…ART-unit-specific.bin` next to the output, when you give it a full dump. Write down the printed SHA-256 and the `Linux version`.

### Step 4: Test it, then use the new unit

1. **Stock → ChromeFi test:** this is the test we couldn't run tonight. In the new unit's stock web UI (http://192.168.10.1), go to System → Upgrade and upload the ChromeFi `.bin`. Check that it comes up at 10.0.0.1.
2. **Back-to-stock test:** on a spare Puya unit, flash `CF-EW71-stock-PUYA.bin` with the U-Boot procedure below, and confirm it boots to 192.168.10.1. Only then call the image good.

---

## Appendix: un-bricking with U-Boot + TFTP (done 2026-12-02)

Use this when the flash holds something that doesn't boot.

1. Put the PoE cable on the **WAN** port; the PC is on the injector's LAN port.
2. Start the bridge at 121400 with `spam.txt`, power on, and wait for the `ath>` prompt. Then delete `spam.txt`.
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

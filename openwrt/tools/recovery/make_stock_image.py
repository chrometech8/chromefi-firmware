#!/usr/bin/env python3
"""Turn a CF-EW71 flash dump into a clean, flashable stock COMFAST image.

    python make_stock_image.py full-16MB-dump.bin  CF-EW71-stock-puya.bin
    python make_stock_image.py firmware-partition.bin CF-EW71-stock-puya.bin

Accepts a full 16 MB chip dump (firmware starts at 0x20000) or a dump that starts
at the kernel (uImage magic 27 05 19 56). Output matches COMFAST's own .bin layout
(verified against V2.6.0 / VLAN-V2.6.0.2 / 2.6.1.1 / 2.6.1.2):

    0x000000  uImage kernel, 0x00 padding
    0x180000  squashfs root filesystem (bytes_used from its superblock)
    ...       0xFF padding to the next 64 KiB boundary
    last 4    de ad c0 de   (OpenWrt "format rootfs_data on first boot" marker)

so the unit's own saved settings (jffs2 after the squashfs) are NOT carried over.
Also checks the uImage header/data CRCs and that the kernel's SPI-NOR table knows
the Puya P25Q128 (JEDEC 0x852018) used in newer EW71 batches. A full dump also
gets its u-boot and ART (radio calibration + MACs, unique per unit) saved alongside.
"""
import hashlib, lzma, re, struct, sys, zlib

src, dst = sys.argv[1], sys.argv[2]
d = open(src, "rb").read()
UIMG = b"\x27\x05\x19\x56"

if d[:4] == UIMG:
    base = 0
elif len(d) >= 0x30000 and d[0x20000:0x20004] == UIMG:
    base = 0x20000
    open(dst + ".u-boot.bin", "wb").write(d[0:0x10000])
    open(dst + ".ART-unit-specific.bin", "wb").write(d[0x10000:0x20000])
    print("full dump: saved u-boot and ART (ART is unit-specific: never write it to another unit)")
else:
    sys.exit("no uImage at offset 0 or 0x20000: not a CF-EW71 dump?")
fw = d[base:]

hdr = bytearray(fw[:64])
hcrc = struct.unpack(">I", hdr[4:8])[0]
hdr[4:8] = b"\0\0\0\0"
ksize, dcrc = struct.unpack(">I", fw[12:16])[0], struct.unpack(">I", fw[24:28])[0]
name = fw[32:64].split(b"\0")[0].decode(errors="replace")
ok_h = zlib.crc32(bytes(hdr)) & 0xFFFFFFFF == hcrc
ok_d = zlib.crc32(fw[64:64 + ksize]) & 0xFFFFFFFF == dcrc
print(f"uImage '{name}' data {ksize:#x}  header CRC {'OK' if ok_h else 'BAD'}  data CRC {'OK' if ok_d else 'BAD'}")
if not (ok_h and ok_d):
    sys.exit("kernel CRC mismatch: dump is corrupt, re-read it")

sq = 0x180000 if fw[0x180000:0x180004] == b"hsqs" else fw.find(b"hsqs", 64 + ksize)
if sq < 0:
    sys.exit("no squashfs found after the kernel")
used = struct.unpack("<Q", fw[sq + 40:sq + 48])[0]
end = sq + used
padded = (end + 0xFFFF) & ~0xFFFF
img = bytearray(fw[:sq]) + fw[sq:end] + b"\xff" * (padded - end) + b"\xde\xad\xc0\xde"
img[64 + ksize:sq] = b"\x00" * (sq - 64 - ksize)  # COMFAST pads kernel->squashfs with 0x00
print(f"squashfs at {sq:#x}, {used:#x} bytes -> image {len(img):#x} bytes")

k = lzma.LZMADecompressor(format=lzma.FORMAT_ALONE).decompress(fw[64:64 + ksize])
ver = re.search(rb"Linux version \S+ \([^)]*\)", k)
puya = k.count(b"\x00\x85\x20\x18")
print("kernel:", ver.group(0).decode(errors="replace") if ver else "?")
print(f"Puya 0x852018 in SPI-NOR table: {'YES' if puya else 'NO'}   (Winbond W25Q128 sanity: {k.count(bytes.fromhex('00ef4018'))})")
fwver = re.findall(rb"(?:CF-EW71[\w.-]*V\d+\.\d+[\d.]*)", fw[sq:end])
if fwver:
    print("firmware strings:", sorted(set(x.decode() for x in fwver))[:5])

open(dst, "wb").write(img)
print(f"wrote {dst}  sha256 {hashlib.sha256(img).hexdigest()}")
if not puya:
    print("WARNING: this kernel does NOT list 0x852018; it will not boot on Puya-flash units")

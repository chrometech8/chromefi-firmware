#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Netis OAP300 images.

    oap300-image.py full     <kernel> <rootfs.squashfs> <out>   (sysupgrade body)
    oap300-image.py recovery <kernel> <rootfs.squashfs> <out>   (bootloader upload)

<kernel> is the cvimg output: 16-byte "cr6c" header {sig, load, flash 0x35000,
len} + data whose 16-bit big-endian word sum is 0.

Flash (DTS): kernel partition 0x35000-0x2F0000, rootfs partition
0x2F0000-0x798000. The kernel splits the overlay (rootfs_data) off right after
the squashfs, at the next 4K block.

The stock bootloader finds the rootfs by scanning 0x2F0000-0x380000, reads a
length field at +8 (big-endian), adds 642 and wants the 16-bit word sum over
that many bytes to be 0 (read from its code; RX23302's
rtl819x-rootfs-chksum.py has the same rule). The RX23302 puts the 2-byte sum
just after the 4K-padded squashfs; here that byte pair would be the first
block of the overlay, which jffs2 erases. So the squashfs is padded to its 4K
boundary, the length covers exactly that, and the sum takes its last 2 bytes
(zero padding, past bytes_used, never read by the kernel).

full:     kernel | 0xFF up to 0x2BB000 | rootfs
          = flash 0x35000.. as written by sysupgrade.
recovery: [kernel block] [r6cr {0, 0x2F0000, len} | rootfs] "OAP300/CUSTOMER"
          for the stock bootloader's System Repair page / TFTP. The tag is
          required on files over 5 MB and, being under 16 bytes, is never
          read as a block. Format read from the bootloader's code
          (netis-oap300/tools/recovery/README.md).
"""
import struct
import sys

KERNEL_FLASH = 0x35000
ROOTFS_FLASH = 0x2F0000
ROOTFS_END = 0x798000                      # "netis" (read-only) starts here
KERNEL_PART = ROOTFS_FLASH - KERNEL_FLASH  # 0x2BB000
ROOTFS_PART = ROOTFS_END - ROOTFS_FLASH    # 0x4A8000, squashfs + overlay
# ChromeFi's settings and data live in the overlay: config, vouchers, the
# transaction log, the owner's portal background and campaign images. Below
# this, a release would leave a unit without room to work: refuse to build it.
MIN_OVERLAY = 0x70000                      # 448 KiB
BLOCK = 0x1000                             # flash erase block
BOOT_LEN_FIX = 642                         # bootloader: checked length = field + 642
TAG = b"OAP300/CUSTOMER"


def sum16(d):
    return sum(struct.unpack(">%dH" % (len(d) // 2), d[: len(d) // 2 * 2])) & 0xFFFF


def die(msg):
    sys.exit("oap300-image: " + msg)


def rootfs_with_sum(path):
    raw = open(path, "rb").read()
    if raw[:4] != b"hsqs":
        die("rootfs is not a little-endian squashfs: %r" % raw[:4])
    used = struct.unpack("<Q", raw[40:48])[0]
    if not 0 < used <= len(raw):
        die("squashfs bytes_used %d, file %d" % (used, len(raw)))
    length = (used + BLOCK - 1) // BLOCK * BLOCK
    if length - used < 2:
        # Nowhere to put the sum inside the squashfs's last block. Happens
        # for 2 in 4096 builds; any change in the files moves it.
        die("squashfs ends %d byte(s) before a 4K boundary: no room for the "
            "bootloader sum (add or change any file and rebuild)" % (length - used))
    root = bytearray(raw[:used] + b"\x00" * (length - used))
    struct.pack_into(">I", root, 8, length - BOOT_LEN_FIX)
    struct.pack_into(">H", root, length - 2, (-sum16(bytes(root))) & 0xFFFF)
    root = bytes(root)
    # the bootloader's own walk
    if struct.unpack(">I", root[8:12])[0] + BOOT_LEN_FIX != len(root) or sum16(root) != 0:
        die("bootloader sum self-check failed")
    if len(root) + MIN_OVERLAY > ROOTFS_PART:
        die("rootfs %d bytes leaves %d bytes of overlay, under the %d minimum"
            % (len(root), ROOTFS_PART - len(root), MIN_OVERLAY))
    return root


def main():
    if len(sys.argv) != 5 or sys.argv[1] not in ("full", "recovery"):
        sys.exit(__doc__)
    mode, kern_p, root_p, out_p = sys.argv[1:]

    kern = open(kern_p, "rb").read()
    sig, load, burn, klen = struct.unpack(">4sIII", kern[:16])
    if sig != b"cr6c" or burn != KERNEL_FLASH:
        die("kernel header %r flash %#x, expected cr6c at %#x" % (sig, burn, KERNEL_FLASH))
    if 16 + klen != len(kern) or sum16(kern[16:]) != 0:
        die("kernel length or checksum wrong")
    if len(kern) > KERNEL_PART:
        die("kernel %d bytes is larger than its partition %d" % (len(kern), KERNEL_PART))

    root = rootfs_with_sum(root_p)

    if mode == "full":
        out = kern + b"\xff" * (KERNEL_PART - len(kern)) + root
    else:
        out = kern + struct.pack(">4sIII", b"r6cr", 0, ROOTFS_FLASH, len(root)) + root + TAG
        # self-check the way the bootloader walks it
        pos, blocks = 0, []
        while pos + 16 < len(out):
            s, _, b, n = struct.unpack(">4sIII", out[pos:pos + 16])
            blocks.append((s, b, sum16(out[pos + 16:pos + 16 + n])))
            pos += 16 + n
        if blocks != [(b"cr6c", KERNEL_FLASH, 0), (b"r6cr", ROOTFS_FLASH, 0)] or out[pos:] != TAG:
            die("recovery self-check failed: %r" % blocks)

    open(out_p, "wb").write(out)
    print("oap300-image %s: kernel %d (%.0f%% of %d), rootfs %d, overlay %d KiB, total %d"
          % (mode, len(kern), 100 * len(kern) / KERNEL_PART, KERNEL_PART,
             len(root), (ROOTFS_PART - len(root)) // 1024, len(out)))


if __name__ == "__main__":
    main()

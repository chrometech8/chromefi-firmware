// SPDX-License-Identifier: GPL-2.0-only
/*
 * rtlhwset - read the factory hardware settings of Realtek SDK routers
 * whose bootloader keeps them compressed ("COMPHS" block, e.g. Netis
 * OAP300 at flash 0x20000).
 *
 * Block: "COMPHS" | rate (2, BE) | compressed length (4, BE) | LZSS data
 * (Okumura: N 4096, F 18, threshold 2, window filled with spaces). It
 * decodes to the apmib hardware struct: "H601" | length (4, BE) | data.
 * Offsets measured on OAP300 unit 30:07:5C:DA:5D:59 (stock V4.0.1.6712).
 *
 *   rtlhwset              print all known fields as name=value
 *   rtlhwset lan_mac      print one value
 *   rtlhwset -x           write the decoded struct to stdout (binary)
 *   -f <file>             read <file> (whole-flash dump or the boot mtd)
 *                         instead of the "boot" mtd partition
 *
 * Read only: opens the flash O_RDONLY and never writes.
 */
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define HS_OFFSET	0x20000
#define HS_MAX		0x4000	/* COMPHS area: 0x20000-0x24000 */
#define OUT_MAX		0x10000

struct field {
	const char *name;
	unsigned int off;
};

/* MAC addresses in the decoded struct (6 bytes each) */
static const struct field macs[] = {
	{ "lan_mac",		0x32 },	/* NIC0, stock LAN (VLAN 9) */
	{ "wan_mac",		0x3c },	/* NIC1, stock WAN (VLAN 8) */
	{ "wlan0_mac",		0x4a },
	{ "wlan0_vap0_mac",	0x54 },
	{ "wlan0_vap1_mac",	0x5e },
	{ "wlan0_vap2_mac",	0x68 },
	{ "wlan0_vap3_mac",	0x72 },
};

static void die(const char *msg)
{
	fprintf(stderr, "rtlhwset: %s\n", msg);
	exit(1);
}

static int find_boot_mtd(char *path, size_t len)
{
	char line[128], name[64];
	int n;
	FILE *f = fopen("/proc/mtd", "r");

	if (!f)
		return -1;
	while (fgets(line, sizeof(line), f)) {
		if (sscanf(line, "mtd%d: %*x %*x \"%63[^\"]\"", &n, name) == 2 &&
		    !strcmp(name, "boot")) {
			snprintf(path, len, "/dev/mtd%d", n);
			fclose(f);
			return 0;
		}
	}
	fclose(f);
	return -1;
}

static size_t lzss_decode(const unsigned char *src, size_t slen,
			  unsigned char *out, size_t omax)
{
	enum { N = 4096, F = 18, T = 2 };
	unsigned char text[N];
	unsigned int r = N - F, flags = 0, pos, ln, k;
	size_t i = 0, o = 0;
	unsigned char c;

	memset(text, ' ', N - F);
	memset(text + N - F, 0, F);

	while (i < slen && o < omax) {
		flags >>= 1;
		if (!(flags & 0x100)) {
			flags = src[i++] | 0xff00;
			if (i >= slen)
				break;
		}
		if (flags & 1) {
			c = src[i++];
			out[o++] = c;
			text[r] = c;
			r = (r + 1) & (N - 1);
		} else {
			if (i + 1 >= slen)
				break;
			pos = src[i] | ((src[i + 1] & 0xf0) << 4);
			ln = (src[i + 1] & 0x0f) + T;
			i += 2;
			for (k = 0; k <= ln && o < omax; k++) {
				c = text[(pos + k) & (N - 1)];
				out[o++] = c;
				text[r] = c;
				r = (r + 1) & (N - 1);
			}
		}
	}
	return o;
}

int main(int argc, char **argv)
{
	static unsigned char raw[HS_MAX], out[OUT_MAX];
	char path[256] = "";
	const char *want = NULL;
	int fd, i, raw_out = 0, opt;
	ssize_t got;
	size_t clen, olen, slen;
	unsigned int k;

	while ((opt = getopt(argc, argv, "f:x")) != -1) {
		switch (opt) {
		case 'f':
			snprintf(path, sizeof(path), "%s", optarg);
			break;
		case 'x':
			raw_out = 1;
			break;
		default:
			die("usage: rtlhwset [-f file] [-x] [field]");
		}
	}
	if (optind < argc)
		want = argv[optind];

	if (!path[0] && find_boot_mtd(path, sizeof(path)))
		die("no \"boot\" mtd partition");

	fd = open(path, O_RDONLY);
	if (fd < 0) {
		fprintf(stderr, "rtlhwset: %s: %s\n", path, strerror(errno));
		return 1;
	}
	if (lseek(fd, HS_OFFSET, SEEK_SET) != HS_OFFSET)
		die("cannot seek to the settings block");
	got = read(fd, raw, sizeof(raw));
	close(fd);
	if (got < 12 || memcmp(raw, "COMPHS", 6))
		die("no COMPHS block at 0x20000");

	clen = (size_t)raw[8] << 24 | raw[9] << 16 | raw[10] << 8 | raw[11];
	if (clen > (size_t)got - 12)
		die("COMPHS length runs past the block");
	olen = lzss_decode(raw + 12, clen, out, sizeof(out));
	if (olen < 8 || memcmp(out, "H601", 4))
		die("decoded data is not an H601 struct");
	slen = (size_t)out[4] << 24 | out[5] << 16 | out[6] << 8 | out[7];
	if (slen + 8 > olen)
		die("H601 length runs past the decoded data");

	if (raw_out) {
		if (fwrite(out, 1, slen + 8, stdout) != slen + 8)
			die("write failed");
		return 0;
	}

	for (k = 0; k < sizeof(macs) / sizeof(macs[0]); k++) {
		const unsigned char *m = out + macs[k].off;

		if (want && strcmp(want, macs[k].name))
			continue;
		if (!want)
			printf("%s=", macs[k].name);
		for (i = 0; i < 6; i++)
			printf(i ? ":%02x" : "%02x", m[i]);
		putchar('\n');
		if (want)
			return 0;
	}
	if (want)
		die("unknown field");
	return 0;
}

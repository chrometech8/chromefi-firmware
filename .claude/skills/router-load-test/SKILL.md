---
name: router-load-test
description: Load-test and profile the real router (portal CGIs under many phones, memory, uhttpd concurrency) and compare a change against what's installed, without touching the live portal. Use when asked about the router slowing down, freezing, running out of memory, "load balancing", how many customers it can take, or before/after changing a hot CGI (status, coin-seq, claim) or uhttpd settings.
---

# Router load test

Measures how the router copes with many phones on the portal, and whether a change helps, on the **real router** (a devserver can't show CPU or memory limits). One driver does everything, in WSL:

```sh
S=/mnt/d/Desktop/chrometech/chromefi-firmware/.claude/skills/router-load-test/scripts/loadtest.sh
export ROUTER_PASS='...'   # router root password: ask the user. Never write it into a file or commit.
sh $S survey               # memory, top processes, uhttpd limits, OOM kills so far
sh $S stage 10 10          # this checkout's config.sh/cgi-common.sh/license.sh + $CGIS -> /tmp/perf,
                           #   served by a test uhttpd on :8081 (10 scripts at a time, 10 min)
sh $S compare              # staged vs installed: identical output for every client? time each
sh $S profile              # where one request's time goes (sourcing vs each helper)
sh $S load 30 80 4 30      # 30 phones, installed portal (:80), polling every 4 s, 30 s
sh $S load 30 8081 4 30    # same against the staged copy
sh $S cleanup              # stop the test uhttpd, delete /tmp/perf (it also stops itself)
```

From Windows wrap each in `MSYS_NO_PATHCONV=1 wsl -e sh -c '...'`. `CGIS="status coin-seq"` stages more CGIs, and `CGI=coin-seq` picks the one that `compare`, `profile` and `load` use. `load`'s 5th argument is a client timeout in seconds (default 60). Needs `sshpass` in WSL. After a reflash, delete `/tmp/cf_known_hosts_loadtest`, because the router's host key changes. The user's own `known_hosts` is never used.

## Rules learned the hard way

- **Load from the PC over the LAN, never from the router itself.** Clients running on the router use up the same 64 MB, and it ran out of memory with 40 of them. Requests from 127.0.0.1 also have no ARP entry, so every one paid `mac_for_ip`'s old 1 s ping fallback. The numbers were meaningless.
- **Use the real poll pacing (think time 4).** The portal waits for each answer, then 4 s (2 s while paying, 15 s hidden), see `portal/PortalApp.tsx`. Back-to-back polling with think 0 is a stress test, not what customers do. Judge by "longest wait between fresh answers". That is what a customer sees as the portal freezing.
- **Never edit the live `/www` or `/etc/pisowifi` to try something.** Stage to `/tmp/perf`, test on :8081, and compare with :80. `compare` must say `OUTPUT IDENTICAL` before a performance change is acceptable.
- **Profile with a client that has a session.** A client without one skips half the script. `profile` picks one from `/tmp/pisowifi/sessions` when there is one. Times jump by ±10 ms because `/proc/uptime` has 10 ms resolution, so rerun before believing a small number.
- **Look at the time to the first byte, not just the total.** In one test the connection was instant and the first byte took 15 s. That pointed at uhttpd parking requests, not at the network or the TCP SYN limit (fw4 `syn_flood`, 25/s).
- **The staged copy uses the live versions of anything not staged** (e.g. `device-status.sh`, the nft sets, `/tmp/pisowifi` state). That's fine for read-only CGIs like `status`. Don't stage CGIs that change things (credit, claim, pause) and then load-test them.

## What we know (CF-EW71, 64 MB RAM, 2026-12-04, firmware after d9e7907)

- **Memory isn't the bottleneck.** About 55 MB is usable. The kernel and Wi-Fi drivers hold most of it, the scripts themselves about 4 MB. `min_free_kbytes=8192` is the reserve: as MemAvailable nears about 8 MB the kernel starts killing processes. Under load it stayed at 9 to 13 MB.
- **CPU per request is the bottleneck.** `status` cost about 300 ms with a session before d9e7907 and about 110 ms after. Of that, about 80 ms is just sourcing `cgi-common.sh` (`config.sh` + `license.sh`, about 1400 lines of shell), and every `$(...)` is about 4 ms (a fork). The router answers about 9 status requests a second now, which is roughly 40 phones polling every 4 s.
- **uhttpd `max_requests` is a trade-off.** Stock 3 parks the rest, and under steady load a parked request can wait until the load stops (30 to 40 s freezes at 30 phones). The firmware sets 10 (`uci-defaults/99-chromefi-pisowifi`). With 30, 20 back-to-back clients ran fair, but only about 8.8 MB stayed free. Too close.
- **Tried and rejected:** a client-side timeout plus immediate retry in the portal, at 6 s and at 12 s. The retried request is a new one and goes first, but the abandoned one still runs. Throughput fell (8 to 5 per second) and the typical phone waited longer.

Baseline to compare against (`load N 80 4`, CF-EW71, after d9e7907):

| Phones | Answers/s | Typical / worst phone's longest wait | Lowest MemAvailable |
|---|---|---|---|
| 30 | ~7 | 4.7 s / 4.9 s | ~8.8 MB |
| 60 | ~9 | 5.5 s / 32 s (over capacity) | ~10.6 MB |

## If more is needed

Past about 40 phones the next step is to stop paying for a shell per poll. Options: move `status` into uhttpd itself (`uhttpd-mod-ucode`, a ucode handler, roughly 10x), or cut what every CGI sources (split `config.sh` so `status` loads only what it uses, saving up to about 80 ms of the 110). Either is a design change to discuss with the user first. Then stage it and measure here the same way.

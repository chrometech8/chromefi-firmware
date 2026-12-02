#!/usr/bin/env python3
"""Fills the devserver's data with ~13 months of believable vendo activity,
so the owner dashboard has something to show in review. Devserver only:
it writes /etc/pisowifi/data and /tmp/pisowifi, which on a real router are
live customer data - never run it there.

The existing data directory is moved aside first (data.bak-<epoch>), so
`mv` it back to undo.

Usage (in WSL, after ./setup.sh): python3 seed_demo.py
"""
import os
import random
import shutil
import time

DATA = "/etc/pisowifi/data"
STATE = "/tmp/pisowifi"
DAYS = 400

# rates.txt: "<pesos> <minutes> <mbps>" - same defaults as config.sh.
RATES = [(5, 30, 5), (10, 60, 10), (20, 120, 20)]
MINUTES = {p: m for p, m, _ in RATES}

# Share of the day's customers in each local hour: quiet overnight,
# busy after school/work, peak 7-9 PM.
HOUR_WEIGHT = [1, 0.5, 0.3, 0.2, 0.2, 0.4, 1, 2, 3, 3, 3.5, 4,
               5, 4.5, 4, 4.5, 5.5, 7, 8.5, 10, 10, 8, 5, 2.5]

random.seed(20261203)
now = int(time.time())


lt0 = time.localtime(now)
MIDNIGHT = now - (lt0.tm_hour * 3600 + lt0.tm_min * 60 + lt0.tm_sec)

# Campaigns (format: config.sh campaigns_active). start/end are days ago,
# None for open-ended; days are weekday digits with 0 = Sunday.
CAMPAIGNS = [
    dict(id=1, name="Happy Hour", enabled=1, start=60, end=None, days="12345",
         **{"from": "13:00", "to": "16:00"}, rules={5: 45, 10: 90, 20: 180}),
    dict(id=2, name="Night Promo", enabled=1, start=30, end=None, days="0123456",
         **{"from": "22:00", "to": "02:00"}, rules={5: 60, 10: 120, 20: 240}),
    dict(id=3, name="Undas Weekend", enabled=1, start=34, end=31, days="0123456",
         **{"from": "00:00", "to": "00:00"}, rules={5: 40, 10: 80}),
    dict(id=4, name="Student Promo", enabled=0, start=None, end=None, days="12345",
         **{"from": "16:00", "to": "19:00"}, rules={5: 40}),
]


def ymd(days_ago):
    return "" if days_ago is None else time.strftime("%Y-%m-%d", time.localtime(MIDNIGHT - days_ago * 86400 + 43200))


def promo_for(t, pesos):
    """(campaign id, minutes) of the best promo running at t, as the router picks it."""
    lt = time.localtime(t)
    tod = lt.tm_hour * 60 + lt.tm_min
    best = None
    for c in CAMPAIGNS:
        if not c["enabled"] or pesos not in c["rules"]:
            continue
        s = int(c["from"][:2]) * 60 + int(c["from"][3:])
        e = int(c["to"][:2]) * 60 + int(c["to"][3:])
        opened = t  # the day the window opened
        if s < e and not (s <= tod < e):
            continue
        if s > e:
            if tod >= s:
                pass
            elif tod < e:
                opened = t - 86400
            else:
                continue
        ol = time.localtime(opened)
        day = time.strftime("%Y-%m-%d", ol)
        if str((ol.tm_wday + 1) % 7) not in c["days"]:
            continue
        if ymd(c["start"]) and day < ymd(c["start"]):
            continue
        if ymd(c["end"]) and day > ymd(c["end"]):
            continue
        if not best or c["rules"][pesos] > best[1]:
            best = (c["id"], c["rules"][pesos])
    return best


def day_start(t):
    lt = time.localtime(t)
    return t - (lt.tm_hour * 3600 + lt.tm_min * 60 + lt.tm_sec)


def write_usage(events):
    """Data Usage history (formats: config.sh, USAGE_HOURLY_FILE): each
    purchase streams a few Mbps on average for the time it bought, upload
    about a tenth of download. Its own RNG, so the transactions stay as they were."""
    rng = random.Random(42)
    this_hour = now - now % 3600
    hourly, devices, acc = {}, {}, {}
    for t, mac, secs in events:
        mbps = rng.uniform(0.4, 3.5) * rng.uniform(0.3, 0.9)  # averaged over the session
        end = min(t + secs, now)
        h = t - t % 3600
        while h < end:
            part = min(end, h + 3600) - max(t, h)
            down = part * mbps * 125000
            up = down * rng.uniform(0.06, 0.14)
            r = hourly.setdefault(h, [0, 0])
            r[0] += down * 1.03  # plus the router's own traffic
            r[1] += up * 1.05
            if h == this_hour:
                a = acc.setdefault(mac, [0, 0])
                a[0] += down
                a[1] += up
            elif now - h < 31 * 86400:
                d = devices.setdefault((day_start(h), mac), [0, 0])
                d[0] += down
                d[1] += up
            h += 3600
    with open(DATA + "/usage_hourly.txt", "w") as f:
        for h in sorted(hourly):
            if h < this_hour:
                f.write("%d %.0f %.0f\n" % (h, hourly[h][0], hourly[h][1]))
    with open(DATA + "/usage_devices.txt", "w") as f:
        for (day, mac), (down, up) in sorted(devices.items()):
            f.write("%d %s %.0f %.0f\n" % (day, mac, down, up))
    with open(DATA + "/usage_plan.txt", "w") as f:
        f.write("50 0\n")
    os.makedirs(STATE + "/usage", exist_ok=True)
    cur = hourly.get(this_hour, [0, 0])
    with open(STATE + "/usage/acc", "w") as f:
        f.write("H %d %.0f %.0f\n" % (this_hour, cur[0], cur[1]))
        for mac, (down, up) in acc.items():
            f.write("D %s %.0f %.0f\n" % (mac, down, up))
    with open(STATE + "/usage/sampled_at", "w") as f:
        f.write("%d\n" % (now - 120))


def code():
    return "%04X-%04X" % (random.getrandbits(16), random.getrandbits(16))


def main():
    if not os.path.isdir("/etc/pisowifi"):
        raise SystemExit("Run ./setup.sh first.")
    if os.path.isdir(DATA):
        backup = "%s.bak-%d" % (DATA, now)
        shutil.move(DATA, backup)
        print("Moved existing data to", backup)
    os.makedirs(DATA)
    os.makedirs(STATE + "/sessions", exist_ok=True)

    with open(DATA + "/rates.txt", "w") as f:
        for p, m, s in RATES:
            f.write("%d %d %d\n" % (p, m, s))

    macs = ["%02x:%02x:%02x:%02x:%02x:%02x" % tuple([0x5c] + [random.randrange(256) for _ in range(5)])
            for _ in range(80)]
    regulars = macs[:20]

    tx = []
    used_vouchers = []
    events = []  # (start, mac, seconds bought), for the usage history
    lt = time.localtime(now)
    midnight = now - (lt.tm_hour * 3600 + lt.tm_min * 60 + lt.tm_sec)
    for back in range(DAYS, -1, -1):
        day = midnight - back * 86400
        wd = time.localtime(day).tm_wday
        # Slow growth over the year, busier weekends, day-to-day noise.
        base = 55 * (0.7 + 0.3 * (DAYS - back) / DAYS) * (1.25 if wd >= 5 else 1.0)
        customers = max(5, int(random.gauss(base, base * 0.18)))
        weights = HOUR_WEIGHT
        for _ in range(customers):
            hour = random.choices(range(24), weights)[0]
            t = day + hour * 3600 + random.randrange(3600)
            if t > now:
                continue
            mac = random.choice(regulars if random.random() < 0.5 else macs)
            if random.random() < 0.14:
                pesos = random.choice([5, 10, 10, 20])
                c = code()
                secs = MINUTES[pesos] * 60
                tx.append((t, "%d voucher %s %s %d" % (t, mac, c, secs)))
                events.append((t, mac, secs))
                used_vouchers.append((c, secs, t - random.randrange(86400, 20 * 86400), t, mac))
            else:
                pesos = random.choices([5, 10, 20], [5, 4, 1.5])[0]
                best = promo_for(t, pesos)
                events.append((t, mac, (best[1] if best else MINUTES[pesos]) * 60))
                if best:
                    tx.append((t, "%d coin %s %d %d %d" % (t, mac, pesos, best[1] * 60, best[0])))
                else:
                    tx.append((t, "%d coin %s %d %d -" % (t, mac, pesos, MINUTES[pesos] * 60)))
    with open(DATA + "/campaigns.txt", "w") as f:
        for c in CAMPAIGNS:
            f.write("%d|%d|%s|%s|%s|%s|%s|%s|%s\n" % (
                c["id"], c["enabled"], ymd(c["start"]), ymd(c["end"]), c["days"], c["from"], c["to"],
                ",".join("%d:%d" % r for r in sorted(c["rules"].items())), c["name"]))

    tx.sort()
    with open(DATA + "/transactions.log", "w") as f:
        f.writelines(line + "\n" for _, line in tx)

    with open(DATA + "/vouchers.txt", "w") as f:
        for c, secs, created, used, mac in used_vouchers[-150:]:
            f.write("%s %d %d %d %s 0\n" % (c, secs, created, used, mac))
        # Unsold stock, including two speed vouchers and an odd 5-hour one
        # with no matching rate (shown without a price).
        for secs, mbps, n in [(1800, 0, 32), (3600, 0, 28), (7200, 0, 13), (7200, 15, 2), (18000, 0, 4)]:
            for _ in range(n):
                f.write("%s %d %d 0 - %d\n" % (code(), secs, now - random.randrange(3 * 86400), mbps))

    write_usage(events)

    for name in ("blocked_macs.txt", "paused_sessions.txt"):
        open(DATA + "/" + name, "w").close()

    # A handful of devices online right now.
    sessions = STATE + "/sessions"
    for name in os.listdir(sessions):
        os.remove(os.path.join(sessions, name))
    for mac in random.sample(macs, 7):
        with open(os.path.join(sessions, mac.replace(":", "-")), "w") as f:
            f.write("%d %d\n" % (now + random.randrange(300, 5400), random.choice([5, 10, 20])))

    print("Wrote %d transactions over %d days, %d unsold vouchers, 7 active sessions."
          % (len(tx), DAYS, 79))


if __name__ == "__main__":
    main()

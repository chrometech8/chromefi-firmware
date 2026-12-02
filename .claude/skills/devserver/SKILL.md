---
name: devserver
description: Exercise the OpenWrt router's real cgi-bin endpoints (portal, admin API, ESP32 poll/credit) locally with stubbed uci/ubus/jsonfilter, no router or flash needed, and syntax-check every router shell script. Use after changing anything under openwrt/rootfs/ (cgi-bin scripts, /etc/pisowifi helpers, UCI defaults) or when debugging router API behavior.
---

# Router devserver: run the real CGI scripts locally

Everything here runs in **WSL** (the scripts are BusyBox-style `sh` and source `/etc/pisowifi/*.sh` by absolute path). From Windows, wrap commands as `wsl -e sh -c '...'`. The repo is at `/mnt/d/Desktop/chrometech/chromefi-firmware` inside WSL.

## 0. Syntax check (always, after any shell change)

```sh
sh openwrt/devserver/syntax_check.sh | grep -v '^OK'
```

No output means every CGI, helper, init script and uci-default parses. Then grep the changed files for bashisms the router's `ash` won't accept: `[[`, `==` inside `[ ]`, arrays, `function` keyword, `local -a`, `$'...'`.

## 1. One-time setup

```sh
ls -l /etc/pisowifi     # already set up if these are symlinks into the repo
sh openwrt/devserver/setup.sh   # needs sudo once; links /etc/pisowifi/*.sh to this checkout
```

`setup.sh` symlinks, so later edits are live. If `/etc/pisowifi` points at a different checkout (e.g. the old `chromefi/openwrt` copy), rerun `setup.sh` from this repo. It uses `ln -sf`, so it re-points cleanly. Undo with `sudo rm -rf /etc/pisowifi` only if the user asks.

## 2a. Through the server (closest to the real router)

```sh
sh openwrt/devserver/run.sh      # background it; serves rootfs/www on :8090
```

```sh
# portal / unauthenticated
curl -s localhost:8090/cgi-bin/status
# admin: log in, keep the pwadmin cookie (dev default password is "admin")
curl -s -c /tmp/cj -X POST -d '{"password":"admin"}' localhost:8090/cgi-bin/login
curl -s -b /tmp/cj localhost:8090/cgi-bin/get-settings
```

The router UI (`openwrt/frontend`, `npm run dev`) proxies `/cgi-bin` to this server, so the same setup lets you click through the admin dashboard and portal.

## 2b. Direct invocation (fastest for one endpoint)

Same environment `run.sh` builds, then CGI vars by hand:

```sh
D=openwrt/devserver
export PATH="$PWD/$D/stubs:$PATH" UCI_DEV_STATE="$PWD/$D/.state" \
       UCI_SEED_PISOWIFI="$PWD/openwrt/rootfs/etc/config/pisowifi"
REQUEST_METHOD=GET QUERY_STRING='mac=aabbccddeeff' REMOTE_ADDR=10.0.0.250 \
  sh openwrt/rootfs/www/cgi-bin/esp32-poll
body='{"amount":5}'
printf '%s' "$body" | REQUEST_METHOD=POST CONTENT_LENGTH=${#body} \
  CONTENT_TYPE=application/json REMOTE_ADDR=10.0.0.250 \
  sh openwrt/rootfs/www/cgi-bin/credit
```

Read the script's own header comment for the exact parameters it expects (ESP32 endpoints authenticate with the shared secret configured in UCI). For an admin endpoint, set `HTTP_COOKIE="pwadmin=<token>"` from a prior `login` run.

## State

UCI values live as JSON in `openwrt/devserver/.state/` (gitignored), seeded from `rootfs/etc/config/pisowifi` on first read. Inspect it to confirm a write landed; delete a file there to reset that config to defaults. Runtime data scripts write under `/etc/pisowifi/data` and `/tmp`.

## Check, don't just run

For each changed endpoint: the happy path response, the unauthenticated/bad-secret response, malformed input, and the resulting UCI/state change. Every response must start with a `Content-Type` header and be valid JSON (pipe the body through `python3 -m json.tool`). Stop the background server when done.

The `devserver/test_*.sh` scripts are small regressions for the JSON field parsing and the uci stub; run them if you touched either.

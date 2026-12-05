---
name: release-guide
description: Work out which ChromeFi release workflows (release-cfew71-openwrt, release-netisoap300-openwrt, release-esp32, release-flasher) a change needs, in what order, and what to check after they run. Advisory only, it never triggers a release. Use when a fix or feature in this repo is done and needs to reach routers, ESP32 boards, or Flasher users, or when a user reports a fix "still not working" in the field.
---

# Release guide (advice only)

Releases ship to customer hardware and are started by a person from **GitHub → Actions → <workflow> → Run workflow** (each asks for a `reason`). Never run `gh workflow run` or otherwise trigger one; give the user the plan.

## 1. Map changed paths to workflows

Diff since each component's last release (find it with `git log --oneline -- <VERSION file>`; the bump commits are tagged `[skip ci]`):

```sh
git log --oneline <last-bump>..HEAD -- openwrt/ esp32/ flasher/
```

| Changed | Workflow | Reaches users how |
|---|---|---|
| `openwrt/rootfs/**`, `openwrt/frontend/**` (shared by both routers) | `release-cfew71-openwrt` and/or `release-netisoap300-openwrt`, for each router that should get it | Router firmware update from the admin dashboard or Manager's Update now (sysupgrade). No ESP32 reflash. |
| `openwrt/image/**` | `release-cfew71-openwrt` | Same, Comfast EW-71 only. |
| `openwrt/boards/oap300/**` | `release-netisoap300-openwrt` (over an hour) | Same, Netis OAP300 only. |
| `esp32/pisowifi_coinslot/**` | `release-esp32` | Reflash the ESP32 with the Flasher. It fetches the new version from ChromeFi Manager. |
| `esp32/**` and the Flasher's bundled fallback matters (offline use) | `release-esp32` **then** `release-flasher` | `release-esp32` commits the new build into `flasher/firmware/`; the Flasher only bundles it after its own release. |
| `flasher/app/**`, `flasher/build.ps1`, `flasher/requirements.txt` | `release-flasher` | Users download the new Flasher zip from Downloads. |
| A protocol change across components (pairing, shared secret, poll/credit format, serial lines the Flasher parses) | All affected, **router first** if it stays backward compatible, otherwise call out the incompatibility window explicitly. | |

Docs-only or `.claude/` changes need no release.

## 2. Pre-flight before the user clicks Run

- Work is committed and pushed to `main` (the workflows build `main`). The user pushes.
- Local checks passed: `devserver` skill for router changes, `npm run build` in `openwrt/frontend/` if the UI changed.
- For `release-esp32`: the repo Actions secret `ESP32_SHARED_SECRET` is set if the build should carry the real fallback secret (otherwise it builds with the placeholder; per-device provisioned secrets still work).
- `FIRMWARE_CI_INGEST_TOKEN` exists here and matches chromefi-manager's (only worth checking if a previous publish step failed with 401/403).
- The `VERSION` file holds the version that will be **built**; the workflow bumps it afterwards. Tell the user the exact version number they'll get.

## 3. After it runs

- The run is green, including **Publish to ChromeFi Manager** and **Commit the bumped VERSION**.
- The new version appears on ChromeFi Manager's Images page for that device type.
- The user should `git pull` before editing again (the bump commit lands on `main`).
- If someone reports the bug is still there, first check which version they're running against the version that contains the fix; an older number means they haven't updated, not that the fix failed.

## Output

Give: which workflows, in order, the `reason` text to paste for each, the version each will produce, and how the user (or end customer) picks it up.

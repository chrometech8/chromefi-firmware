# Claude Code

`.claude/settings.json` sets `"model": "opus"`, the default for every contributor's session on this repo, and denies force-push, `git reset --hard`, and `gh workflow run` (releases ship firmware to customers and are triggered by a person, see `releases.md`).

Match the rigor to the decision. A change to how the router, ESP32 and Flasher talk to each other (pairing, shared secret, polling, provisioning) or anything with no existing precedent here gets at least two approaches compared before committing to one, since it ships to hardware already in the field. Routine fixes with an obvious shape need one careful pass.

**Model routing.** Architecture, protocol and design decisions, new features, and anything ambiguous stay on this session's own model (opus). Once a task is confirmed routine (a mechanical refactor, a rename, a dedupe, a bug fix whose root cause is known), delegate it to the `routine-task` subagent (`.claude/agents/routine-task.md`, pinned to sonnet) via the Agent tool.

**Verify before reporting done.** For a CGI/shell change, run it through the devserver and check the actual response (see `openwrt.md`). For ESP32 and Flasher changes that can't be run here, say plainly what was and wasn't verified.

**Skills** (`.claude/skills/`): `devserver` runs and checks the router CGI scripts locally, `release-guide` works out which release workflows a change needs (advice only), `router-load-test` load-tests and profiles the real router and compares a change against what's installed. Use them instead of rediscovering those steps.

**Git and secrets.** Commit straight to `main`, never a feature branch or PR; if the checkout is on another branch, ask before moving the work to `main` (README "Pushing changes"). The user pulls and pushes; don't push from the session. Never run a destructive git command unless explicitly asked. Never write a secret value (`ESP32_SHARED_SECRET`, `FIRMWARE_CI_INGEST_TOKEN`, Wi-Fi passwords, manager credentials) into a commit message, a doc, or any output; refer to it by name only.

`.claude/settings.local.json` and `.claude/docs/ticket-workflow.md` are personal and gitignored.

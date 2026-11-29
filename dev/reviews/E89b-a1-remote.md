VERDICT: PASS
MERGE
Fetched: `task/E89b` HEAD @ 1a3f782 (`E89b: every package manager's audit gates a dependency change (PR-113) - attempt 1`) + working tree (clean), a fresh clone; merge-base with `next` a56bbaa · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`, then `git status --porcelain test/fixtures`), D2 (`node tools/build-manifest.mjs --check`, `node tools/find-specifics.mjs --check`), D3 (the byte check), D4 (the staged guards), D5 (`node bin/devos.mjs --version`), D6 (actionlint 1.7.7 on the repository, and E86b's installed-project command), D7 (`gh api …/actions/runs?head_sha=1a3f782…` and run 46257778865's jobs), D9 (`git diff --name-only ca22d82 1a3f782`, `git diff --name-only next...HEAD`), D10 (gitleaks `git --redact --no-banner .`) · Refused calls: none

E89b makes the dependency gate and the launch task's readiness audit run the project's own package manager's audit instead of pnpm's.
- **Each manager's audit** comes from `package-manager.mjs`: `npm audit --json`; pnpm as before; `yarn audit --json`; `yarn npm audit --all --recursive --json` for Yarn 2+, which audits direct dependencies only without `--recursive`; `bun audit --json`.
- **One reader.** `deps.mjs` `blockingAdvisories` reads the five report shapes into one list of high and critical advisories, by GHSA id. Output that is not a report fails the gate, in the manager's own words when it gives them.
- **When it runs.** The gate runs when a manifest or any manager's lockfile changed. A missing lockfile names the project's own.
- **Waivers.** They are the owner's only: `guards.audit_waivers` in `devos/project.json`, `{ id, decision }`. An entry without a decision waives nothing, and the note names every waived advisory. pnpm's `pnpm.auditConfig` still applies, and the reviewer's prompt now fails a manager's ignore setting added without the owner's recorded decision.
- **Readiness** uses the same audit, lockfile and waivers.
- **Method and tests.** PR-113, `AUTOMATION.md` (the `deps` entry, `readiness.mjs`, *Audit waivers*), `READINESS.md`, the reviewer's prompt, the guards `$comment`, the changelog and the manifest. Two new tests read each manager's real audit report (fixtures measured 2026-11-29) and gate an npm project with waivers.

The package is the reviewer's own, built on a scratch clone and rehearsed on a fresh clone of `task/E89b`. So this check proves the builder's commit is that package byte for byte (D3 and S1's count), runs every row again on the commit, and reads the changed lines again: `deps.mjs`'s reader, `audit()` and the waivers, the gate's lockfile and PR-94 order, `readiness.mjs`'s check, and the reviewer's prompt. Deep review (risk 3, Opus).

Ledger: P1/P2/S1 — PASS — the report: `13 as before, 0 new present`, then `13 modified, 5 new, 0 deleted, 0 other`; here `git diff --name-only ca22d82 1a3f782` lists the 18 paths and `dev/reports/E89b.md`, and nothing under `dev/fences/` or `dev/LEDGER.md`
Ledger: D1 — PASS — the full run here: `tests 775 · pass 775 · fail 0`, exit 0; afterwards `git status --porcelain test/fixtures` printed nothing (the fixtures are committed). The builder's Windows run: `tests 775 · pass 700 · fail 0 · skipped 75`, and only `?? test/fixtures/audits/` before its commit, then `18 files, 0 differ`, as the fence says
Ledger: D2 — PASS — `manifest up to date (370 files)`; `0 0`
Ledger: D3 — PASS — `18 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (377 files scanned)`, `guard:manual PASS (140 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.0-rc.1`
Ledger: D6 — PASS — actionlint 1.7.7 on the repository: `exit 0`, no output; on an installed project: `15 workflows, exit 0` (the builder's report shows the same, with its 1.7.7 binary off PATH, as on earlier tasks)
Ledger: D7 — PASS — engine-ci run 46257778865 on 1a3f782, attempt 1, `completed success`: `checks success`, `test (ubuntu-latest) success`
Ledger: D8 — N/A — none by the owner's decision (D-E19, amended): the live checks run in E91; no workflow changed, and `deps-gate.test.mjs` (f) reads each manager's real report
Ledger: D9 — PASS — `git diff --name-only next...HEAD`: the 18 paths of S1, `dev/reports/E89b.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E89b.md`, `dev/fences/E89b/**` (with this review, `dev/reviews/E89b-a1-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` (and the builder's gitleaks 8.30.1: `no leaks found`, 321 commits)

Scope: in fence. The builder's commit changes exactly S1's 18 paths and writes its report. Nothing under `dev/fences/E89b/` was edited, and no cycle, adoption, upgrade, real audit or AI tool ran.

Method (payload changes only):
- PR-113 is the next id, and the live maximum moved to PR-113. It amends PR-85, PR-88 and PR-112.
- `AUTOMATION.md` names the new setting `guards.audit_waivers` (*Audit waivers (PR-113)*) and each manager's audit in the `deps` entry and the `readiness.mjs` row. No new script, guard, workflow, variable, label or `/devos` command: `guard:manual` stays at 140.
- Non-waivable rules unchanged: human gates; role surfaces (`devos/**` and `devos.config.json` stay denied to the builder, so no agent can add a waiver); a red check still overrides PASS (the gate and readiness fail as before); secrets never in files; the runner owns git.
- PR-94 holds: `DEVOS_GUARDS_NO_AUDIT=1` is still checked before the audit runs (`hardening` (h)), so publish runs no package manager.
- PR-85 is stricter, not weaker: the same high and critical advisories block, an audit that gives no report still fails, and the gate now also runs on an npm, yarn or bun lockfile change.

Owner attention:
- **A waiver is yours to write.** Add `{ "id": "GHSA-…", "decision": "<your decision, with the date>" }` to `guards.audit_waivers` in `devos/project.json`, then run `node scripts/devos/config.mjs --write` and commit both.
- **A manager's own ignore setting still works.** These are pnpm's `pnpm.auditConfig` in `package.json` and Yarn's `npmAuditIgnoreAdvisories` in `.yarnrc.yml`, both files a builder may change. The gate cannot see those settings, so the reviewer's prompt now fails one added without your recorded decision. A cycle's reviewer is the check here.
- **learn-coptic:** T01's PASS accepted 25 advisories. Those that are high or critical and still there will fail its first dependency task after the upgrade, until each is upgraded or waived. Decide them in E91.
- **Not run here:** a real audit on GitHub through the cycle. That is E91's.

Commit message: E89b: every package manager's audit gates a dependency change (PR-113) - PASS a1
Next prompt: none yet. E90 (removing the engine from a project) is a new design, so its short design fence (v1) comes first, for the owner's yes. It is written from `next` after this merge, on "merged E89b — write E90's design", on `task/E90`.

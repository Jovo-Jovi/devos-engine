VERDICT: PASS
MERGE
Fetched: `task/E92` HEAD @ ab7d48d (`E92: 1.14.1, change requests run again - attempt 1`) + working tree (clean), a fresh clone; merge-base with `main` 8c36f08 (`Release v1.14.0`) · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`, then `git status --porcelain test/fixtures`), D2 (`node tools/build-manifest.mjs --check`, `node tools/find-specifics.mjs --check`), D3 (the fence's byte check), D4 (the command of `dev/fences/E53c2.md` D4), D5 (`node bin/devos.mjs --version`), D6 (actionlint 1.7.7 on the repository; the command of `dev/fences/E86b.md` D6), D7 (`gh run view 46637850251`), D8 (`node tools/release-check.mjs`), D9 (`git diff --name-only main...HEAD`), D10 (`gitleaks git --redact --no-banner .`, 8.24.3), `git diff --stat bb10ecb..ab7d48d`, `git diff main...HEAD` on every changed path outside `dev/` · Refused calls: none

E92 is 1.14.1, the fix for the defect the owner's check of 1.14.0 found on 2026-12-01. learn-coptic's first change request (issue #14) failed at startup, run 46627477292: `Invalid workflow file` at `devos-intake.yml` line 581, "The nested job 'intake' is requesting 'actions: read, issues: read, pull-requests: read', but is only allowed 'actions: none, issues: none, pull-requests: none'". GitHub checks every job of a called workflow against its caller's grant, even a job whose `if` skips it. `revise` called `devos-intake-planner.yml` with `contents: read` only, so on 1.14.0 no change request, `/devos intake` or `/devos revise` runs. The package:
- **`revise` grants the four reads** the planners' `intake` job asks for, with a comment that says why. The planners' `revise` job still asks only `contents: read`, so its token is that.
- **PR-114** amends PR-107, and the live maximum is now PR-114.
- **`test/called-workflows.test.mjs`:** C1 checks every workflow call in the payload and the engine's own workflows; C2 refuses 1.14.0's grant, naming the job and its three reads. C1 failed on 8c36f08 in the rehearsal.
- **1.14.1** in `package.json`, the README, the manifest (`engine_version` and the two payload files' hashes) and `test/version.test.mjs`; the changelog's `## 1.14.1 — 2026-12-01`.
- **Two tests that pinned the last release's text** now read it: `cheaper-reviews` (e) and `deps-gate` (g).

The package is the reviewer's own, built on a scratch copy of `main` and rehearsed on a fresh clone of `task/E92`. So this check proves the builder's commit is that package byte for byte, runs every row again on the commit, and reads the changed lines again. Light review (risk 2): one permission block, read only, and no job's token gains anything.

Ledger: P1/P2/S1 — PASS — the report: on bb10ecb, clean, merge-base 8c36f08, `devos 1.14.0`, `9 as before`, then `9 modified, 1 new, 0 deleted, 0 other`; `git diff --stat bb10ecb..ab7d48d` lists the 10 paths and `dev/reports/E92.md`, nothing else
Ledger: D1 — PASS — here (Linux, alone): `# tests 782`, `# pass 782`, `# fail 0`; `git status --porcelain test/fixtures` prints nothing. The builder's Windows run: tests 782, pass 707, fail 0, skipped 75, as the fence expects
Ledger: D2 — PASS — `manifest up to date (370 files)`; `0 0`
Ledger: D3 — PASS — `10 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (377 files scanned)`, `guard:manual PASS (140 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.1`
Ledger: D6 — PASS — actionlint 1.7.7 on the repository: `exit 0`, no output; on an installed project: `15 workflows, exit 0`. The builder ran the repository command through Git bash (actionlint is not on its PATH; PowerShell does not expand the globs), as its report says: same command, same result
Ledger: D7 — PASS — engine-ci run 46637850251 on ab7d48d, attempt 1, `completed success`: `checks success`, `test (ubuntu-latest) success`
Ledger: D8 — PASS — `release check: ok (430 files scanned)`, no release-candidate part, exit 0 (the builder's report: the same line)
Ledger: D9 — PASS — `git diff --name-only main...HEAD`: the 10 paths of S1, `dev/reports/E92.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E92.md`, `dev/fences/E92/**` (with this review, `dev/reviews/E92-a1-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` (and the builder's gitleaks 8.30.1: `no leaks found`)

Scope: in fence. The builder's commit changes exactly S1's 10 paths and writes its report. No tag, release, merge, cycle or intake was run.

Method (payload changes only):
- **Rules checked:**
  - human gates unchanged: intake and revise still open pull requests that wait for your merge;
  - role surfaces unchanged: the planners still hold a token that only reads and only their tool's keys (PR-107; `intake-two-jobs` S1 passes);
  - a red check still overrides PASS;
  - no secret in a file (D4, D10);
  - the runner still owns git: the planners' jobs push nothing.
- **Precedent:** PR-114, the next id after PR-113, and the live maximum moved with it.
- **The manual:** no new script, guard, workflow, variable, label or command, so `AUTOMATION.md` needs nothing (`guard:manual PASS (140 names checked)`).

Owner attention:
- **Release 1.14.1 from `main`** (D-E19 as amended; `dev/RELEASE.md` *Each release*; the changelog heading is already dated):
  - squash `task/E92` into `main` as `Release v1.14.1`, then fast-forward `next` to `main`;
  - run the release check and gitleaks on `main`;
  - run engine-ci on `main` with Windows (*Run workflow*). With 782 tests, Windows may again come close to its 25-minute limit (19 minutes for 780 on 2026-12-01). If it is cancelled with no failure, run it again; E91b's fix (45 minutes) can be a later task;
  - tag `v1.14.1` and create the release, which becomes GitHub's latest.
- **Then learn-coptic:**
  - take 1.14.1 with `devos upgrade` and merge its pull request (as #13, with the ruleset's admin bypass);
  - then comment `/devos intake` on issue #14. That is the first planner run on 1.14.x, with Cursor.
- **learn-coptic's `main` stays red until #14's task lands.** This is the project's own gap, not the engine's: `package.json` has no `guards`, `typecheck` or `test` script, and lint has 5 errors.

Commit message: Release v1.14.1
Next prompt: none. After the release, learn-coptic upgrades and issue #14 is planned; what that run finds decides the next task.

VERDICT: PASS
MERGE
Fetched: `task/E91c` HEAD @ 6bfac80 (`E91c a1: the exact-file package (builder)`) + working tree (clean), a fresh clone; merge-base with `main` ffa2dd8 (`Release v1.14.3`, untagged; `next` is the same commit) · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`), then D2 (`node tools/build-manifest.mjs --check`, `node tools/find-specifics.mjs --check`), D3 (the fence's byte check), D5 (`node bin/devos.mjs --version`), D6 (`actionlint -color -shellcheck= -pyflakes= .github/workflows/*.yml`, 1.7.7), D8 (`node tools/release-check.mjs`), D10 (`gitleaks git --redact --no-banner .`, 8.24.3), D7 (`gh api …/actions/runs/47851111857`, `…/runs/47851111251` and their jobs), D9 (`git diff --name-only main...HEAD`), `git diff main...HEAD` · Refused calls: none

E91c gives engine-ci's test job 45 minutes in place of 25, so the manual Windows run finishes: for v1.14.3 it was cancelled at 25m5s with tests 794, pass 714, fail 0 (run 47829197433). It replaces E91b's fence v1 on `task/E91b` (v1.14.0, never built). Light review (risk 1): the engine repository's own CI and its test; nothing shipped, no payload, version, manifest or changelog change. The four changed lines were read: `timeout-minutes: 25` → `45` with a comment in `.github/workflows/engine-ci.yml`, and the same needle with a comment in `test/engine-ci.test.mjs`.

Ledger: P1/P2/S1 — PASS — the report: on 0209755, clean, merge-base ffa2dd8, `devos 1.14.3`, `2 as before`, then `2 modified, 0 new, 0 deleted, 0 other`
Ledger: D1 — PASS — here (Linux, alone): `# tests 794`, `# pass 794`, `# fail 0`; `git status --porcelain test/fixtures` prints nothing. The builder's Windows run: tests 794, pass 714, fail 0, skipped 80
Ledger: D2 — PASS — `manifest up to date (370 files)`; `0 0`
Ledger: D3 — PASS — `2 files, 0 differ`
Ledger: D4 — none, as the fence says (no payload file changes)
Ledger: D5 — PASS — `devos 1.14.3`
Ledger: D6 — PASS — actionlint 1.7.7 on `.github/workflows/*.yml`: `exit 0`, no output
Ledger: D7 — PASS — the push run 47851111857 on 6bfac80, attempt 1: `checks success`, `test (ubuntu-latest) success`. **The fix itself:** the manual run 47851111251 on 6bfac80, attempt 1: `test (windows-latest) success` from 15:12:10 to 15:35:12 (23m02s, under 45), `test (ubuntu-latest) success`, `checks success`
Ledger: D8 — PASS — `release check: ok (430 files scanned)`, exit 0
Ledger: D9 — PASS — `git diff --name-only main...HEAD`: `.github/workflows/engine-ci.yml`, `test/engine-ci.test.mjs`, `dev/reports/E91c.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E91c.md`, `dev/fences/E91c/**` (with this review, `dev/reviews/E91c-a1-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found`

Scope: in fence. No change to `--test-concurrency`, the matrix, the `checks` job's limit, the version, the changelog or any payload file; no tag, release, merge, cycle or intake.

Method (payload changes only): none — the engine's own CI, not a file it installs into projects; no precedent.

Owner attention:
- **Merge into `main`, then finish v1.14.3:** squash `task/E91c` into `main` as `E91c: the Windows engine-ci run gets 45 minutes`, fast-forward `next` to `main` (D-E19), then `dev/RELEASE.md` steps 2–4 on `main` (the release check, gitleaks, the Windows run) and step 6 (the tag `v1.14.3` and the release). The changelog heading is dated 2026-12-07; on a later day, set the date first (step 1).
- **Stale branch:** `task/E91b` (E91b's unbuilt fence on v1.14.0) can be deleted, with the others the kickoff lists.
- **Then learn-coptic:** `devos upgrade`; its next cycle is the first live run of E94's actions.

Commit message: E91c: the Windows engine-ci run gets 45 minutes — PASS a1
Next prompt: none — after the v1.14.3 release, E96's exact-file package (design v2 in the project, `claude/PLAN-E96-E97-v2.md`), on the owner's word

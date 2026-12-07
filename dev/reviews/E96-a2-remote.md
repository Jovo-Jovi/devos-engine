VERDICT: PASS
MERGE
Fetched: `task/E96` HEAD @ b5d2f21 (`E96 a2: the exact-file package (builder)`) + working tree (clean), a fresh clone; merge-base with `next` 7cb5c62 (`E91c: the Windows engine-ci run gets 45 minutes`; `main` is the same commit, v1.14.3) · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`), `git status --porcelain test/fixtures`, D2, D3, D4 (the command of `dev/fences/E53c2.md` D4), D5, D6 (actionlint 1.7.7, twice), D7 (`gh api …/actions/runs?head_sha=b5d2f21…` and its jobs), D8, D9 (`git diff --name-only next...HEAD`), D10 (gitleaks built from 8.24.3), `git diff fa7bc11 HEAD`, the report `dev/reports/E96.md` · Refused calls: none

E96 makes a product bug fix prove itself (X3, PR-118). Deep review (risk 3). Attempt 1's 15 files were read line by line in `dev/reviews/E96-a1-remote.md`. Its one defect is fixed here, and nothing else changed:
- **The diff since the fence v2 commit** (`git diff fa7bc11 HEAD`) is exactly the three files the focus names, plus `## Attempt 2` in the report:
  - `regression.mjs` imports `headOf` and reads the `- Regression:` line from the fence's head, as `fence-check.mjs` and publish do;
  - `regression.test.mjs` (j) adds the case of a bullet below the head: N/A, `ci-results.json` untouched;
  - `payload/manifest.json` has the script's new hash and nothing else.
- **Every Done-when row matches** here and in the builder's Windows run.

Ledger: P1/P2/S1 — PASS — the report: on fa7bc11, clean, merge-base 7cb5c62, `devos 1.14.3`, `15 as before`, then `3 modified, 0 new, 0 deleted, 0 other`
Ledger: D1 — PASS — here (Linux, alone): `# tests 804`, `# pass 804`, `# fail 0`; `git status --porcelain test/fixtures` prints nothing. The builder's Windows run: tests 804, pass 716, fail 0, skipped 88
Ledger: D2 — PASS — `manifest up to date (371 files)`; `0 0`
Ledger: D3 — PASS — `15 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (378 files scanned)`, `guard:manual PASS (141 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.3`
Ledger: D6 — PASS — actionlint `v1.7.7`: the repository's workflows exit 0; the installed project prints `15 workflows, exit 0`
Ledger: D7 — PASS — engine-ci run 47940588188 on b5d2f21, attempt 1, `completed success`: `checks success`, `test (ubuntu-latest) success`
Ledger: D8 — PASS — `release check: ok (431 files scanned)`, exit 0
Ledger: D9 — PASS — `git diff --name-only next...HEAD`: the 15 paths of S1, `dev/reports/E96.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E96.md`, `dev/fences/E96/**`, `dev/reviews/E96-a1-remote.md` (with this review, `dev/reviews/E96-a2-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` (and the builder's gitleaks 8.30.1: `no leaks found`)

Scope: in fence. The builder's commit changes exactly the three files the focus names and adds its report. No version or changelog change, no tag, release, merge, cycle or intake.

Method (payload changes only):
- **Rules checked:**
  - Human gates and role surfaces are unchanged. The reviewer prompt checks the runner's proof without installing or running the project (D-E18).
  - A red check still overrides PASS: `regression` is a required check, and a missing one is red in publish.
  - No secret is in a file (D4, D10).
  - The runner still owns git: the proof never commits, and the snapshot proves the job's tree is unchanged.
- **Precedent:** PR-118, the next id after PR-117, and the live maximum moved with it.
- **The manual:** the new script has its `AUTOMATION.md` row, naming the check `regression` (`guard:manual PASS (141 names checked)`). No new guard, workflow, variable, label or command.

Owner attention:
- **Merge into `next`, no release yet** (D-E19): squash `task/E96` into `next` as `E96: a product bug fix proves itself (PR-118)`. `main` stays on v1.14.3. The changelog line is in the fence's *For the owner*, for the release.
- **A crash of the proof** (a git error, say) ends the step with exit 1, as `readiness.mjs` does. Its worktrees are still removed. Kept as is, the existing pattern.
- **The release number:** E96 and E97 add features, so SemVer points to 1.15.0, not 1.14.4. Your word is still open; the release package asks for it.

Commit message: E96: a product bug fix proves itself (PR-118) — PASS a2
Next prompt: none yet — E98's fence after your merge into `next`, as you chose ("E96 first, then E98")

VERDICT: FAIL
FIX: the package's own defect. `regression.mjs` reads the `- Regression:` line from the whole fence, while `fence-check.mjs` and publish read it from the fence's head only (`headOf`). Read it from the head: import `headOf` and call `regressionLine(headOf(…))` in `main`. Add the case to `regression.test.mjs` (j): a fence with no line in its head and a `- Regression:` bullet in its prompt prints `regression: N/A (no - Regression: line)` and leaves `ci-results.json` untouched. `payload/manifest.json` takes the script's new hash. The reissued fence (v2) carries the three files.
Fetched: `task/E96` HEAD @ 57a390e (`E96 a1: the exact-file package (builder)`) + working tree (clean), a fresh clone; merge-base with `next` 7cb5c62 (`E91c: the Windows engine-ci run gets 45 minutes`; `main` is the same commit, v1.14.3) · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`), `git status --porcelain test/fixtures`, D2, D3, D4 (the command of `dev/fences/E53c2.md` D4), D5, D6 (actionlint 1.7.7, twice), D7 (`gh api …/actions/runs?head_sha=57a390e…` and its jobs), D8, D9 (`git diff --name-only next...HEAD`), D10 (gitleaks built from 8.24.3), the report `dev/reports/E96.md`, the defect reproduced (`regressionLine` on a fence's head and on its whole text; `regression.test.mjs` (j) with the new case, on attempt 1's script and on the fix) · Refused calls: none

E96 makes a product bug fix prove itself (X3, PR-118). The diff is attempt 1's exact copy of the 15 files. It adds the `- Regression:` line (`fence-check.mjs`), the prompts, publish's required check, the evidence section and the work-job step, and the new `regression.mjs`: two temporary worktrees outside the repository, a snapshot of the job's tree before and after, and removal on every exit. Deep review (risk 3). I read every changed line and both new files. I also checked the work job around the new step: the checkout has `fetch-depth: 0`, `origin/<base>` is set to the run's base, the builder's work is committed before `Builder outcome`, the job's token is read-only and not kept, and the step gets nothing the readiness step does not. Every Done-when row matches. One defect stops the merge:
- **What happens.** A fence with no `- Regression:` line in its head, but with a bullet such as `- Regression: the mobile menu no longer opens` in its prompt (a reviewer's attempt focus on a UI task, say), is read by `regression.mjs` as a malformed line. The work job then records a red check `regression` with `required: true`. Publish's `requiredFor` takes every result marked required, so the check is required there too. Every attempt of that task fails for a reason that is not the task's.
- **Reproduced.** `regressionLine(headOf(fence))` gives `found: false` and `regressionLine(fence)` gives `found: true` with the error. `regression.test.mjs` (j) with the new case: attempt 1's script prints `regression: FAIL — the - Regression: line is not …` and the test fails (`# fail 1`). With the fix, the file passes 10/10.
- **Why the tests missed it.** Every fence in the tests has the line in its head or no line at all.

Ledger: P1/P2/S1 — PASS — the report: on ac4cd96, clean, merge-base 7cb5c62, `devos 1.14.3`, `13 as before`, then `13 modified, 2 new, 0 deleted, 0 other`
Ledger: D1 — PASS — here (Linux, alone): `# tests 804`, `# pass 804`, `# fail 0`; `git status --porcelain test/fixtures` prints nothing. The builder's Windows run: tests 804, pass 716, fail 0, skipped 88
Ledger: D2 — PASS — `manifest up to date (371 files)`; `0 0`
Ledger: D3 — PASS — `15 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (378 files scanned)`, `guard:manual PASS (141 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.3`
Ledger: D6 — PASS — actionlint `v1.7.7`: the repository's workflows exit 0; the installed project prints `15 workflows, exit 0`
Ledger: D7 — PASS — engine-ci run 47932648763 on 57a390e, attempt 1: `checks success`, `test (ubuntu-latest) success`
Ledger: D8 — PASS — `release check: ok (431 files scanned)`, exit 0
Ledger: D9 — PASS — `git diff --name-only next...HEAD`: the 15 paths of S1, `dev/reports/E96.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E96.md`, `dev/fences/E96/**` (with this review, `dev/reviews/E96-a1-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` (and the builder's gitleaks 8.30.1: `no leaks found`)

Scope: in fence. The builder's commit changes exactly S1's 15 paths and writes its report. No version or changelog change, no tag, release, merge, cycle or intake. The defect is the package's, not the build's.

Method (payload changes only):
- **Rules checked:**
  - Human gates and role surfaces are unchanged. The reviewer prompt checks the runner's proof without installing or running the project (D-E18).
  - A red check still overrides PASS: `regression` is a required check, and a missing one is red in publish.
  - No secret is in a file (D4, D10).
  - The runner still owns git: the proof never commits, and the snapshot proves the job's tree is unchanged.
- **Precedent:** PR-118, the next id after PR-117, and the live maximum moved with it.
- **The manual:** the new script has its `AUTOMATION.md` row, naming the check `regression` (`guard:manual PASS (141 names checked)`). No new guard, workflow, variable, label or command.

Owner attention:
- **The fix is three files**: `regression.mjs` (one line and its import), `test/regression.test.mjs` (j) and `payload/manifest.json`. On the v2 build copy the full suite passes alone, 804/804. Attempt 2 is the same copy and rerun.
- **A crash of the proof** (a git error, say) ends the step with exit 1, as `readiness.mjs` does. Its worktrees are still removed (`finally` and `main`'s catch). Kept as is, the existing pattern.

Commit message: none (FIX)
Next prompt: `dev/fences/E96.md` v2 · `Execute dev/fences/E96.md exactly — attempt 2.`

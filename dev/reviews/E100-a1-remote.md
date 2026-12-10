VERDICT: PASS
MERGE
Fetched: `task/E100` HEAD @ 636177d (`E100 a1: exact-file package (builder)`) + working tree (clean), a fresh clone; merge-base with `main` 1205574 · Commands run: D1 (`node --test "test/*.test.mjs"`, alone), D2 (`build-manifest --check`, `find-specifics --check`), D3, D4 (E53c2's staged guards), D5, D6 (actionlint 1.7.7 on the repository's workflows; E86b's installed-project command), D7 (`gh api …/actions/runs?head_sha=636177d…` and its jobs), D8, D9 (`git diff --name-only origin/main...HEAD`), D10 · Refused calls: none

Attempt 1 copied the exact-file package of fence v1: 8 paths, all changed. The builder changed exactly those paths and
its report. `/devos fence` writes the fence again, the publish jobs tell the PR when no plan came, and 1.14.6 is
released. Review depth risk 2. I read every changed line:
- **The conditions.** `fence-resolve` now has `if: always() && needs.fence-prep.result == 'success'`. `fence`, the
  planner call, has `if: always() && needs.fence-prep.result == 'success' && needs.fence-resolve.result == 'success'`.
  The skipped `accept` job no longer skips them, and a failed `fence-prep` or `fence-resolve` still stops them.
  `fence-publish` keeps its own condition.
- **The folder.** `mkdir -p "$W"` comes before the first write in `intake-publish`, `revise-publish` and
  `fence-publish`. With no artifact, each one reaches its "not written" comment, and `fence-publish` reaches `drop`,
  which deletes a `devos/fence-Tnn` it made only while that branch is still at its start.
- **The tests.** `missing-fence.test.mjs` (c) scans every job of `devos-intake.yml` for this trap. On 1.14.5's file it
  names exactly `fence-resolve` and `fence`. (d) pins the folder line in the three publish jobs.
- **The texts.** The header names `/devos fence`, and AUTOMATION's `devos-advance.yml` row names `devos/fence-` (E99
  a1's follow-up). The changelog's 1.14.6 section says how to unstick a project, and the version is 1.14.6 in its four
  places.

Ledger: D1 — PASS — `# tests 803` `# pass 803` `# fail 0` (Linux, alone); `git status --porcelain test/fixtures` empty. The builder's Windows run: 803 / 721 / 81 with one failure, `ui-server.test.mjs` (p) `fetch failed`. That test is outside the halt list and outside this package (no `lib/`, `ui/` or `ui-server` file changed), and it failed the same way in E85f's Windows run. Run again once, alone, as the STOP block says, its file passed (24 tests, 23 pass, 1 skipped). Both runs are in `dev/reports/E100.md`.
Ledger: D2 — PASS — `manifest up to date (371 files)`; `0 0`
Ledger: D3 — PASS — `8 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (378 files scanned)`, `guard:manual PASS (142 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.6`
Ledger: D6 — PASS — actionlint on `payload/files/dot-github/workflows/*.yml .github/workflows/*.yml` → `exit 0`; installed project → `15 workflows, exit 0`
Ledger: D7 — PASS — run 48517240539 `engine-ci` on 636177d: completed success, run_attempt 1; `checks` success, `test (ubuntu-latest)` success
Ledger: D8 — PASS — `release check: ok (431 files scanned)`, exit 0
Ledger: D9 — PASS — the 8 paths of S1, `dev/reports/E100.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E100.md`, `dev/fences/E100/**` (this review is added with the verdict); nothing else
Ledger: D10 — PASS — `no leaks found`
Scope: in fence.
Method (payload changes only):
- No rule changes and no precedent: PR-120 now runs as written.
- The non-waivable rules hold:
  - human gates: unchanged;
  - role surfaces: the planner is still read-only, and publish still verifies and pushes;
  - a red check still overrides PASS;
  - secrets: the comments are scrubbed as before;
  - the runner still owns git.
- guard:manual: 142 names.
Owner attention:
- `ui-server.test.mjs` (p) has now failed in two Windows full runs (E85f, E100), and passed alone both times. It is a
  load-sensitive test of the setup page, not of this change. If it fails again, it is worth its own small task.
- Not fixed here (a different feature): in `devos-cycle.yml`, `wait-and-resume` has no status check of its own after
  `publish`, which runs past skipped jobs. If `review` is skipped when a task is parked on a usage limit, that job is
  skipped too, and only the hourly resume picks the task up. To be checked on a real park before it is called a
  defect.
Commit message: Release v1.14.6 (E100: /devos fence writes the fence again) — PASS a1
Next prompt: none. After the release, E100m (`main` into `next`, carrying E97's `next` beside it), written on your word.

VERDICT: PASS
MERGE
Fetched: `task/E98` HEAD @ 7e29e92 (`E98 a2: the exact-file package (builder)`) + working tree (clean), a fresh clone; merge-base with `main` 7cb5c62 (v1.14.3) · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`), `git status --porcelain test/fixtures`, D2, D3, D4 (the command of `dev/fences/E53c2.md` D4), D5, D6 (`git diff --name-only origin/main -- "*.yml"`), D7 (`gh api …/actions/runs?head_sha=7e29e92…` and its jobs), D8, D9 (`git diff --name-only origin/main...HEAD`), D10 (gitleaks built from 8.24.3), `git diff 4e46584 HEAD`, the report `dev/reports/E98.md` · Refused calls: none

E98 lets a reissued fence keep the branch's own work (PR-119) and releases 1.14.4. Deep review (risk 3). Attempt 1's 11 files were read line by line in `dev/reviews/E98-a1-remote.md`. Its one defect, a bypass of `guard:scope` through a fence version planted in the branch's history, is fixed here:
- **The diff since fence v2** (`git diff 4e46584 HEAD`) is exactly the 8 files the focus names, plus `## Attempt 2` in the report.
- **`publish-verify.mjs`:** verify's (d) holds for every new commit of the bundle (`rev-list <bundle head> ^main ^<branch head>`). Each commit's `docs/fences/`, `docs/reviews/` and `docs/PHASES.md` are compared with publish's own merge, and a path the net diff already rejects is not repeated. The guards run gets `DEVOS_SCOPE_TRUSTED: s.remote_head || s.main_sha`.
- **`scope.mjs`:** `keptFiles` reads the fence's versions in `<base>..<trusted>` only. The trusted head is publish's `DEVOS_SCOPE_TRUSTED` or the work job's `REMOTE_HEAD`. With neither, nothing is kept.
- **Checked again for a way around:**
  - publish's own run decides: its trusted head is the branch on GitHub before the bundle, and every bundle accepted from 1.14.4 on had each commit checked;
  - the work job's run can only add red (PR-94, N2), so a builder that rewrites `REMOTE_HEAD` gains nothing;
  - a new branch, or a unit task with no remote head, keeps nothing;
  - the local loop keeps nothing, as before PR-119.
- **The tests:** U11 refuses the planted bundle and passes the work job's merge of a `main` that gained another task's fence. Test (k) covers the trusted head, `REMOTE_HEAD`, no head, and a planted version past the head.

Ledger: P1/P2/S1 — PASS — the report: on 4e46584, clean, merge-base 7cb5c62, `devos 1.14.4`, `13 as before`, then `8 modified, 0 new, 0 deleted, 0 other`
Ledger: D1 — PASS — here (Linux, alone): `# tests 796`, `# pass 796`, `# fail 0`; `git status --porcelain test/fixtures` prints nothing. The builder's Windows run: tests 796, pass 716, fail 0, skipped 80
Ledger: D2 — PASS — `manifest up to date (370 files)`; `0 0`
Ledger: D3 — PASS — `13 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (377 files scanned)`, `guard:manual PASS (140 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.4`
Ledger: D6 — PASS — `git diff --name-only origin/main -- "*.yml"` prints nothing
Ledger: D7 — PASS — engine-ci run 48030637445 on 7e29e92, attempt 1, `completed success`: `checks success`, `test (ubuntu-latest) success`
Ledger: D8 — PASS — `release check: ok (430 files scanned)`, exit 0
Ledger: D9 — PASS — `git diff --name-only origin/main...HEAD`: the 13 paths of S1, `dev/reports/E98.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E98.md`, `dev/fences/E98/**`, `dev/reviews/E98-a1-remote.md` (with this review, `dev/reviews/E98-a2-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` (and the builder's gitleaks 8.30.1: `no leaks found`)

Scope: in fence. The builder's commit changes exactly the 8 files the focus names and adds its report. No tag, release, merge, cycle or intake.

Method (payload changes only):
- **Rules checked:**
  - `guard:scope` keeps only exact files the runner's own fence versions allowed, read up to a trusted head. Verify's (d) only tightens. No non-waivable rule is weakened.
  - Human gates, role surfaces, red-over-PASS and the runner owning git are unchanged.
  - No secret is in a file (D4, D10).
- **Precedent:** PR-119 (amends PR-58 and PR-90), the next id after `next`'s PR-118; the live maximum moved with it.
- **The manual:** guard:scope's entry, the `- Paths:` paragraph and verify's rule list name the change and `DEVOS_SCOPE_TRUSTED` (`guard:manual PASS (140 names checked)`).

Owner attention:
- **Release 1.14.4 from `main`** (D-E19):
  - squash `task/E98` into `main` as `Release v1.14.4`;
  - tag `v1.14.4`, and publish the GitHub release with the changelog's `## 1.14.4` section.
- **Then `next` takes 1.14.4:** E98m, a small exact-file merge package, resolves `PRECEDENTS.md`, `payload/manifest.json` and `dev/LEDGER.md`.
- **The owner's word, 2026-12-08 11:34:** "yes E99 after E98, X19 in 1.15.0". E99 (a task never waits on a fence nobody will write) is a defect fix, 1.14.5 from `main`, after E98m. X19 (every hand-off gives its cause and choices) goes with E96 and E97 in 1.15.0. The design is the project's `claude/PLAN-E99-X19-design-v1.md`.
- **learn-coptic:** 1.14.4 alone does not unstick T07, which has no fence; E99 does, or a fence added by hand.
- **What upgrading to 1.14.4 trusts:** a branch made before it carries history its earlier bundles had, never checked commit by commit. Only a builder that planted a fence version on purpose could exploit that.

Commit message: Release v1.14.4 (E98: a reissued fence keeps the branch's own work, PR-119) — PASS a2
Next prompt: none yet — E98m (the merge of `main` into `next`) after your release, then E99's fence

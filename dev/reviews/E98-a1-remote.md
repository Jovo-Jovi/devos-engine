VERDICT: FAIL
FIX: the package's own defect, a bypass of `guard:scope`. Make verify's (d) hold for every commit of the bundle: each keeps `docs/fences/`, `docs/reviews/` and `docs/PHASES.md` as publish's own merge has them, and a change a later commit undoes is refused, naming its commit. Make `guard:scope` read the fence's versions only up to a trusted head: publish's new `DEVOS_SCOPE_TRUSTED` (the branch's head on GitHub before the bundle) or the work job's existing `REMOTE_HEAD`; with neither, keep nothing. Tests: `two-jobs.test.mjs` U11 (new) and `guards-structure.test.mjs` (k), extended. PR-119, the manual, the changelog and the manifest follow. The reissued fence (v2) carries the 8 files.
Fetched: `task/E98` HEAD @ 61c4f41 (`E98 a1: the exact-file package (builder)`) + working tree (clean), a fresh clone; merge-base with `main` 7cb5c62 (v1.14.3) · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`), `git status --porcelain test/fixtures`, D2, D3, D4 (the command of `dev/fences/E53c2.md` D4), D5, D6 (`git diff --name-only origin/main -- "*.yml"`), D7 (`gh api …/actions/runs?head_sha=61c4f41…` and its jobs), D8, D9 (`git diff --name-only origin/main...HEAD`), D10 (gitleaks built from 8.24.3), `git diff 72ef7f2 HEAD`, two probes (below) · Refused calls: none

E98 lets a reissued fence keep the branch's own work (PR-119) and releases 1.14.4. The diff is attempt 1's exact copy of the 11 files. Deep review (risk 3). I read every changed line. Every Done-when row matches. One defect stops the merge, and it is the package's own:
- **The premise that failed.** `keptFiles` trusts every version of the fence in the branch's history as the runner's, because publish refuses a builder's change to `docs/fences/` (verify (d)). But (d) checks only the net diff, from publish's merge to the bundle's last tree (`rawDiff(repo, baseTree, headTree)`). Each commit of a bundle is never checked.
- **The bypass.** A builder commit sets the fence's `- Paths:` to `**`, and a later commit restores the fence. The net diff has no fence change, so verify accepts the bundle, and publish pushes those commits to the branch. `guard:scope` then reads the planted version as a reissue and keeps any file the branch changed before it. That holds in this attempt's work job and in every later attempt, because the commits are on the branch.
- **Measured on attempt 1:**
  - verify with a bundle of a planted fence commit and its undoing: status 0, no `REJECTED` line;
  - `guard:scope` on a branch with a planted `**` version and `src/secret-backdoor.ts`: `PASS`, note `kept from an earlier version of the fence (PR-119): src/secret-backdoor.ts`.
- **The local loop too.** `guard-surfaces.mjs` checks only uncommitted changes, so nothing verifies a local builder's own commits. The trusted head of the fix means the local loop keeps nothing, as before PR-119.
- **Why the tests missed it.** Every fence version in the tests came from a runner-style commit, and no test planted one in a builder commit.

Ledger: P1/P2/S1 — PASS — the report: on 72ef7f2, clean, merge-base 7cb5c62, `devos 1.14.3`, `11 as before`, then `11 modified, 0 new, 0 deleted, 0 other`
Ledger: D1 — PASS — here (Linux, alone): `# tests 795`, `# pass 795`, `# fail 0`; `git status --porcelain test/fixtures` prints nothing. The builder's Windows run: tests 795, pass 715, fail 0, skipped 80
Ledger: D2 — PASS — `manifest up to date (370 files)`; `0 0`
Ledger: D3 — PASS — `11 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (377 files scanned)`, `guard:manual PASS (140 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.4`
Ledger: D6 — PASS — `git diff --name-only origin/main -- "*.yml"` prints nothing
Ledger: D7 — PASS — engine-ci run 48020922713 on 61c4f41, attempt 1, `completed success`: `checks success`, `test (ubuntu-latest) success`
Ledger: D8 — PASS — `release check: ok (430 files scanned)`, exit 0
Ledger: D9 — PASS — `git diff --name-only origin/main...HEAD`: the 11 paths of S1, `dev/reports/E98.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E98.md`, `dev/fences/E98/**` (with this review, `dev/reviews/E98-a1-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` (and the builder's gitleaks 8.30.1: `no leaks found`)

Scope: in fence. The builder's commit changes exactly S1's 11 paths and writes its report. No tag, release, merge, cycle or intake. The defect is the package's, not the build's.

Method (payload changes only):
- **Rules checked:**
  - **A rule weakened:** `guard:scope`, the builder's containment, could be bypassed through the branch's history. This is the FIX. v2 tightens verify's (d) instead, and adds no rule that loosens anything else.
  - Human gates, role surfaces, red-over-PASS and the runner owning git are unchanged.
  - No secret is in a file (D4, D10).
- **Precedent:** PR-119, the next id after `next`'s PR-118; the live maximum moved with it. v2 also amends PR-90.
- **The manual:** `AUTOMATION.md` changes guard:scope's entry and the `- Paths:` paragraph (`guard:manual PASS (140 names checked)`). v2 adds verify's rule list and `DEVOS_SCOPE_TRUSTED`.

Owner attention:
- **The v2 fix is two parts:**
  - verify's (d) for every commit of a bundle. This is stricter: a builder that changes a fence and undoes it is now refused, where before it passed.
  - `guard:scope` reads fence versions only up to a trusted head.
- **v2 is proven on the build copy:**
  - the full suite passed alone, 796 of 796;
  - U11 fails on attempt 1's verify;
  - test (k) shows a planted version keeps nothing.
- **What upgrading to 1.14.4 trusts:** a branch made before it carries the history its earlier bundles had, which was never checked commit by commit. Only a builder that planted a version on purpose could exploit that. A branch stuck as learn-coptic's T06 was still passes after the upgrade.

Commit message: none (FIX)
Next prompt: `dev/fences/E98.md` v2 · `Execute dev/fences/E98.md exactly — attempt 2.`

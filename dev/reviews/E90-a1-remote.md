VERDICT: FAIL
FIX: the package's own defect, on Windows only. `lib/remove.mjs` stages its removal with `git add -A`. On a disk that ignores letter case (`core.ignorecase` true), a set-aside file put back as `docs/decisions.md`, beside the `docs/DECISIONS.md` it removes, is recorded as `docs/DECISIONS.md`. Change git's index path by path instead: `git rm` for the files that go, `git add` for the files cut, `git rm --cached` for the set-aside copies before they move back, and `git add` for the paths they go back to. Make `remove.test.mjs` (g) set `core.ignorecase` true, so the case runs on Linux. The reissued fence (v3) carries both files.
Fetched: `task/E90` HEAD @ 7fba1ff (`E90: devos remove takes the whole of DEV_OS out of a project - attempt 1`) + working tree (clean); merge-base with `next` 5f40862 · Commands run: `git diff --name-only 4716e9e 7fba1ff`, the report `dev/reports/E90.md`, D7 (`gh api …/actions/runs?head_sha=7fba1ff…`), the failing case reproduced (`node --test --test-name-pattern='\(g\)' test/remove.test.mjs` with `core.ignorecase` set, on attempt 1's code and on the fix), `node --test test/remove.test.mjs`, a `--local --with-documents` removal of a fresh learn-coptic clone with `core.ignorecase` true · Refused calls: none

Attempt 1 copied the 5 files byte for byte (P1, P2 `5 as before`, S1 `5 modified, 0 new, 0 deleted, 0 other`) and halted at D1 on Windows: `tests 777 · pass 701 · fail 1 · skipped 75`. The failure is `remove.test.mjs` (g), inside the package, so the STOP block halted it without a retry, as written.
- **What the builder found.** The plan and the printed line put back `docs/decisions.md`, but the branch's tree records `docs/DECISIONS.md`.
- **The cause** is the apply step:
  - it unlinks DEV_OS's `docs/DECISIONS.md`;
  - it renames `docs/before-adopt/decisions.md` to `docs/decisions.md` on disk;
  - then it runs `git add -A`. With `core.ignorecase`, git finds the new file under the index's existing entry `docs/DECISIONS.md` and keeps that name.

  On Linux the disk tells the two names apart, so the build clone's 777 / 777 and engine-ci's run missed it.
- **Reproduced on Linux.** Setting `core.ignorecase` in (g)'s project makes attempt 1's code fail the same check: the tree lacks `docs/decisions.md`.
- **The fix passes it.** It changes the index path by path, so every removal has left the index before a file is put back. Its rollback also deletes a file it had put back where git had none.
- **Results with the fix:**
  - `remove.test.mjs` 8 / 8;
  - learn-coptic with `core.ignorecase` and `--with-documents` puts back `docs/decisions.md`, `docs/glossary.md` and `.cursor/rules/00-project.mdc` under their own names.

Deep review (risk 3, Opus).

Ledger: P1/P2/S1 — PASS — the report: `5 as before`, then `5 modified, 0 new, 0 deleted, 0 other`; `git diff --name-only 4716e9e 7fba1ff` lists the 5 paths and `dev/reports/E90.md`, nothing else
Ledger: D1 — FAIL — the builder's Windows run: `ℹ tests 777`, `ℹ pass 701`, `ℹ fail 1`, `ℹ skipped 75`; `remove.test.mjs (g)` at the `git ls-tree -r --name-only devos/remove` check (the tree has `docs/DECISIONS.md`, not `docs/decisions.md`); reproduced here with `core.ignorecase` true
Ledger: D2 — N/A — not run: the attempt halted at D1
Ledger: D3 — N/A — not run (the commit's 5 files equal the package's v2 bytes: `git diff --name-only 4716e9e 7fba1ff` shows only them, and P2 and S1 passed)
Ledger: D4 — N/A — not run: the attempt halted at D1
Ledger: D5 — N/A — not run: the attempt halted at D1
Ledger: D6 — N/A — not run: the attempt halted at D1
Ledger: D7 — PASS — engine-ci run 46381824942 on 7fba1ff, attempt 1, `completed success` (Linux cannot show the defect)
Ledger: D8 — N/A — none by the owner's decision (D-E19, amended)
Ledger: D9 — PASS — `git diff --name-only 4716e9e 7fba1ff`: the 5 paths of S1 and `dev/reports/E90.md`; nothing else
Ledger: D10 — N/A — not run: the attempt halted at D1

Scope: in fence. The builder changed exactly S1's 5 paths and wrote its report, edited nothing under `dev/fences/E90/`, and ran no removal on a real project.

Method (payload changes only): not a method change. No payload file changes, so no precedent; the method's non-waivable rules are untouched.

Owner attention:
- The defect was the package's, not the builder's, and it is Windows and macOS only: their disks ignore letter case. Attempt 2 copies the two fixed files over attempt 1's.
- **Its only effect was a wrong file name,** when `devos remove` puts a set-aside file back beside a removed DEV_OS file that differs only in letter case. Nothing was lost: the content was the project's own.

Commit message: none (FAIL)
Next prompt: dev/fences/E90.md (v3, `### Attempt 2 focus`): `Execute dev/fences/E90.md exactly — attempt 2.`

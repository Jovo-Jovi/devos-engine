VERDICT: PASS
MERGE
Fetched: `task/E90` HEAD @ c7e71f9 (`E90: devos remove takes the whole of DEV_OS out of a project - attempt 2`) + working tree (clean), a fresh clone; merge-base with `next` 5f40862 · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`, then `git status --porcelain test/fixtures`), D2 (`node tools/build-manifest.mjs --check`, `node tools/find-specifics.mjs --check`), D3 (the byte check), D4 (the staged guards), D5 (`node bin/devos.mjs --version`), D6 (actionlint 1.7.7 on the repository, and E86b's installed-project command), D7 (`gh api …/actions/runs?head_sha=c7e71f9…` and run 46386747363's jobs), D9 (`git diff c140262..c7e71f9`, `git diff --name-only next...HEAD`), D10 (gitleaks `git --redact --no-banner .`) · Refused calls: none

Attempt 2 copies fence v3's package over attempt 1. Only `lib/remove.mjs` and `test/remove.test.mjs` change (P2 `5 as before`, S1 `2 modified, 0 new, 0 deleted, 0 other`).
- **The fix of a1's FIX.** `devos remove` no longer runs `git add -A`. It changes git's index path by path: `git rm` for the files that go, `git add` for the files cut, `git rm --cached` for the set-aside copies before they move back, and `git add` for the paths they go back to. Each call uses `--literal-pathspecs` and `--pathspec-from-file=- --pathspec-file-nul`, so no name is read as a pattern and no list is too long for a command line.
- **The rollback** still resets to the base and deletes the branch. It also deletes a file it put back where `HEAD` has none, since the tree was clean before.
- **The test.** `remove.test.mjs` (g) sets `core.ignorecase` true before the removal. That reproduces Windows' and macOS' case folding on Linux: attempt 1's code fails (g), and this code passes it.
- **Windows.** The builder's run, where a1 failed: 777 / 702 / 75 skipped, 0 failures.

The package is the reviewer's own, built on a scratch clone and rehearsed on a fresh clone of `task/E90`. So this check proves the builder's commit is that package byte for byte (D3 and S1's count), runs every row again on the commit, and reads the changed lines again: the index steps and their order, the rollback, and (g). Deep review (risk 3, Opus).

Ledger: P1/P2/S1 — PASS — the report: on c140262, merge-base `5f40862c49c1bcb7d95b5698c238e4bbab153f9b`, `devos 1.14.0-rc.1`, `5 as before`, then `2 modified, 0 new, 0 deleted, 0 other`; `git diff --stat c140262..c7e71f9` lists `lib/remove.mjs`, `test/remove.test.mjs` and `dev/reports/E90.md`, nothing else
Ledger: D1 — PASS — here (Linux, alone): `# tests 777`, `# pass 777`, `# fail 0`, `exit 0`; `git status --porcelain test/fixtures` prints nothing. The builder's Windows run: `ℹ tests 777`, `ℹ pass 702`, `ℹ fail 0`, `ℹ skipped 75`, as the fence expects
Ledger: D2 — PASS — `manifest up to date (370 files)`; `0 0`
Ledger: D3 — PASS — `5 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (377 files scanned)`, `guard:manual PASS (140 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.0-rc.1`
Ledger: D6 — PASS — actionlint 1.7.7 on the repository: `exit 0`, no output; on an installed project: `15 workflows, exit 0` (the builder's report shows the same, with its 1.7.7 binary off PATH, as on earlier tasks)
Ledger: D7 — PASS — engine-ci run 46386747363 on c7e71f9, attempt 1, `completed success`: `checks success`, `test (ubuntu-latest) success`
Ledger: D8 — N/A — none by the owner's decision (D-E19, amended): E90's live checks run in E91; no workflow changed, and `remove.test.mjs` (g) runs a removal on an adopted project's own git history
Ledger: D9 — PASS — `git diff --name-only next...HEAD`: the 5 paths of S1, `dev/reports/E90.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E90.md`, `dev/fences/E90/**`, `dev/reviews/E90-a1-remote.md` (with this review, `dev/reviews/E90-a2-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` on this clone's history, which includes c7e71f9; the builder's gitleaks 8.30.1 on the whole history: `326 commits scanned`, `no leaks found`

Scope: in fence. The builder's commit changes exactly the two files S1 named and adds `## Attempt 2` to its report, after attempt 1's text, which is unchanged. Nothing under `dev/fences/E90/` was edited, and no removal ran on a real project. No cycle, adoption, upgrade or AI tool ran.

Method (payload changes only): not a method change. No payload file changes, so no precedent: the live maximum stays PR-113. The method's non-waivable rules are untouched.

Owner attention:
- **Merge into `next`, not `main`** (D-E19). Nothing to publish: no candidate before E91.
- **What `devos remove` now does:**
  - it lists what goes, what is cut, what comes back and what stays, then makes one pull request;
  - after you merge that, running it again offers this computer's leftovers (a yes) and GitHub's (a typed yes), the ruleset `devos-main` among them;
  - `devos remove --plan --json` shows all of it and changes nothing.
- **Documents stay by default** (your question 1). `--with-documents` also takes DEV_OS's documents and `docs/method/`. A project file that DEV_OS set aside under the name of a kept document (learn-coptic's `decisions.md` and `glossary.md`) comes back only then.
- **Not run here:** a removal of a project on GitHub (the second run). E91 runs one on learn-coptic.

Commit message: E90: devos remove takes the whole of DEV_OS out of a project - PASS a2
Next prompt: none yet. E90b (the project page's *Remove DEV_OS* button) branches from `next` after this merge. Its fence is written on "merged E90 — write E90b's fence", on `task/E90b`.

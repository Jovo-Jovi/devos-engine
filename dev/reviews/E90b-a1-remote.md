VERDICT: PASS
MERGE
Fetched: `task/E90b` HEAD @ d0c829e (`E90b: remove DEV_OS from a project's page - attempt 1`) + working tree (clean), a fresh clone; merge-base with `next` c181e86 · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`, then `git status --porcelain test/fixtures`), D2 (`node tools/build-manifest.mjs --check`, `node tools/find-specifics.mjs --check`), D3 (the byte check), D4 (the staged guards), D5 (`node bin/devos.mjs --version`), D6 (actionlint 1.7.7 on the repository, and E86b's installed-project command), D7 (`gh api …/actions/runs?head_sha=d0c829e…` and run 46396286082's jobs), D9 (`git diff --stat 1ab22da..d0c829e`, `git diff --name-only next...HEAD`), D10 (gitleaks `git --redact --no-banner .`) · Refused calls: none

E90b puts *Remove DEV_OS* at the foot of a project's page. It runs `devos remove` (E90) in its two runs, each after the repository's name is typed.
- **`lib/remove-page.mjs` (new):**
  - `removalPlan` reads `devos remove --plan --json`, the repository as `devos remove` names it (`slugOf`), and whether the removal's pull request is made already (open or merged);
  - `removeFromPage` runs `devos remove --yes` only after the typed name (any letter case), and only while the plan read again has the phase the page showed;
  - `removalPull` brings the folder up to date, fast-forward only, once that pull request is merged.
- **`lib/ui-server.mjs`:** `POST /api/remove/plan`, `/api/remove` and `/api/remove/pull`. They are refused while a run is going, check the body's types, and keep the page's path rules without needing a started project (after the merge the folder holds none).
- **`lib/ui/app.js`:** the plan, a box for the documents, the typed name (the button is disabled until it matches), the pull request, *Bring this folder up to date*, then what DEV_OS left and *Clear DEV_OS from GitHub*.
- **`lib/remove.mjs`:** with `--plan --json`, what gh could not read goes to stderr, so stdout is the plan alone; `slugOf` is exported.
- **Docs and tests:** the changelog and the README's project page section, and `test/remove-page.test.mjs`. Its (b) runs the real `devos remove` through the server, both runs, on a project whose GitHub-named origin is a local bare repository.

The package is the reviewer's own, built on a scratch clone, rehearsed on a fresh clone of `task/E90b`, and run in Chrome through both runs. So this check proves the builder's commit is that package byte for byte (D3 and S1's count), runs every row again on the commit, and reads the changed lines again: the routes' checks, the typed-name and phase checks, the pull's merge check, and the stderr change. Light review (risk 2), done at the deep reviewer's depth since the reviewer wrote the package.

Ledger: P1/P2/S1 — PASS — the report: on 1ab22da, merge-base `c181e868297463b05d3e970a252c2b8f38a82987`, `devos 1.14.0-rc.1`, `5 as before, 0 new present`, then `5 modified, 2 new, 0 deleted, 0 other`; `git diff --stat 1ab22da..d0c829e` lists the 7 paths and `dev/reports/E90b.md`, nothing else
Ledger: D1 — PASS — here (Linux, alone): `# tests 780`, `# pass 780`, `# fail 0`, `exit 0`; `git status --porcelain test/fixtures` prints nothing. The builder's Windows run: `ℹ tests 780`, `ℹ pass 705`, `ℹ fail 0`, `ℹ skipped 75`, as the fence expects
Ledger: D2 — PASS — `manifest up to date (370 files)`; `0 0`
Ledger: D3 — PASS — `7 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (377 files scanned)`, `guard:manual PASS (140 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.0-rc.1`
Ledger: D6 — PASS — actionlint 1.7.7 on the repository: `exit 0`, no output; on an installed project: `15 workflows, exit 0` (the builder's report shows the same, with its 1.7.7 binary off PATH, as on earlier tasks)
Ledger: D7 — PASS — engine-ci run 46396286082 on d0c829e, attempt 1, `completed success`: `checks success`, `test (ubuntu-latest) success`
Ledger: D8 — N/A — none by the owner's decision (D-E19, amended): E90b's live checks run in E91; no workflow changed, and `remove-page.test.mjs` (b) runs both removals through the page's server
Ledger: D9 — PASS — `git diff --name-only next...HEAD`: the 7 paths of S1, `dev/reports/E90b.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E90b.md`, `dev/fences/E90b/**` (with this review, `dev/reviews/E90b-a1-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` (and the builder's gitleaks 8.30.1: `no leaks found`)

Scope: in fence. The builder's commit changes exactly S1's 7 paths and writes its report. Nothing under `dev/fences/E90b/` was edited, and no removal, cycle, adoption, upgrade or AI tool ran on a real project.

Method (payload changes only): not a method change. No payload file changes, so no precedent: the live maximum stays PR-113. The method's non-waivable rules are untouched.

Owner attention:
- **Merge into `next`, not `main`** (D-E19). Nothing to publish: no candidate before E91.
- **The page never deletes your services' keys.** `devos remove` in a terminal asks about them.
- **A project with no GitHub repository** is removed in a terminal: `devos remove --local`.
- **A folder whose removal was merged outside the page** no longer opens as a project there. `devos remove` in a terminal clears what is left.
- **Not run here:** Windows in a browser, and a real GitHub repository. E91 runs a removal from the page on learn-coptic.
- **Every task before E91 is now done.** E91 is the acceptance: every live check, then the stable 1.14.0.

Commit message: E90b: remove DEV_OS from a project's page - PASS a1
Next prompt: none yet. E91 (the acceptance, then the stable 1.14.0) branches from `next` after this merge. Its fence is written on "merged E90b — write E91's fence", on `task/E91`.

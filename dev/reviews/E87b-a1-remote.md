VERDICT: PASS
MERGE
Fetched: `task/E87b` HEAD @ 6ff0a23 (`E87b a1: the second opinions on any tool, and the local loop from the registry (builder)`) + working tree (clean), a fresh clone; merge-base with `next` 125a7e4 · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`), D2 (`node tools/build-manifest.mjs --check`, `node tools/find-specifics.mjs --check`), D3 (the byte check), D4 (the staged guards), D5 (`node bin/devos.mjs --version`), D6 (actionlint 1.7.7 on the repository, and E86b's installed-project command), D7 (`gh api …/actions/runs/46157719017/jobs`), D9 (`git diff --name-status b00b0b9 HEAD`, `git diff --name-only next...HEAD`), D10 (gitleaks 8.24.3) · Refused calls: none

E87b moves the supervisor's and the doctor's second opinions off Claude Code alone. When no fixed rule explains a failure, the project's reviewer agent, whatever its tool, answers in a called workflow of its own, `devos-second-opinion.yml`. That job has a token that only reads and only the reviewer tool's four keys, which the callers name literally from main's registry. It builds the tree under main's method files (the doctor's from the pull request's head), runs `plan-agent.sh supervisor|doctor` with the planner's command line and kit, and hands back only the contract, scrubbed of its keys. The supervisor is now `supervise` → `opinion` → `act` and the doctor `doctor` → `opinion` → `report`; the acting jobs hold the tokens, run no agent and read `--opinion` as data. A fork's pull request gets the fixed rules only. `review-user.sh` and `mcp-devos.mjs` are deleted. `loop.mjs` builds and reviews with the registry's command lines and kits, whatever the tools, and on Windows escapes every argument for a `.cmd` shim. `readiness.test.mjs (c)` starts its local build on a port the system says is free. The package is the reviewer's own, built on a scratch clone and rehearsed on a fresh clone of `task/E87b` before the builder ran it. So this check proves the builder's commit is that package byte for byte (D3, the two deletions, S1's count), runs every row again on the commit, and reads the report. Deep review (risk 3, Opus).

Ledger: P1/P2/S1 — PASS — the report: `25 as before, 0 new present`, then `23 modified, 2 new, 2 deleted, 0 other`; here `git diff --name-status b00b0b9 HEAD` is 23 `M`, 3 `A` (the two new files and `dev/reports/E87b.md`) and 2 `D` (`review-user.sh`, `mcp-devos.mjs`)
Ledger: D1 — PASS — the full run here: `tests 758 · pass 758 · fail 0`, exit 0; `git status --porcelain test/fixtures` printed nothing. The builder's Windows run: `tests 758 · pass 685 · fail 0 · skipped 73`, with second-opinion (f) run on a real `.cmd` shim and (b), (d), (e) skipped (bash). `readiness.test.mjs (c)` passed in the Windows full suite this time
Ledger: D2 — PASS — `manifest up to date (369 files)`; `0 0`
Ledger: D3 — PASS — `25 files, 0 differ`; `review-user.sh` and `mcp-devos.mjs` are absent
Ledger: D4 — PASS — `guard:secrets PASS (376 files scanned)`, `guard:manual PASS (139 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.0-rc.1`
Ledger: D6 — PASS — actionlint 1.7.7 on the repository: `exit 0`, no output; on an installed project: `15 workflows, exit 0` (the builder's report shows the same, with its 1.7.7 binary off PATH, as on earlier tasks)
Ledger: D7 — PASS — engine-ci run 46157719017 on 6ff0a23, attempt 1: `checks completed success`, `test (ubuntu-latest) completed success`
Ledger: D8 — N/A — none by the owner's decision (D-E19, amended): the live check runs in E91
Ledger: D9 — PASS — `git diff --name-only next...HEAD`: the 25 paths of S1 and the 2 it deletes, `dev/reports/E87b.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E87b.md`, `dev/fences/E87b/**` (with this review, `dev/reviews/E87b-a1-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` (and the builder's gitleaks 8.30.1: `no leaks found`)

Scope: in fence. The builder's commit changes exactly S1's 25 paths, deletes its 2 files and writes its report. Nothing under `dev/fences/E87b/` was edited, and no cycle or AI tool ran.

Method (payload changes only):
- PR-110 is the next id, and the live maximum moved to PR-110. It amends PR-53, PR-90, PR-94 and PR-106.
- `AUTOMATION.md` names the new workflow (its row, and the supervisor's and doctor's jobs), drops the rows of the two deleted scripts, and updates the Gates paragraph and the `plan-agent.sh`, `tools.mjs`, `progress.sh`, `supervisor.mjs`, `loop.mjs` and §10 text. No new variable, label or `/devos` command (`guard:manual` 139: two scripts out, one workflow in).
- Non-waivable rules unchanged:
  - human gates;
  - role surfaces: the second opinions read main's method files over their tree, as the review does (PR-108);
  - a red check still overrides PASS;
  - secrets never in files: the callers name every key literally (PR-107), and the contract is scrubbed before it crosses;
  - the runner owns git: the second-opinion job has no write token, and the acting jobs run no agent. S6c now holds with no exception.
- PR-94's proposals still wait for the owner's approval. The agent's text stays in one fenced block, and its tool and model are shown as a code span of plain characters.

Owner attention:
- The second opinions now run with the planner's shell, in a job that holds only the reviewer tool's keys and a token that reads (D-E18, as the review). Before, Claude Code ran as its own user with no shell. PR-110 states it.
- A fork's pull request gets no AI second opinion; the doctor's comment says so.
- The readiness (c) fix assumes the cause was a taken or reserved port. That is not proven. If the test fails again, it now prints the findings.
- Recorded with this review (the owner, 2026-11-28): E90 is the removal of the whole engine from any project that has it, not a rollback. Its row is rewritten, and E91's matrix runs a removal in place of a rollback.

Commit message: E87b: the second opinions on any tool, and the local loop from the registry (PR-110) - PASS a1
Next prompt: none yet. E88 (adoption asks how to plan) is a new design, so its short design fence (v1) comes first, for the owner's yes. It is written from `next` after this merge, on "merged E87b — write E88's design", on `task/E88`.

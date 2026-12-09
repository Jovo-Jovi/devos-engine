VERDICT: PASS
MERGE
Fetched: `task/E97` HEAD @ 06fd38d (`E97 a1: exact-file package (builder)`) + working tree (clean), a fresh clone; merge-base with `next` 27ec550 · Commands run: D1 (`node --test "test/*.test.mjs"`, alone), D2 (`build-manifest --check`, `find-specifics --check`), D3, D4 (E53c2's staged guards), D5, D6 (actionlint 1.7.7 on the repository's workflows; E86b's installed-project command), D7 (`gh api …/actions/runs?head_sha=06fd38d…` and its jobs), D8, D9 (`git diff --name-only origin/next...HEAD`), D10 · Refused calls: none

Attempt 1 copied the exact-file package of fence v3: 14 paths, 12 changed and 2 new. The builder changed exactly those
paths and its report. With it, every builder tool gets one fix turn from the runner when its guards are red after a
finished last stage. Deep review (risk 3): I read every changed line of the script, the workflow, the hook, the
manual and the tests against the owner's X2 decisions:
- **Once.** `fix-turn.mjs` has no loop, is called once in the Builder step, and its own run is `run-agent.sh` with
  `DEVOS_ONE_RUN=1`: one slot (the same model on the same account), the restart in place and the server-error retry
  skipped, and a limit ends the run without a limit file, so nothing is parked or switched.
- **Every tool alike.** The run goes through the registry's command line, the same as the builder's. The test's
  stand-in tool is the contract path every tool takes.
- **No second loop.** `DEVOS_FIX_TURN=runner` makes Cursor's stop hook return `{}` in the work job only. The IDE and
  the local loop keep the hook, and `.cursor/hooks.json` is unchanged.
- **Unchanged flow.** The builder's own `.devos/builder*.{json,err,env}` stay as they were (`DEVOS_RUN_BASE`), so
  `builder-status.mjs` and the agent-result step read the builder's run, as before. The surface guard, the commit, the
  checks and the review follow as before.
- **The record.** The outcome is `.devos/fix-turn.json`, a note, the usage stage `builder-fix` (in `usage.mjs` and in
  publish's check) and the evidence's `## Fix turn`. None of them is read by a decision.
- **Security.** The same step, credential and read-only token. `.cursor/mcp.json` is ignored by git, so it never
  turns the guards red. The prompt holds the guards' findings, never a secret's value (test (b)).
- **Time.** 20 of the step's 80 minutes are needed: the run's 15, and 5 around it.
- **What is unchanged.** With neither variable set, `run-agent.sh` is byte for byte the old behaviour, its file paths
  included.

Ledger: D1 — PASS — `# tests 819` `# pass 819` `# fail 0` (Linux, alone); `git status --porcelain test/fixtures` empty. The builder's Windows run: 819 / 723 / 96, as the fence says.
Ledger: D2 — PASS — `manifest up to date (373 files)`; `0 0`
Ledger: D3 — PASS — `14 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (380 files scanned)`, `guard:manual PASS (144 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.5`
Ledger: D6 — PASS — actionlint on `payload/files/dot-github/workflows/*.yml .github/workflows/*.yml` → `exit 0`; installed project → `15 workflows, exit 0`
Ledger: D7 — PASS — run 48384204232 `engine-ci` on 06fd38d: completed success, run_attempt 1; `checks` success, `test (ubuntu-latest)` success
Ledger: D8 — PASS — `release check: ok (433 files scanned)`, exit 0
Ledger: D9 — PASS — the 14 paths of S1, `dev/reports/E97.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E97.md`, `dev/fences/E97/**` (this review is added with the verdict); nothing else
Ledger: D10 — PASS — `no leaks found`
Scope: in fence.
Method (payload changes only):
- The non-waivable rules hold:
  - human gates: nothing merges by itself;
  - role surfaces: the fix turn is the builder, in the builder's step, inside the fence's paths;
  - a red check still overrides PASS;
  - secrets: the prompt holds findings only;
  - the runner still owns git: the fix turn commits nothing, and the step's commit is unchanged.
- PR-121, with *Live maximum* PR-121. AUTOMATION names `fix-turn.mjs`, `DEVOS_ONE_RUN`, `DEVOS_RUN_BASE`,
  `DEVOS_FIX_TURN` and the stage `builder-fix` (guard:manual: 144 names).
Owner attention:
- When the guards are red for a reason the builder cannot fix, the fix turn tells it to HALT, so such an attempt reaches
  the review as a HALT instead of a DONE with red guards. One example is a fence that left out paths, as T06's v3 did.
  The review judges both the same way; there is one more agent run, of 15 minutes at most.
- No changelog entry: the 1.15.0 release task writes it.
Commit message: E97: one fix turn when the guards are red (PR-121) — PASS a1
Next prompt: none. E100 (1.14.6, `/devos fence` fixed) is written from `main`; X19 follows on `next`.

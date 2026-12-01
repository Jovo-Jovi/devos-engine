VERDICT: PASS
MERGE
Fetched: `task/E93` HEAD @ 12a6362 (`E93: 1.14.2, no agent run loops or waits until its limit - attempt 1`) + working tree (clean), a fresh clone; merge-base with `main` b7dd264 (`Release v1.14.1`) · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`, then `git status --porcelain test/fixtures`), D2 (`node tools/build-manifest.mjs --check`, `node tools/find-specifics.mjs --check`), D3 (the fence's byte check), D4 (the command of `dev/fences/E53c2.md` D4), D5 (`node bin/devos.mjs --version`), D6 (actionlint 1.7.7 on the repository; the command of `dev/fences/E86b.md` D6), D7 (`gh run view 46663625506`), D8 (`node tools/release-check.mjs`), D9 (`git diff --name-only main...HEAD`), D10 (`gitleaks git --redact --no-banner .`, 8.24.3), `git diff --stat fce9fb3..12a6362`, `git diff main...HEAD` on every changed payload script, and the human gate's conditions in `verdict.mjs` · Refused calls: none

E93 is 1.14.2, on the owner's "yes 1-5" of 2026-12-01 and his request to check the prompts for what makes a run take too long or loop. learn-coptic showed all of it that day on 1.14.1: the supervisor started the obsolete T01 while issue #14 was being planned; a deep xhigh review of the builder's 7-minute halt; a 9-minute AI opinion on a red `main` whose cause is known; intake reading for 37 minutes before one question. The prompt check found five places that repeat a check with no limit. The package:
- **Every review, plan, revision and second opinion runs under the builder's watchdog.** `plan-agent.sh` stops a run that is silent for 15 minutes, and one that uses up its stage's budget: a review 90 minutes, a second opinion 20, a plan or a revision 75. Each budget is below its job's limit, and the stop is a notice in the log. The line printed every minute names the last action, and the watchdog's own lines go to `<out>-watchdog.log`.
- **The watchdog's wait ends with the CLI.** It no longer holds an ended run for the rest of a 20-second tick, and it runs without `setsid` where there is none.
- **A review that gave no review runs again once per attempt** (`review-rerun`, limit 1), whether the reviewer got stuck or ran out of budget, or the review job hit its time limit.
- **A halt that changed only its report is reviewed light.**
- **The idle rule waits while `devos-intake` runs.**
- **A red `main` for missing scripts is reported with no AI.**
- **No prompt repeats a check without a limit:** `fence-check` runs three times at most and the `fence-auditor` once. The planner asks a deciding question at once.
- **PR-115**, the manual's rows, 1.14.2, and the tests: `no-runaway` (a)–(g) and `time-limits` (d).

The package is the reviewer's own, built on a scratch copy of `main` and rehearsed on a fresh clone of `task/E93`. This check proves the builder's commit is that package byte for byte, runs every row again, and reads every changed line of the five payload scripts again. Deep review (risk 3).

Ledger: P1/P2/S1 — PASS — the report: on fce9fb3, clean, merge-base b7dd264, `devos 1.14.1`, `20 as before`, then `20 modified, 1 new, 0 deleted, 0 other`; `git diff --stat fce9fb3..12a6362` lists the 21 paths and `dev/reports/E93.md`, nothing else
Ledger: D1 — PASS — here (Linux, alone): `# tests 789`, `# pass 789`, `# fail 0`; `git status --porcelain test/fixtures` prints nothing. The builder's Windows run: tests 789, pass 709, fail 0, skipped 80, as the fence expects
Ledger: D2 — PASS — `manifest up to date (370 files)`; `0 0`
Ledger: D3 — PASS — `21 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (377 files scanned)`, `guard:manual PASS (140 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.2`
Ledger: D6 — PASS — actionlint 1.7.7 on the repository: `exit 0`, no output; on an installed project: `15 workflows, exit 0` (the builder ran the repository command through Git bash, as on E92: same command, same result)
Ledger: D7 — PASS — engine-ci run 46663625506 on 12a6362, attempt 1, `completed success`: `checks success`, `test (ubuntu-latest) success`
Ledger: D8 — PASS — `release check: ok (430 files scanned)`, no release-candidate part, exit 0 (the builder's report: the same line)
Ledger: D9 — PASS — `git diff --name-only main...HEAD`: the 21 paths of S1, `dev/reports/E93.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E93.md`, `dev/fences/E93/**` (with this review, `dev/reviews/E93-a1-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` (and the builder's gitleaks 8.30.1: `no leaks found`)

Scope: in fence. The builder's commit changes exactly S1's 21 paths and writes its report. No tag, release, merge, cycle or intake was run.

Method (payload changes only):
- **Human gates unchanged.** `verdict.mjs` sends a PASS to your merge by the row (risk 3, a gate, a schema change, production paths), never by the review's mode. So a halt reviewed light still waits for you on a risk-3 row, and its branch changes nothing but the report. A HALT claim with any other change is reviewed as before (`no-runaway` (d)).
- **Role surfaces unchanged.** Each agent keeps its token and its keys. The watchdog strips the stored key slots and `GH_TOKEN`/`GITHUB_TOKEN` from the agent's environment, as for the builder. No review, plan or second-opinion step hands its agent a GitHub token: the two tokens in those workflows belong to setup steps (the review plan, the request).
- **A red check still overrides PASS; no secret in a file** (D4, D10); **the runner still owns git.**
- **Precedent:** PR-115, the next id after PR-114, with the live maximum moved. **The manual:** the rows of the five changed scripts say what changed; there is no new script, variable, label or command (`guard:manual PASS (140 names checked)`).

Owner attention:
- **The 15-minute silence limit is fixed in the engine.** A project cannot change it (the planner and review jobs pass no setting). A run that is thinking with no output for 15 minutes is stopped as stuck, and the notice names its last action. If you see a `devos-stuck:` notice on a run that was working, a later task can make it a setting.
- **Release 1.14.2 from `main`**, as 1.14.1: squash into `main` as `Release v1.14.2`, bring `next` to `main`, the release check and gitleaks, engine-ci with Windows (22m54s for 782 tests on 1.14.1, of a 25-minute limit: if it is cancelled with no failure, run it again), then the tag and the release.
- **learn-coptic:** its second intake run (46653635132) started on 1.14.1, so it has no watchdog. It had planned for more than 64 minutes at this check, of its job's 90. Take 1.14.2 there by `devos upgrade` once that run ends.

Commit message: Release v1.14.2
Next prompt: none. After the release, learn-coptic upgrades; its plan for issue #14 decides the next task.

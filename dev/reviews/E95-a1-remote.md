VERDICT: PASS
MERGE
Fetched: `task/E95` HEAD @ b85d6a0 (`E95 a1: the exact-file package (builder)`) + working tree (clean), a fresh clone; merge-base with `next` bb6be74 (`Release v1.14.2`; `main` and `next` are both bb6be74) · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`), then D2 (`node tools/build-manifest.mjs --check`, `node tools/find-specifics.mjs --check`), D3 (the fence's byte check), D4 (`dev/fences/E53c2.md` D4's staged guards), D5 (`node bin/devos.mjs --version`), D6 (`git diff --name-only next -- "*.yml"`), D8 (`node tools/release-check.mjs`), D10 (`gitleaks git --redact --no-banner .`, 8.24.3), D7 (`gh api …/commits/b85d6a0/check-runs`, `…/actions/runs?head_sha=b85d6a0`), D9 (`git diff --name-only next...HEAD`), `git diff next...HEAD` of every payload file · Refused calls: none

E95 gives every agent tool the path of each DEV_OS role skill its prompt names (X1 of the owner's review, 2026-12-02; D-E18). Before it, `builder.md` named `devos-compose-ui` and `devos-task-report` (`.cursor/skills/`), and `intake.md`, `blueprint.md` and `reviewer.md` named `devos-fence-writing` (`.claude/skills/`), by name alone: only Cursor found all four, Claude Code one, Codex and Gemini none. The package is the reviewer's own, built on a scratch copy of `next` and rehearsed on a fresh clone of `task/E95`; this check proves the builder's commit is that package byte for byte, runs every row again on the commit, and reads every changed payload line. Light review (risk 2): prompt text, a precedent, a manual sentence, six manifest hashes and a new test; no workflow, script, permission or key changes.

- **Five prompt lines** now carry the file: `builder.md` (`.cursor/skills/devos-compose-ui/SKILL.md`, `.cursor/skills/devos-task-report/SKILL.md`), `intake.md`, `blueprint.md` and `reviewer.md` ×2 (`.claude/skills/devos-fence-writing/SKILL.md`), with "read it as a file, whatever your tool" where the line is an instruction. No skill moved and nothing loads on its own.
- **PR-116** amends PR-10 and PR-38; the live maximum is PR-116. `AUTOMATION.md`'s builder skills row names the rule.
- **`payload/manifest.json`:** the six payload files' hashes and nothing else (12 changed lines, all `sha256`); `engine_version` stays `1.14.2`.
- **`test/role-skill-paths.test.mjs`:** (a) every prompt and role file that names a role skill gives its installed path, and the manifest installs it; (b) the builder, reviewer and intake prompts rendered by `render-prompt.mjs` in a staged project carry the paths. Both failed on bb6be74 in the rehearsal, naming the five lines.

Ledger: P1/P2/S1 — PASS — the report: on 008562e, clean, merge-base bb6be74, `devos 1.14.2`, `7 as before`, then `7 modified, 1 new, 0 deleted, 0 other`; `git diff --name-only next...HEAD` lists the 8 paths and `dev/reports/E95.md` beside the reviewer's files
Ledger: D1 — PASS — here (Linux, alone): `# tests 791`, `# pass 791`, `# fail 0`; `git status --porcelain test/fixtures` prints nothing. The builder's Windows run: tests 791, pass 710, fail 1, skipped 80. The failure, `ui-server.test.mjs` (l) `terminal init failed 1`, is outside the package and the STOP block's named files; run again once alone as the STOP block says, the file passed (23 pass, 0 fail, 1 skipped), and both runs are in the report. The two new tests passed in the full run. The same test is in many earlier reports (E09–E24); it times a fake terminal under load
Ledger: D2 — PASS — `manifest up to date (370 files)`; `0 0`
Ledger: D3 — PASS — `8 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (377 files scanned)`, `guard:manual PASS (140 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.2`
Ledger: D6 — PASS — `git diff --name-only next -- "*.yml"` prints nothing: no workflow changed, so actionlint is not needed
Ledger: D7 — PASS — engine-ci run 47809827888 on b85d6a0, attempt 1, `completed success`: `checks success`, `test (ubuntu-latest) success`
Ledger: D8 — PASS — `release check: ok (430 files scanned)`, no release-candidate part, exit 0 (the builder's report: the same line)
Ledger: D9 — PASS — `git diff --name-only next...HEAD`: the 8 paths of S1, `dev/reports/E95.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E95.md`, `dev/fences/E95/**` (with this review, `dev/reviews/E95-a1-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` (and the builder's gitleaks 8.30.1: `no leaks found`)

Scope: in fence. The builder's commit changes exactly S1's 8 paths and writes its report. No version or changelog change, no tag, release, merge, cycle or intake.

Method (payload changes only):
- **Rules checked:** human gates, role surfaces and the red-check rule are untouched (prompt text only); no secret in a file (D4, D10); the runner still owns git; a run still reads only what its prompt names (PR-105): the paths are read on instruction, not loaded by any tool.
- **Precedent:** PR-116, the next id after PR-115, and the live maximum moved with it.
- **The manual:** no new script, guard, workflow, variable, label or command; `AUTOMATION.md`'s builder skills row names PR-116 (`guard:manual PASS (140 names checked)`).

Owner attention:
- **Merge into `next`, no release yet** (D-E19; the owner, 2026-12-02 16:47): squash `task/E95` into `next` as `E95: role-skill paths for every tool (PR-116)`. `main` stays on v1.14.2 until 1.14.3.
- **Then E94** (the action pins) branches from `next`; its package carries the 1.14.3 release with E95's changelog line (the fence's *For the owner*). If E94 slips, a release-only package releases E95 alone as 1.14.3.
- **The Windows flake** `ui-server.test.mjs` (l) is old and outside this task; it passed alone. No action now.

Commit message: E95: role-skill paths for every tool (PR-116) — PASS a1
Next prompt: none yet — E94's fence (from `next` after this merge), on the owner's word

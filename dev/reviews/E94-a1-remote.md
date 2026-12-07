VERDICT: PASS
MERGE
Fetched: `task/E94` HEAD @ e2edfe7 (`E94 a1: the exact-file package (builder)`) + working tree (clean), a fresh clone; merge-base with `next` 1f946c8 (`E95: role-skill paths for every tool (PR-116)`); `main` bb6be74 (v1.14.2) · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`), then D2 (`node tools/build-manifest.mjs --check`, `node tools/find-specifics.mjs --check`), D3 (the fence's byte check), D4 (`dev/fences/E53c2.md` D4's staged guards), D5 (`node bin/devos.mjs --version`), D6 (actionlint 1.7.7 on the repository, and `dev/fences/E86b.md` D6 on an installed project), D8 (`node tools/release-check.mjs`), D10 (`gitleaks git --redact --no-banner .`, 8.24.3), D7 (`gh api …/actions/runs?head_sha=e2edfe7…`, `…/runs/47825397462/jobs`), D9 (`git diff --name-only next...HEAD`), `git diff next...HEAD` of every changed file · Refused calls: none

E94 moves GitHub's own actions to their Node 24 releases, by commit, keeps setup-node's automatic dependency cache off, and carries the 1.14.3 release with E95. The package is the reviewer's own, built on a scratch copy of `next` and rehearsed on a fresh clone of `task/E94`; this check proves the builder's commit is that package byte for byte, runs every row again on the commit, and reads every changed line. Deep review (risk 3): eleven payload workflows, the publish job's downloads among them.

- **The pins, every changed workflow line read:** 19 × `actions/setup-node` 4.4.0 → 7.1.0 `949feb2…`, 12 × `actions/upload-artifact` 4.6.2 → 7.0.2 `cf430e0…`, 13 × `actions/download-artifact` 4.3.0 → 8.0.2 `9000827…`, 2 × `actions/setup-go` 5.6.0 → 7.1.0 `d8cbb80…`, and 19 × `package-manager-cache: false # PR-94 (N3): no dependency cache, PR-117`; nothing else in the eleven workflows. engine-ci: `actions/setup-node@v4` → `@v7`, twice.
- **Why it is safe (from each action's `action.yml` and source at both releases):** setup-node 5+ would turn an npm cache on by itself, which PR-94 (N3) forbids, so every setup-node step turns it off; setup-node 7's `NODE_AUTH_TOKEN` change is not reached (no `registry-url`). download-artifact 5+ moves only a single artifact found by id or `pattern`: twelve downloads are by `name` and the one by id has `merge-multiple: true`, so every path is as on 4.3.0. download-artifact 8 fails a digest mismatch (4.3.0 warned): kept, a stricter integrity check. The versions need runner 2.327.1+, which GitHub's hosted runners have; the changelog tells self-hosted users.
- **PR-117** amends PR-94; the live maximum is PR-117; `AUTOMATION.md`'s sentence on pins names it.
- **The release 1.14.3:** `package.json`, `README.md`, `test/version.test.mjs`, `payload/manifest.json` (`engine_version` and 13 files' hashes, 26 lines), and `CHANGELOG.md`'s `## 1.14.3 — 2026-12-07` with E95's (PR-116) and E94's (PR-117) lines.
- **Tests:** new `test/action-pins.test.mjs` (a) the five pins with their counts and engine-ci's `@v7`, (b) all 19 setup-node steps without a cache, (c) every download by name or by id with `merge-multiple`, no `pattern`, no `digest-mismatch`; (a) and (b) fail on 1f946c8. `test/artifacts.test.mjs` (a) and `test/stack.test.mjs` (g) read the new lines.

Ledger: P1/P2/S1 — PASS — the report: on 9021933, clean, merge-base 1f946c8, `devos 1.14.2`, `21 as before`, then `21 modified, 1 new, 0 deleted, 0 other`
Ledger: D1 — PASS — here (Linux, alone): `# tests 794`, `# pass 794`, `# fail 0`; `git status --porcelain test/fixtures` prints nothing. The builder's Windows run: tests 794, pass 714, fail 0, skipped 80, as the fence expects
Ledger: D2 — PASS — `manifest up to date (370 files)`; `0 0`
Ledger: D3 — PASS — `22 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (377 files scanned)`, `guard:manual PASS (140 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.3`
Ledger: D6 — PASS — actionlint 1.7.7 on the repository: `exit 0`, no output; on an installed project: `15 workflows, exit 0`. The builder ran the binary it had from E78 through Git bash (not on its PATH), with the same two results
Ledger: D7 — PASS — engine-ci run 47825397462 on e2edfe7, attempt 1, now on setup-node 7: `checks success`, `test (ubuntu-latest) success`
Ledger: D8 — PASS — `release check: ok (430 files scanned)`, exit 0 (the builder's report: the same line)
Ledger: D9 — PASS — `git diff --name-only next...HEAD`: the 22 paths of S1, `dev/reports/E94.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E94.md`, `dev/fences/E94/**` (with this review, `dev/reviews/E94-a1-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` (and the builder's: `no leaks found`)

Scope: in fence. The builder's commit changes exactly S1's 22 paths and writes its report. No third-party pin, `actions/checkout` or engine-ci timeout moved; no tag, release, merge, cycle or intake.

Method (payload changes only):
- **Rules checked:** every action still pinned by commit (`hygiene.test.mjs` and `action-pins.test.mjs` (a)); no job restores a cache (PR-90, PR-94 N3: setup-node's own cache off, setup-go's `cache: false` kept); human gates, role surfaces, permissions and secrets untouched (no `permissions:`, `secrets:` or `env:` line changed); a red check still overrides PASS; the runner still owns git; every download's path unchanged, so publish reads what it read.
- **Precedent:** PR-117, the next id after PR-116, and the live maximum moved with it.
- **The manual:** no new script, guard, workflow, variable, label or command; `AUTOMATION.md` names PR-117 at the sentence on pins (`guard:manual PASS (140 names checked)`).

Owner attention:
- **Release 1.14.3** (D-E19; `dev/RELEASE.md` *Each release*): squash `task/E94` into `next` as `Release v1.14.3`, fast-forward `main` to `next` (it takes E95 and this release), run the release check and gitleaks on `main`, engine-ci's Windows run on `main`, then tag `v1.14.3` and publish it. The changelog heading is dated 2026-12-07; on a later day, set the date first (step 1).
- **learn-coptic's next cycle is the first live run of the new actions** (upload, download, setup-node with its cache off). If an artifact step fails there, it is a 1.14.4 from `main`.
- **Still open:** the third-party actions (`astral-sh/setup-uv` 6.8.0, `supabase/setup-cli` 1.7.3) may target Node 20 too; E91b's Windows engine-ci limit (24m17s of 25).

Commit message: Release v1.14.3 — E94 PASS a1
Next prompt: none — after the release, E96's exact-file package (design v2 in the project, `claude/PLAN-E96-E97-v2.md`), on the owner's word

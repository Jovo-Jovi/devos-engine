VERDICT: PASS
MERGE
Fetched: `task/E89` HEAD @ 2714bb6 (`E89: each project keeps its own package manager (PR-112) - attempt 1`) + working tree (clean), a fresh clone; merge-base with `next` 2fbf1c9 · Commands run: D1 (`node --test "test/*.test.mjs"`, alone, `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`, then `git status --porcelain test/fixtures`), D2 (`node tools/build-manifest.mjs --check`, `node tools/find-specifics.mjs --check`), D3 (the byte check), D4 (the staged guards), D5 (`node bin/devos.mjs --version`), D6 (actionlint 1.7.7 on the repository, and E86b's installed-project command), D7 (`gh api …/actions/runs?head_sha=2714bb6…` and the run's jobs), D9 (`git diff --name-only 65802ac 2714bb6`, `git diff --name-only next...HEAD`), D10 (gitleaks `git --redact --no-banner .`) · Refused calls: none

E89 makes each Node project install and run its own package manager (npm, pnpm, yarn or bun) instead of pnpm everywhere.
- **Recorded once.** `stack.package_manager` in `devos/project.json`:
  - `devos adopt` writes the project's own (its lockfile, else `package.json` `packageManager`, else npm) and prints which, and why;
  - `devos init` writes pnpm for the catalogue's Node stacks;
  - `devos upgrade` writes it once for an older Node project, regenerates `devos.config.json` with it, and names it in the pull request under *set in devos/project.json:*.
  - `engine.defaults.json` leaves it out, so a Python or Go stack never carries it.
- **One module,** `scripts/devos/package-manager.mjs`. The manager is `DEVOS_PACKAGE_MANAGER`, then `stack.package_manager`, then the lockfile, then `packageManager`, then npm. It gives the frozen install, run, exec and lockfile for each manager, and its `setup` installs the manager at the project's exact `packageManager` version, else the engine's pin (yarn 2+ through a pinned Corepack; npm is Node's own).
- **Every place that ran pnpm uses it:**
  - `ci.yml`, `devos-deploy.yml` and `devos-work.yml` (no workflow names pnpm now);
  - `run-checks.mjs`, `screens.mjs`, `probe.mjs`, `readiness.mjs`, `loop.mjs` and `unit.mjs`;
  - the supervisor's lockfile steps, `fence-check.mjs`'s lockfile pairs, and the secrets guard's skip list.
- **Main decides.** In the work job `setup` runs from main's checkout and writes `DEVOS_PACKAGE_MANAGER` before the task branch is checked out, so a task cannot switch the manager.
- **The agents follow.** Claude Code's settings add 12 commands beside pnpm's 16; Cursor's three kits allow `Shell(npm)`, `Shell(yarn)` and `Shell(bun)`; Cursor's hook refuses a dependency added with any manager but the project's.
- PR-112, `AUTOMATION.md`, the changelog, `tools/sources.mjs`, the manifest (370), 8 new tests, and the golden record of the three changed kits.

The package is the reviewer's own, built on a scratch clone and rehearsed on a fresh clone of `task/E89`. So this check proves the builder's commit is that package byte for byte (D3 and S1's count), runs every row again on the commit, and reads the changed lines again: the module, the three workflows, the hook, `run-checks.mjs`, `loop.mjs`, and `lib/adopt.mjs`, `init.mjs` and `upgrade.mjs`. Deep review (risk 3, Opus).

Ledger: P1/P2/S1 — PASS — the report: `39 as before, 0 new present`, then `39 modified, 2 new, 0 deleted, 0 other`; here `git diff --name-only 65802ac 2714bb6` lists the 41 paths and `dev/reports/E89.md`, and nothing under `dev/fences/` or `dev/LEDGER.md`
Ledger: D1 — PASS — the full run here: `tests 773 · pass 773 · fail 0`, exit 0; afterwards `git status --porcelain test/fixtures` printed nothing (the record is committed). The builder's Windows run: `tests 773 · pass 698 · fail 0 · skipped 75`, and only ` M test/fixtures/agent-calls.json` before its commit, then `41 files, 0 differ`, as the fence says
Ledger: D2 — PASS — `manifest up to date (370 files)`; `0 0`
Ledger: D3 — PASS — `41 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (377 files scanned)`, `guard:manual PASS (140 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.0-rc.1`
Ledger: D6 — PASS — actionlint 1.7.7 on the repository: `exit 0`, no output; on an installed project: `15 workflows, exit 0` (the builder's report shows the same, with its 1.7.7 binary off PATH, as on earlier tasks)
Ledger: D7 — PASS — engine-ci run 46251809894 on 2714bb6, attempt 1, `completed success`: `checks success`, `test (ubuntu-latest) success`
Ledger: D8 — N/A — none by the owner's decision (D-E19, amended): the live checks run in E91; `package-manager.test.mjs` (e) runs the changed workflow steps as written
Ledger: D9 — PASS — `git diff --name-only next...HEAD`: the 41 paths of S1, `dev/reports/E89.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E89.md`, `dev/fences/E89/**` (with this review, `dev/reviews/E89-a1-remote.md`); nothing else
Ledger: D10 — PASS — `no leaks found` (and the builder's gitleaks 8.30.1: `no leaks found`, 322 commits)

Scope: in fence. The builder's commit changes exactly S1's 41 paths and writes its report. Nothing under `dev/fences/E89/` was edited, and no cycle, adoption, upgrade or AI tool ran.

Method (payload changes only):
- PR-112 is the next id, and the live maximum moved to PR-112. It amends PR-48 and PR-93.
- `AUTOMATION.md` names the new script (`package-manager.mjs`, its row after `pins.mjs`), the new variable `DEVOS_PACKAGE_MANAGER`, and the setting `stack.package_manager` (§8). `guard:manual` went from 139 to 140 names. No new guard, workflow, label or `/devos` command.
- Non-waivable rules unchanged: human gates; role surfaces (`devos.config.json` and `scripts/devos/` stay protected from the builder); a red check still overrides PASS; secrets never in files; the runner owns git.
- PR-93 holds: every manager is installed at an exact version, the project's own `packageManager` version (exact only) or the engine's pin. No `npm install -g` step holds a secret: in the deploy, the setup step runs before the settings check, as pnpm's did.
- PR-94 holds: the work job's install still runs the branch's lockfile in the job without tokens, as before; publish still runs no package manager.

Owner attention:
- **The dependency gate and the readiness audit are still pnpm's** until E89b. In an npm project like learn-coptic, any task that changes a `package.json` fails `guard:deps` ("pnpm-lock.yaml — missing"), and a launch task's readiness audit fails the same way. Tasks that change no dependency are not affected. Nothing ships before E91.
- **In a pull request's `ci`, the version comes from the branch's own `package.json`.** A task may change `packageManager` to another exact version of the same manager, and that job installs it. The job holds no secret and already runs the branch's code, so this is not a new risk. The work job and the deploy read main's.
- **A Yarn 2+ project with neither an exact `packageManager` nor a `yarnPath`** in its `.yarnrc.yml` gets Yarn 1 at the pin, and `yarn install --immutable` fails there. Yarn 2+ writes `packageManager` itself (`yarn set version`), so few projects are like this. The fix is to add the field.
- **Not run here:** a real install with yarn or bun on GitHub, and an upgrade of learn-coptic (it gets npm). Both are E91's.

Commit message: E89: each project keeps its own package manager (PR-112) - PASS a1
Next prompt: none yet. E89b (the audits and waivers for every manager) is the design's F, approved with question 3 (one waiver list, `guards.audit_waivers`). Its exact-file package is written from `next` after this merge, on "merged E89 — write E89b's fence", on `task/E89b`.

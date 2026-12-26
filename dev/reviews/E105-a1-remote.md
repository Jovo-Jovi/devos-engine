VERDICT: PASS
MERGE
Fetched: `task/E105` HEAD @ 5590d82 (`E105: attempt 1 — off Node 20, Node 26 and 1.15.2`) + working tree (clean), a fresh clone; merge-base with `next` b367e34 · Commands run: D1 (alone), D2, D3, D4 (E53c2's staged guards), D5, D6 (actionlint 1.7.7 on the repository's workflows; E86b's installed-project command), D7 (`gh api …/actions/runs?head_sha=5590d82…` and its jobs), D8, D9 (`git diff --name-only origin/next...HEAD`), D10, and the three lockfiles installed with `npm ci --ignore-scripts` · Refused calls: none

The workflows on Node 26, no action on Node 20, the moved pins, and the 1.15.2 release. The builder's commit holds the 38
files of the package and its report only; D3 shows them equal to the package, which the reviewer wrote. Every changed
line was read, the two moved lockfiles by check (every package from the npm registry with its SHA-512, D1's `hardening`
(i)) and not line by line (risk 2):
- **Node.** 20 of the 23 setup-node steps say `26`. Only `ci.yml`, `devos-work.yml` and `devos-deploy.yml`, which run the
  project's own code, read `DEVOS_NODE_VERSION`; no job that decides or holds a write token does. A user's computer keeps
  22 or newer.
- **The Supabase CLI.** `supabase/setup-cli` is gone. `ci` and the work job install the pinned npm package with no install
  script; the deploy installs it from its lockfile, in the step that holds no secret, before the step that holds the
  database's keys. `latest` is refused, and a variable that asks for another version stops the deploy first.
- **The pins.** Vercel, firebase-tools, pnpm, Bun and Corepack are each at least two weeks old (PR-93). `setup-uv` is by
  commit at 10.4.2.
- **`engine-ci`** runs Linux on both Node versions; it still has no secret and no write permission.

Ledger: D1 — PASS — `# tests 831` `# pass 831` `# fail 0` (Linux, Node 22.24.0, alone); `git status --porcelain test/fixtures` empty, as the fixture is committed. The builder's Windows run, on Node 24.21.0: 831 / 731 / 100, fail 0
Ledger: D2 — PASS — `manifest up to date (376 files)`; `0 0`
Ledger: D3 — PASS — `38 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (383 files scanned)`, `guard:manual PASS (146 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.15.2`
Ledger: D6 — PASS — actionlint on `payload/files/dot-github/workflows/*.yml .github/workflows/*.yml` → `exit 0`; installed project → `15 workflows, exit 0`
Ledger: D7 — PASS — run 51949065829 `engine-ci` on 5590d82: run_attempt 1; `checks` success, `test (ubuntu-latest, Node 26)` success, `test (ubuntu-latest, Node 22)` success
Ledger: D8 — PASS — `release check: ok (436 files scanned)`, exit 0
Ledger: D9 — PASS — the 38 paths of S1, `dev/reports/E105.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E105.md`, `dev/fences/E105/**` (this review is added with the verdict); nothing else
Ledger: D10 — PASS — `no leaks found`
Scope: in fence. The builder's one deviation (actionlint 1.7.7 from an earlier download, run through Git bash) changes no result.
Method (payload changes only): PR-123 added with the next id, the live maximum moved, PR-01 says Node 26; `AUTOMATION.md` names `DEVOS_NODE_VERSION` and the changed rows (`guard:manual` 146). No gate, role surface, permission or secret changes. PR-95 is extended to the Supabase CLI, not weakened.
Owner attention: (1) no live run yet: a real cycle on Node 26, `setup-uv` 10.4.2 on a runner, and a Vercel deploy with 69.1.0. Watch the first project you upgrade; `DEVOS_NODE_VERSION` is the way back for its code. (2) The Windows suite on Node 26 runs in engine-ci on `main`, after the merge and before the tag. (3) The owner chose, at 14:40, that Cursor may commit and push a task branch when his prompt asks: `.cursor/rules/00-engine-dev.mdc` still says never. It is his file and his edit, after this release (the ledger's carry-forward row).
Commit message: Release v1.15.2
Next prompt: none.

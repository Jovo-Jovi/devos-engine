VERDICT: PASS
MERGE
Fetched: `task/E104` HEAD @ 1a2e77e (`E104: attempt 1 — the December models and 1.15.1`) + working tree (clean), a fresh clone; merge-base with `next` bef8843 · Commands run: D1 (alone), D2, D3, D4 (E53c2's staged guards), D5, D6 (actionlint 1.7.7 on the repository's workflows; E86b's installed-project command), D7 (`gh api …/actions/runs?head_sha=1a2e77e…` and its jobs), D8, D9 (`git diff --name-only origin/next...HEAD`), D10 · Refused calls: none

The December 2026 models, the three CLIs that run them, and the 1.15.1 release. The builder's commit holds the 16 files
of the package and its report only; D3 shows them equal to the package, which the reviewer wrote. Every changed line was
read (risk 2):
- **The models offered.** `tools.json` changes only as the fence's lists and its table of retired ids say; Fable 5.2
  stays first for Claude. Cursor keeps every id it had. On the owner's signed-in Cursor (398 models) the refresh now says
  `newer: none`.
- **The pins.** Three versions and the comment that names the two exceptions. None of the three is deprecated on npm
  (checked 2026-12-26). `pins.mjs` and its refusal of anything but an exact version are unchanged.
- **The refresh.** `unversionedModels` only reports: `--write` adds from `newerModels` alone, and test (e) shows that
  `claude-nova` is named and not added. `minimal` is read off a listed name only; the cycle's own efforts
  (`builder-model.mjs`) are untouched.
- **No default** model or effort changes.

Ledger: D1 — PASS — `# tests 829` `# pass 829` `# fail 0` (Linux, alone); `git status --porcelain` empty after it. The builder's Windows run: 829 / 730 / 99, fail 0
Ledger: D2 — PASS — `manifest up to date (374 files)`; `0 0`
Ledger: D3 — PASS — `16 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (381 files scanned)`, `guard:manual PASS (145 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.15.1`
Ledger: D6 — PASS — actionlint on `payload/files/dot-github/workflows/*.yml .github/workflows/*.yml` → `exit 0`; installed project → `15 workflows, exit 0`
Ledger: D7 — PASS — run 51927177666 `engine-ci` on 1a2e77e: completed success, run_attempt 1; `checks` success, `test (ubuntu-latest)` success
Ledger: D8 — PASS — `release check: ok (434 files scanned)`, exit 0
Ledger: D9 — PASS — the 16 paths of S1, `dev/reports/E104.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E104.md`, `dev/fences/E104/**` (this review is added with the verdict); nothing else
Ledger: D10 — PASS — `no leaks found`
Ledger: D11 — PASS, from the builder's report (it needs the owner's signed-in Cursor) — `cursor: Cursor CLI's own list, 398 models; newer: none; not listed now: grok-4.7-fast, grok-4.6, grok-4.5, composer-1, muse-wonder`
Scope: in fence. The builder's one deviation (actionlint 1.7.7 downloaded again and run through Git bash) changes no result.
Method (payload changes only): the pinned versions and their comment, and the manifest; no rule, gate or permission changes, so no precedent.
Owner attention: (1) released before 2026-12-27 00:05 Cairo, Codex 0.177.4 is a second exception to the two-week rule beside Claude Code 2.1.354; the changelog says so. (2) No new model has had a live run: try one small task on each before you rely on it, Gemini 4 on the Gemini CLI first. (3) The release is yours: squash into `next` as `Release v1.15.1`, fast-forward `main`, engine-ci's Windows run on `main`, then the tag `v1.15.1` and the GitHub release with the `## 1.15.1` section.
Commit message: Release v1.15.1
Next prompt: none.

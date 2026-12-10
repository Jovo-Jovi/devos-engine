VERDICT: PASS
MERGE
Fetched: `task/E101` HEAD @ 2b0c4d5 (`E101 a1: exact-file package (builder)`) + working tree (clean), a fresh clone; merge-base with `next` 58e730c · Commands run: D1 (`node --test "test/*.test.mjs"`, alone), D2 (`build-manifest --check`, `find-specifics --check`), D3, D4 (E53c2's staged guards), D5, D6 (actionlint 1.7.7 on the repository's workflows; E86b's installed-project command), D7 (`gh api …/actions/runs?head_sha=2b0c4d5…` and its jobs), D8, D9 (`git diff --name-only origin/next...HEAD`), D10 · Refused calls: none

Attempt 1 copied the exact-file package of fence v2: 18 paths, 16 changed and 2 new. The builder changed exactly those
paths and its report, and D3 shows every file equal to the package, which the reviewer wrote line by line and ran in
full before issuing it. Review (risk 2), against the owner's X19 and his answers Q1–Q3 (a):
- **No dead end.** `choose` returns one to three options and never none: the rule's, then the fallback, then
  `request`. The four "a person needs to look" notes are gone from `supervisor.mjs`. Every escalation, set-up report
  and proposal ends with **What you can do** (test (d) runs `act` on four kinds of stop).
- **The second opinion picks ids only (Q1).** `aiOptions` keeps `accept`, `revise`, `fence`, `rerun`, `setup` and
  `request`, so never `approve` or `manual`. An agent's words reach only `revise`, flattened, escaped and inside a
  fenced block; `rerun`, `fence` and `request` ignore an agent's words (test (b)). Both schemas require `options`, and
  an answer without it falls back.
- **The doctor's opinion is fenced (Q2).** Category (checked against its enum), cause, evidence and the human action
  are one fenced block; test (e) finds no link or mention outside it. The ci log's own revision note is now treated as
  an agent's words too.
- **Where you look (Q3).** The supervisor posts the cause and the choices on the task's PR once per key, with the
  built-in token, never the opinion's reading, and labels it `devos:needs-you`. Hardening (a) now checks that the
  PR copy carries no proposal text and is never posted as the owner.
- **The cycle and the verdict run their stop texts through `remedies.mjs`**, and test (g) runs the three steps as
  written (E100's lesson). The runner failure keeps its first line, which the supervisor's halted rule reads, and no
  added text matches that rule's other patterns.
- **What is unchanged:** every gate, label, automatic action, limit and token of the supervisor and the cycle.

Ledger: D1 — PASS — `# tests 828` `# pass 828` `# fail 0` (Linux, alone); `git status --porcelain test/fixtures` empty. The builder's Windows run: 828 / 730 / 98, as the fence says.
Ledger: D2 — PASS — `manifest up to date (374 files)`; `0 0`
Ledger: D3 — PASS — `18 files, 0 differ`
Ledger: D4 — PASS — `guard:secrets PASS (381 files scanned)`, `guard:manual PASS (145 names checked)`, `guard:config PASS (generated config is current)`, `guard:skills PASS (29 skills checked, 20 vendored)`, `guard:media N/A (no devos/answers.json)`, `exit 0`
Ledger: D5 — PASS — `devos 1.14.6`
Ledger: D6 — PASS — actionlint on `payload/files/dot-github/workflows/*.yml .github/workflows/*.yml` → `exit 0`; installed project → `15 workflows, exit 0`
Ledger: D7 — PASS — run 48548430269 `engine-ci` on 2b0c4d5: completed success, run_attempt 1; `checks` success, `test (ubuntu-latest)` success
Ledger: D8 — PASS — `release check: ok (434 files scanned)`, exit 0
Ledger: D9 — PASS — the 18 paths of S1, `dev/reports/E101.md`, and the reviewer's `dev/LEDGER.md`, `dev/fences/E101.md`, `dev/fences/E101/**` (this review is added with the verdict); nothing else
Ledger: D10 — PASS — `no leaks found`
Scope: in fence. The builder's one deviation (actionlint 1.7.7 run from its own folder, through Git bash for the globs) changes no result.
Method (payload changes only):
- The non-waivable rules hold:
  - human gates: nothing merges by itself, and no gate changed;
  - role surfaces: the supervisor and the doctor only report; the second opinion stays read-only and its words stay data;
  - a red check still overrides PASS;
  - secrets: no new credential or token; the PR copy uses the built-in token;
  - the runner still owns git: nothing here commits or pushes.
- PR-122, with *Live maximum* PR-122. AUTOMATION names `remedies.mjs` (§4), the schemas' `options` (§6) and the menu
  after §9's table (guard:manual: 145 names).
Owner attention:
- A new item in the project's kickoff (item 8, "for X19"): after each finished stage of a staged fence, the cycle's
  comment reads as a time-out ("ran out of its time slice while still working, or finished a stage"). E101 does not
  change it. `builder-status.mjs` already knows which happened (its `reason` is `stage N of M done`, or the builder's
  exit for a used-up slice); the cycle's comment does not read it. A small follow-up, for the owner's choice.
- No changelog entry: the 1.15.0 release task writes it.
Commit message: E101: every stop that needs you names its cause and gives you choices (PR-122) — PASS a1
Next prompt: none. The 1.15.0 release task follows from `next`, after the owner's choice on the `continue` headline.

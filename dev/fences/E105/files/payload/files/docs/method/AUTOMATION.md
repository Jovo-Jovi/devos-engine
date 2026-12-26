# Dev OS automation — operating manual

The single description of the automated cycle as a machine: who does what, every workflow, script,
guard, label, status, marker and setting, how they hand off, what happens when something fails, and
how to change the automation safely. **Read this first for any work on the method itself** (a method
fix, a new module, a new check). `guard:manual` fails when a workflow, runner script, guard, prompt,
repository variable, label or `/devos` command exists that this manual does not name, so every
method change updates it in the same PR.

Precedence: `CLAUDE.md` and `docs/method/PRECEDENTS.md` (the binding rules) outrank this manual;
this manual describes how the repository implements them. Where they disagree, the precedent wins
and this file is corrected.

The method this machine runs is the handbook, `docs/method/DEV_OS_V2_REVIEWER.md`:

- the five pillars (§1);
- the journey J0–J11 (§3);
- the documents in precedence order (§4);
- ODs, carry-forwards and precedents (§5);
- the fence and the verdict (§6);
- gates (§10).

`README.md` summarises the method and this manual on one page.

## 1. Roles and invariants

| Role | Who | May change | Never |
|---|---|---|---|
| Human | you | everything; signs ODs and gates by merging | — |
| Builder | the builder agent the developer chose (`agents.pool`: Cursor CLI `agent`, Claude Code, Codex or Gemini, PR-45, PR-53) | product code, tests, its report (`surfaces.builder.deny` says what not); in a method fix, the method files its fence names (`surfaces.builder_method`) | git, gh, secrets, fences, reviews, ledgers |
| Reviewer | the reviewer agent the developer chose (`agents.reviewer`, and `agents.reviewer_light` for light reviews), which also plans intake, method fixes and revisions (PR-53); any cycle tool, in the cycle's `review` job at the builder's trust level, with its shell and its own keys and no write token (PR-101, D-E18) | `docs/reviews/**`, `docs/fences/**` (PR-07); intake/method runs: docs listed in `surfaces.intake` | code, tests, configs; a write token, the PAT or a publishing secret |
| Runner | GitHub Actions + `scripts/devos/` | git, PRs, labels, statuses, the PHASES ledger | deciding a verdict (it applies `verdict.mjs`) |

Invariants every change must keep: the Boundary gate is non-waivable · red checks override PASS
(PR-08) · nothing merges before its verdict (PR-13) · human gates (risk 3, a gate, a migration or
rules change, a method change) wait for your merge · agents never hold a git credential (PR-04) or
the OIDC permission (PR-61) · branch code never runs in a job that holds a write token, and every decision is
recomputed from main (PR-90) · only your merge reaches main: a product PASS merges into its unit's branch, and a
unit reaches main only by your merge of its acceptance pull request; tests, a PASS, a finished task or a preview never
authorize it (PR-91) · secrets never enter a file · fetch, never paste (PR-02) · a usage limit is a wait, not a failure
(PR-12, PR-29) · the CLIs and the third-party actions are installed at pinned versions (PR-33, PR-93) · the workflows
run Node 26 (PR-123).

## 2. The flows

**New work.** Issue form "Dev OS change request" (label `devos:request`) → `devos-intake` (the reviewer
agent, `plan-agent.sh`, PR-53) plans it on `intake/issue-N`: draft OD, scope row, PHASES rows, first fence,
`docs/requests/issue-N.md`, settings in `docs/setup-items.json` → intake PR (`devos:intake`) → your
merge signs the OD → `devos-advance` dispatches `devos-cycle`. PR-92: only an issue the repository's owners, members
or collaborators opened is planned (your `/devos intake` on anyone else's is refused, `intake-refuse`), from the issue
as it stood at the event (`intake-request.mjs`: its title, body and your comment from the event, the earlier answers of
trusted people from the thread). The planner never shares a job with a write token: `intake` runs the reviewer's tool
(PR-101, the AI tools' keys only) with a token that reads and hands the plan over as a git bundle with its decision; `intake-publish`, main's
code only, checks it (`publish-verify.mjs plan`: one ref, no link or submodule, only `surfaces.intake.allow`, rows added
to `docs/PHASES.md`, none changed and no number twice, Phase PM rows only for a method fix) and main's guards over it,
then pushes, opens the PR and posts `devos/verdict`; a plan that fails is not pushed and the issue says why (every
comment publish posts is scrubbed of the keys it holds and carries `<!-- devos-comment -->`, so it is never read back as
your answer). What the planner runs is main's: its method files are laid over the branch's in the working tree.
`intake-ack` says the run started.

**Staged fences (PR-38).** Before writing a fence the reviewer (or intake) judges its size with the
`devos-fence-writing` skill; a fence that does not fit one builder run gets `- Stages: N` and
`### Stage k` blocks. The cycle builds one stage per run: the stage is read back from the attempt's
last builder commit ("(stage k of N done)" → k+1; "(stage k of N)" → continue k), a finished stage
makes `builder-status.mjs` return `continue` (unless its report says `STATUS: HALT`), and the review
runs once, after the last stage. Intake splits big work into separate ledger rows.

**Units of acceptance (PR-91).** Product tasks are built in units (`acceptance.unit`): by default a unit ends at a row
with a Gate and at the last row of a phase (`gate`); `phase` ends units only at phases, `task` at every task. A unit's
branch is `devos/unit-<its last task>`, made by `publish` from main when its first task is pushed. Its task PRs target
it, and a PASS merges into it (risk 3 and the paths of `human_gate_paths` still wait for your merge of the task PR; a
Gate is signed once, by the unit's acceptance). When every row of the unit is ticked on its branch, the next run opens
one pull request into main, labelled `devos:acceptance`, with a completion report (`unit.mjs report`: each task's
verdict, review and pull request, the paths it changes, how to check it on your machine and the link to Vercel's own
branch preview when your project builds branches; the cycle makes none, D12), sets `devos/verdict` on its head, asks
the doctor (its deployment checks), and stops: no product task is built while it is open, or closed until you reopen it
(method fixes still are). Before a unit's next task is built, `resolve` merges main into the unit (GitHub's merge API:
main's commits, already yours; a conflict stops the run), so the task runs main's scripts and rules. Your merge of it is
the acceptance: `devos-deploy` deploys it, and `devos-advance` starts the next unit. Method fixes are in no unit:
they target main and wait for your merge (PR-28). PR-92: `/devos revise <what>` on the acceptance PR revises the unit's
last task: its fence is reissued with your change (which may touch any work of the unit, within its signed scope; new
scope is a change request), its row on the unit is opened again as `REVISE aN — …` (any run of it builds attempt N, past
`max_attempts`, reviewed deep), the PR's new head gets `devos/verdict` pending, the task's old branch is deleted when
its PR was merged into the unit, and the cycle builds it inside the unit. One revision at a time: while it is built, a
further `/devos revise` goes on its task PR. When it passes, the acceptance PR's report, whose verdict for it is stale,
and its status are renewed (`unit.mjs open`: `refresh`). Merge the acceptance PR only then.
`/devos accept` on a task merged into an open unit records it on that unit.

**One task attempt** (`devos-cycle`, one run = one attempt of one task):
1. `resolve`: `next-task.mjs` picks the task (method fixes first, PR-28); `setup-check.mjs --for
   cycle` stops a run that has no credentials (PR-27); `heavy.mjs` announces or holds heavy runs (PR-20).
   `resolve` also picks the builder from the pool (`agents.mjs pick`, the `devos:fallback-builder` label, PR-76) and
   names the reviewer tools (the deep reviewer's, and the light reviewer's when it is another), whose keys alone the
   review job gets (PR-101). E86b (PR-107): it also names each role's secrets from main's registry (`tools.mjs
   secrets`: `builder_key`, `builder_alt`, `review_key`, `review_alt`, `light_key`, `light_alt`), and each call passes
   the secrets of those names, each named literally, never `secrets[…]`. PR-91: `unit.mjs open` finds the open unit
   (its progress and fences, read through GitHub),
   `next-task.mjs --unit-phases` reads it, and `unit.mjs place` says where the task is built (main, or its unit's
   branch) or that the run opens the unit's acceptance pull request (`accept`) or waits for yours (`waiting`).
2. `work` (`devos-work.yml`, called with only the chosen builder tool's keys, and the media key when the task's fence
   (main's, or the open unit's) has a `- Media:` line; its token reads and nothing else, PR-90): the task's base at the
   run's start (main at the run's commit, or the unit's head, PR-91) → branch `task/Tnn` (a reissue continues it, PR-03) with that base
   merged in → `builder-model.mjs` picks the builder's model id → `modules.mjs start` brings up the local services →
   `media.mjs --fence` makes the media the fence's `- Media:` line names, within `DEVOS_MEDIA_BUDGET` (PR-81) → the
   builder agent builds (`accounts.sh` switches to the same tool's other account on a limit, PR-29, then to the
   builder's next model, PR-64, and with none left the attempt is parked, PR-53; `agent-watchdog.sh` stops a hung CLI
   inside the step and gives the agent only the one credential in use) → `fix-turn.mjs`, the one fix turn when the
   guards are red after the last stage finished with `STATUS: DONE` (PR-121) → the surface and method-file guards, advisory
   → a local commit → `builder-status.mjs` (ok / continue / park / switch / halt) → `run-checks.mjs` → `screens.mjs` on
   the local build (settled screenshot, filmstrip, reduced-motion screenshot, layout shift, console errors, failed
   requests and axe, written to `.devos/screens/motion.json`) → `ui-evidence.mjs` (a UI fence's `ui-evidence` and
   `a11y` checks, PR-51) → `readiness.mjs` (the launch task's `readiness` check, PR-88) → `evidence.mjs` → one artifact,
   `devos-Tnn-aN-work`: `branch.bundle` (the task branch's new commits, one ref) and the evidence, with no raw agent
   stream and no `*.env` file; the screenshots are `devos-Tnn-aN-screens`. It writes nothing to GitHub: progress stays
   in the run log.
3. `publish` (main's checkout in `trusted/`, GitHub's own actions pinned by commit, no branch code, project script,
   dependency or hook, PR-90): `publish-verify.mjs verify` takes this run's artifact by its name, fetches the bundle
   into a repository it creates, and rejects (nothing pushed, no review) another ref, a head that does not descend from
   the branch on GitHub, a path with a control character, a link, submodule or file over 50 MiB, a workflow or action
   file (even in a method fix: a person applies it by hand), a method file in a product task, any change to
   `docs/fences/`, `docs/reviews/` or `docs/PHASES.md` (in any commit of the bundle, even one a later commit undoes,
   PR-119), and anything outside the builder's surface (with `vercel.json`,
   its code forms `vercel.ts` and the like), all from main's files, against the merge of the branch and main it
   computes itself; it keeps the builder's model only when main's configuration or this run's own choice names it, and
   its effort and Fast only from their fixed lists (PR-94) → `publish-verify.mjs guards` (PR-94): main's guards on the
   verified tree, with no secret, no token and no package manager (`DEVOS_GUARDS_NO_AUDIT=1`: the dependency audit stays
   the work job's), and main's secret rules on every file this run changed; a secret, or guards that do not finish,
   reject the bundle here → the builder's outcome, held to main's limits
   (`state`) → the usage records, checked, in the builder's commit → push (the PAT, or the workflow's token) → PR and
   a pending `devos/verdict` → the checks read against main's list of required checks (a required check without a
   passing result is red; the `guards` result is publish's own run, red too when the work job's was; every other green
   is the work job's claim) and `devos/checks` → `review-mode.mjs` → the review, from the `review` job (PR-101): it
   verified the same bundle with main's code and ran the reviewer agent with its shell in a copy of the verified tree,
   with the diff and the work job's evidence, holding no write token. Its artifact is data: publish checks that it
   reviewed the tree publish verified (PR-102: each job writes its own commit of it; else, after the push, it stops, and the supervisor runs the review again) →
   only its review file and fences are taken (a fence the head already has only with a higher `Fence version`, each one listed in the verdict
   comment, PR-94), and `scrub.mjs` removes every secret value the job holds → `verdict.mjs` decides, from main's
   rules over the verified tree → review commit → a main that moved is merged in (`sync`; a conflict goes to a rescue
   branch, PR-14), and a PASS whose code moved waits for a check-only run (`review_only` with the review kept: no
   builder, no AI call, PR-25) → push → statuses → act → publish's record (`devos-Tnn-aN`), which the `report` job
   takes by its id, never by its name.
4. Actions: `merge` (auto-merge of the reviewed commit only, `--match-head-commit`, into the task's unit branch, never into main (a PR whose base is not the run's unit waits for you, PR-91), with the workflow's own token, so it starts no workflow; label `devos:auto-merged`; next task dispatched) · `human_gate`
   (label `devos:human-gate`, doctor dispatched) · `retry` (next attempt with the reissued fence) ·
   `quota_wait` (label `devos:quota-wait`, `wait-and-resume` job or `devos-resume`) · `setup_wait`
   (PR-27, `setup-issue.mjs wait`) · `halt` (label `devos:halted`, doctor dispatched).

**What the two jobs keep apart (PR-90).** No job that holds a token or a secret restores a cache: the work job's code
could have written it. No toolchain action keeps one either (`setup-go` and `setup-uv` with their cache off), and every
action, GitHub's own included, is pinned by commit (PR-94), GitHub's own at their Node 24 releases, and setup-node's
automatic dependency cache is off (`package-manager-cache: false`, PR-117). No workflow puts an input or a step's output inside a
script's text: it reaches the script through the environment (PR-94). The cycle holds no Vercel credential and makes no preview: the screenshots and the readiness
checks use the work job's local build, and a preview of a task branch, if you want one, is Vercel's own Git
integration's, with `main` off (`git.deploymentEnabled.main: false`) so that production stays `devos-deploy`'s, after
your merge. A Hobby team blocks such a preview for the runner's commits.

**Gates.** `devos-doctor` keeps one comment per PR (marker `devos-doctor`), sets `devos/gate`, labels
`devos:needs-you` when only you can act, re-checks gate PRs when main moves (PR-25), and asks the project's
reviewer agent, whatever its tool, for a second opinion when no rule explains a failure (PR-53). E87b (PR-110): the
second opinion runs in its own job (`devos-second-opinion.yml`) with a token that only reads and only the reviewer
tool's keys, on this repository's own pull requests only (a fork's gets the fixed rules), and its answer is scrubbed
before the report job posts it; each token is in the steps that use it (PR-90). Your merge → `devos-advance`.

**Production.** Push to main by you (your merge of a unit's acceptance pull request, PR-91) → `devos-deploy`: `which` skips the runner's auto-merges (the label
`devos:auto-merged`, or a pull request merged by a bot account, PR-90) →
settings check (PR-27) → guards → the deploy's CLIs from their lockfiles (`devos/tools/vercel`; for Firebase,
`devos/tools/firebase`; for Supabase, `devos/tools/supabase`, PR-123: `npm ci --ignore-scripts` in a step with no secret,
each at the version `tool_versions` pins, PR-95) → storage preflight (PR-26) → database backup + migrations (PR-18) → Firestore rules + seed (PR-26) → Vercel
build and upload (`vercel-deploy.sh`, PR-16, PR-24) → strict smoke test with `probe.mjs`. No secret is at the job's
level: each is only in the step that uses it, and the Vercel token only in the settings check, which lists the
Vercel project's variable names (PR-96), and the Deploy step (PR-95).

**Settings.** `devos-setup` (push to main, `/devos setup`, every two hours via `devos-resume` while
the issue is open) → `setup-check.mjs` → `setup-issue.mjs sync` keeps the issue "Dev OS: setup
needed" (label `devos:setup`) and resumes waiting runs and a failed deploy when complete.

**Method fixes and improvements.** Issue form "Dev OS method fix" (label `devos:method`), for a
problem or for a change in how the automation works → `devos-intake` in method mode
(`devos/prompts/method.md`) with the linked runs' logs → PR with diagnosis and a Phase `PM`
task → your merge → the fix runs first, the builder agent builds, a deep review by the reviewer agent forced, your gate forced →
`devos-advance` restarts the task the fence's `Resume after merge` names.

**Usage limits.** A run stopped by a limit is parked (label `devos:quota-wait`, a `devos-resume`
or `devos-intake-resume` marker with the reset time). Waits up to `resume.inline_wait_max_minutes`
are slept in the same workflow; longer ones go to `devos-wait`, which relays itself until the reset
(`resume.relay`: on public repositories by default, where runner minutes are free); `devos-resume`
is the scheduled backstop. A limit that states no reset time is retried after 60, 120, 240 …
minutes (capped by `resume.max_backoff_minutes`), and a parked planning run keeps one wait comment
on its issue, updated at each check (PR-31). PR-76: a reset stated in days with no hours or minutes ("resets in 5 days") is read half a day early. When every account and model of the builder's tool is out until later than `resume.inline_wait_max_minutes`, and `agents.fallback_builder` in `devos/project.json` names a pool builder of another tool, the attempt moves to it at once: the label `devos:fallback-builder` goes on the task's PR, and every later run of that task uses it. Remove the label to go back. A failed removal of the `devos:quota-wait` label never stops a resume, and the supervisor's own token may restart a task without `DEVOS_PAT`.

**Accepting a stopped task (PR-87).** `/devos accept [note]` on a task PR that stopped without a PASS records your
acceptance: `accept.mjs` writes `docs/reviews/Tnn-aN.md` (N: the next attempt; it starts `VERDICT: PASS` and says no
attempt N was built or reviewed) and ticks the row, on the PR's branch. Merging the PR starts the next task. On a PR you
already merged by hand, a pull request from `devos/accept-Tnn` carries the record (into the task's unit when it went
into one, PR-92), and its merge starts the next task. Main's `accept.mjs` runs over the branch as data (PR-92).
`devos-advance` never builds a task again that you merged with its row open: it tells you to use `/devos accept`.

**A missing fence (PR-120).** Only a PASS writes the next task's fence, so after `/devos accept`, or a PASS that wrote
none, the next task has no fence, and running again never writes one. `/devos fence` on a task PR, open or merged, has
the project's reviewer agent write the fence of the task after it (`devos/prompts/fence.md`, a revise-stage run of
`plan-agent.sh`). `/devos accept` asks for it by itself when the next task has none (`accept.mjs` emits `next_fence`).
`fence-prep` (trusted) names the task (`accept.mjs --next-fence`) and the branch: the PR's own (or the acceptance's
`devos/accept-Tnn`), or, after a merge, `devos/fence-Tnn` from where the PR went (its unit while open, else main) with a
pull request of its own. `fence-resolve` names the planner's tool and secrets; `fence` (the planner) writes only
`docs/fences/<task>.md`; `fence-publish` checks with `publish-verify.mjs plan --kind fence` that only that missing fence
was added, commits it under its own message (`Tnn: its fence, written by the reviewer (PR-120)`) and pushes it, never
onto a branch no open pull request carries. Merging the PR that carries it starts the task (`devos-advance`, which also
takes `devos/fence-Tnn`). A cycle that meets the missing fence says so in the work job's error, and the supervisor
reports it with these steps, never re-running it.

**Revisions.** `/devos revise <what>` on a task PR → reissued fence → next attempt (may pass
`max_attempts`). PR-92: `revise-prep` (trusted) finds the task, or, on a unit's acceptance PR, the unit's last task and
the unit's branch; `revise` (the planner, the reviewer's tool, a token that reads, main's method files laid over the branch
before anything runs, outside the cycle's concurrency group) reissues the fence and hands it over as a bundle;
`revise-publish` (main's code) accepts only a change to that task's fence, commits it under "Tnn: fence reissued for
human revision (attempt N)" with N counted from the branch (on a unit, with the task's row opened again, after checking
the acceptance PR is still open), pushes and starts the build; a push that fails, because the branch moved meanwhile,
is said on the PR. Main's method files laid over the branch include `CLAUDE.local.md` and `.mcp.json` (removed). The revision is read from the task branch as well (the commit "Tnn: fence reissued
for human revision (attempt N)"), and every resume path passes `revision` on, so an attempt parked
by a usage limit resumes as the revision it is.

## 3. Workflows (`.github/workflows/`)

| File | Triggers | Jobs | Does |
|---|---|---|---|
| `devos-cycle.yml` | dispatch only (form: task, attempt, review_only, effort, fast, revision, reuse_review, go, cursor_account, claude_account) | `resolve`, `work`, `review`, `publish`, `report`, `wait-and-resume`, `notify-supervisor` | one task attempt, end to end (§2): no AI call in a job with a write token (PR-90, PR-101); `notify-supervisor` (`actions: write` only) starts the supervisor when a run the cycle itself started fails, as such a run wakes no `workflow_run` (PR-95); `report` links the repository to the DEV_OS registry and sends the events `publish` noted (PR-61); a run with every task PASS, or a link run (`task=link`, which starts no task), runs `report` only, to ask for the link (PR-65); once the link is approved, a link run's `report` also sends the project's plan (PR-66) |
| `devos-work.yml` | called by `devos-cycle` only (`workflow_call`) | `work` | the untrusted half of an attempt (PR-90): the builder and the project's checks, with a read-only token and only the secrets the caller passes (the builder tool's `KEY_1`, `KEY_2`, `ALT_1`, `ALT_2` and `MEDIA_KEY`); its output is one artifact for `review` and `publish` |
| `devos-review.yml` | called by `devos-cycle` only (`workflow_call`) | `review` | the review of an attempt (PR-101), at the builder's trust level: a token that reads, no OIDC token, only the reviewer tools' keys the caller passes (`KEY_*` the deep reviewer's tool, `LKEY_*` the light reviewer's); main's `publish-verify.mjs` verifies the bundle and builds the review tree under main's method files (PR-108: the prompt and its template, the config, the runner, the role kits and the CLI's own rules are main's; a method fix's own are in `.devos/branch-method/`), `review-mode.mjs` plans it, `install-agent.sh` installs the reviewer's CLI and `plan-agent.sh reviewer` runs it with its shell. No AI runs when the bundle is rejected, the builder did not finish, or the review is kept. Its output is one artifact for `publish`, `devos-Tnn-aN-review`: the review file and fences, the reviewed tree (PR-102), the usage records and the run in the agent output contract, scrubbed of its keys |
| `devos-intake.yml` | issue labelled `devos:request` / `devos:method`; comments `/devos intake`, `/devos go`, `/devos revise`, `/devos accept`, `/devos fence`; dispatch (resume) | `intake-ack`, `intake-refuse`, `intake-resolve`, `intake` (the planner, `devos-intake-planner.yml`), `intake-publish`, `intake-wait`, `go`, `revise-prep`, `revise-resolve`, `revise` (the planner, `devos-intake-planner.yml`), `revise-publish`, `accept` (PR-92), `fence-prep`, `fence-resolve`, `fence` (the planner), `fence-publish` (PR-120) | plans requests and method fixes on the reviewer agent (`plan-agent.sh`, PR-53); holds and resumes plans across limits; releases held runs; revisions; the owner's acceptance of a stopped task (PR-87). E86b (PR-107): `intake-resolve` and `revise-resolve` name, from main's code, the planner's tool and its secrets (`tools.mjs secrets --as planner`); the planner's job is called with only those secrets, and its publish job also runs when no planner could be named, to say so |
| `devos-intake-planner.yml` | called by `devos-intake` only (`workflow_call`) | `intake`, `revise`, `fence` (each runs only its `stage`) | the planners (E86b, PR-107), the untrusted half of intake, revise and fence (PR-92, PR-120): the project's reviewer agent with a read-only token and only the secrets the caller passes (the planner tool's `KEY_1`, `KEY_2`, `ALT_1`, `ALT_2`); it checks that main's config still names the tool whose keys it holds. Inputs `stage`, `tool`, `issue` and `resume` (intake), `task`, `branch` and `unit` (revise), `task` and `branch` (fence); outputs `base_sha`, `resume`, `not_before`. Its output is the plan's or the fence's artifact for its publish job |
| `devos-second-opinion.yml` | called by `devos-supervisor` and `devos-doctor` only (`workflow_call`) | `opinion` | the second opinion (E87b, PR-110), at the builder's trust level: the project's reviewer agent, whatever its tool, with a token that reads and only the secrets the caller passes (the reviewer tool's `KEY_1`, `KEY_2`, `ALT_1`, `ALT_2`); it checks that main's config still names the tool whose keys it holds. It reads main's files (the doctor: the pull request's head, under main's method files) and the caller's facts in `.devos/<stage>/`, and runs `plan-agent.sh supervisor` or `plan-agent.sh doctor` with the tool's planner command line and kit, at the reviewer's effort (`agents.mjs effort --kind supervisor|doctor`). Inputs `stage`, `tool`, `facts` (the caller's artifact) and `sha` (the doctor's head). Its output is one artifact, `<facts>-opinion`: the run in the agent output contract, scrubbed of its keys |
| `devos-advance.yml` | PR closed (merged, `task/`, `intake/`, `devos/accept-`, `devos/fence-` (PR-120) or `devos/unit-`, not auto-merged; or `devos/connect`, the link answer) | `advance`, `link` | `advance` dispatches the next task, or restarts the task a method fix unblocked, and never a task merged with its row open (PR-87); after your merge of a unit's acceptance PR it starts the next unit, and a task PR merged into a unit reads that unit's progress (PR-91); `link` (with `DEVOS_REPORTING` on, not paused) dispatches a `devos-cycle` link run (`task=link`) when no `devos-cycle` run is queued or going, so its `report` job asks for the link (PR-65) ; `link` then starts `devos-state` with `wait_minutes=15`, which waits for the approval (PR-75) |
| `devos-doctor.yml` | ci finished; `/devos doctor`; push to main; dispatch (PR) | `gates`, `doctor`, `opinion` (`devos-second-opinion.yml`), `report` | the gate doctor (§2): `doctor` collects the facts and applies the rules, `opinion` asks the reviewer agent when none explains a failure on this repository's own pull request (E87b, PR-110), `report` posts the comment and `devos/gate` |
| `devos-state.yml` | twice a day (03:41 and 15:41 UTC); dispatch (`wait_minutes`, 0 to 30) | `state` | with `DEVOS_REPORTING` on, `DEVOS_STATE` not `off` and not paused: asks the DEV_OS registry for the link (`report.mjs link --wait`, waiting for a pending link's approval when started with minutes), then sends the task history (`history`, PR-66); its own concurrency group, so it never holds a task (PR-75) |
| `devos-resume.yml` | every 2 hours; dispatch | `resume` | backstop for parked runs and plans; re-checks the setup issue |
| `devos-setup.yml` | push to main; `/devos setup`; dispatch | `setup` | the setup check and issue (PR-27) |
| `devos-deploy.yml` | push to main; dispatch (production/preview) | `which`, `deploy` | production order (§2) |
| `ci.yml` | push to main; dispatch | `checks` | the same checks on main (PRs are checked by the cycle, PR-25); it sets up the stack's toolchain first (PR-48) |
| `devos-wait.yml` | dispatch only (from the waiting jobs) | `wait` | long usage-limit waits: sleeps as long as one job may, starts itself again, resumes the planning or task at the reset (PR-31) |
| `devos-supervisor.yml` | any `devos-cycle`, `devos-intake`, `devos-deploy`, `devos-resume`, `devos-wait`, `devos-advance` or `ci` run finishing; every 30 minutes (:11, :41); `/devos approve <id>` / `/devos reject <id>` on the supervisor issue; dispatch (dry run; `after_run`: from the cycle's `notify-supervisor` job, PR-95) | `supervise`, `opinion` (`devos-second-opinion.yml`), `act` | finds stopped or stalled work, fixes what is safe, turns the rest into approvals (`supervisor.mjs`, §4): `supervise` scans, `opinion` asks the reviewer agent what no rule explains (E87b, PR-110), `act` acts and reports |

GitHub rules the design depends on: pushes and merges made with the built-in `GITHUB_TOKEN` start no
workflows (except `workflow_dispatch`), so the runner dispatches explicitly; `GITHUB_TOKEN` can never
push a change to `.github/workflows/` (method fixes need `DEVOS_PAT` with Workflows); a scheduled
workflow may start late.

## 4. Runner scripts (`scripts/devos/`)

| Script | Role |
|---|---|
| `lib.mjs` | shared: config (with the model variables applied, PR-63), PHASES parsing (`nextOpenTask`, `taskAfter`, method rows), globs, outputs, `.devos/*.env` |
| `config.mjs` | builds `devos.config.json` from `devos/engine.defaults.json` and `devos/project.json`; `--write`, `--check`, `--print`; PR-39 |
| `agents.mjs` | resolves the builder pool id, the reviewer model, each agent's `fallback_models` (`builder_fallbacks`, `reviewer_fallbacks`, PR-64) and `next --after` (not used by the cycle since PR-53), `agents.fallback_builder` under the `devos:fallback-builder` label (PR-76) from `devos.config.json` `agents`; `effort --kind light|deep|gate|method|intake|revise|supervisor|doctor` gives the effort, tool and model of a run of the reviewer agent, and every command refuses agents that lack a choice (PR-99); `tools` lists the tools the agents use, so the cycle installs only those CLIs (PR-41, PR-42, PR-45); E87 (PR-109): every command refuses a role given to a tool that cannot fill it (its `can`, `tools.mjs` `ROLE_NEEDS`), naming what it lacks |
| `role-env.mjs` | installs a role kit for a tool in the other role and restores the tool's own config (PR-42): `swap <tool> <role>` moves aside and installs the files the tool's `kits.<role>` names in `devos/agents/<tool>.json` (PR-106); `devos/roles/cursor-blueprint/` is the kit `devos init` gives Cursor while it writes the blueprint (PR-44); `cursor-planner` is Cursor's kit for a planning run (PR-53); the kits `codex-builder`, `codex-reviewer`, `gemini-builder` and `gemini-reviewer` give Codex its `AGENTS.md` and Gemini its `GEMINI.md` for the run (PR-45) |
| `next-task.mjs` | which task and attempt; refuses out-of-order product tasks; `--unit-phases` reads the product rows' progress from the open unit's branch (PR-91), and a row you revised there (`REVISE aN`) as attempt N of a revision (PR-92) |
| `unit.mjs` | units of acceptance (PR-91): `open` (the open unit, its PHASES and acceptance PR, through `gh`; `refresh` when the PR's report gives a verdict the unit no longer has, after a revision, PR-92), `place` (main or the unit's branch for this task, or `accept`, or `waiting`), `report` (the acceptance PR's completion report, no AI call) |
| `accept.mjs` | `/devos accept`: the owner's acceptance of a stopped task as the next attempt's record, and its row ticked; refuses a ticked task or one after an open task (PR-87); emits `next_fence` when the next task has no fence there, and `--next-fence` only answers that, for `/devos fence` (PR-120) |
| `heavy.mjs` | heavy-run notice or hold (`DEVOS_HEAVY`) |
| `builder-model.mjs` | the builder model id from the pool item's model and the effort the fence (or the builder's fixed effort) names, checked against `agent models`: the Fast id at the same effort when the normal one is not listed (PR-86); no effort, or no listed id, stops the run (PR-99) |
| `modules.mjs` | starts every needed module (`supabase.mjs`, `r2.mjs`, `firebase.mjs`); `plannedModules()` |
| `supabase.mjs` · `r2.mjs` · `firebase.mjs` | each module's local service, env file and checks (PR-17, PR-26) |
| `accounts.sh` · `limit-check.mjs` | account order, credential export, limit detection, for Cursor, Claude Code, Codex and Gemini (PR-29, PR-45); the order of model and account slots (`devos_slots`), a model the account cannot use (`devos_unavailable`, `limit-check.mjs --unavailable`), and a run that ends limited after an unusable model (`devos_settle`) (PR-64); the tool's names (`devos_tool`: its command, key names and how it takes its prompt, from `tools.mjs shell`), its accounts in order (`devos_accounts`) and the one credential set for an account (`devos_use`), all from `devos/agents/<tool>.json` (PR-106). E86b (PR-107): a job's keys arrive generic, `DEVOS_KEY_1`, `DEVOS_KEY_2`, `DEVOS_ALT_1` and `DEVOS_ALT_2` (the caller chose them by the secrets' names); `devos_tool` makes them the tool's account slots and clears them; which builder exits restart once in place (`devos_restart`: 125, 126, and 137 or 143 for a signal from inside the run) (PR-71); a temporary server error, read from the CLI's own error (`devos_server_error`, `limit-check.mjs --server`: an HTTP 5xx, a dropped connection, an error marked retriable), runs the same agent again in place up to three times, after 30, 60 and 120 seconds (`devos_server_wait`), in every builder, review and planning run (PR-87); E87 (PR-109): a tool that writes the agent output contract itself (parser `contract`) is limited when its contract says `limited: true` |
| `plan-agent.sh` | one run of the project's reviewer agent: the review (stage `reviewer`, `DEVOS_AGENT_MODE` light or deep, with the reviewer kit `devos/roles/cursor-reviewer/` for Cursor, PR-101), or a planning run (an intake plan, a method-fix diagnosis, a revision, and since E87b the supervisor's and the doctor's second opinions, stages `supervisor` and `doctor`), on the project's reviewer agent, the one the developer chose: Claude Code answers through its JSON schema; Cursor, Codex and Gemini get the prompt with an answer section, in `.devos/<stage>-answer-prompt.md` (PR-103: never over the prompt it is made from), and write the answer to `.devos/<stage>-answer.json`. Every tool's run lands in `.devos/<stage>.json` in the agent output contract (`agent-result.mjs`, PR-101), its answer as `structured_output`, and `.devos/<stage>-run.env` records the exit code, account and model, with the same tool's other account, then the reviewer's next model, on a limit (PR-64). Cursor runs with the planner kit `devos/roles/cursor-planner/` (PR-53). Its command line is the tool's `run.reviewer` or `run.planner` (`tools.mjs args`, PR-106): the prompt on standard input for a tool with `"stdin": true`, else one argument that names the file (PR-71). The review job passes the attempt's builder model as `DEVOS_BUILT_MODEL`, for the prompt alone; `DEVOS_BUILDER_MODEL` stays the developer's variable (PR-103). It names the effort as the progress line does, and prints one progress line a minute while the agent runs (`progress.sh watch`, stopped again until it has ended, PR-106): the review file's size for a review (`DEVOS_PROGRESS_FILE`, which the review job names), whether the answer is written for a plan, else `running` (PR-104) E93 (PR-115): every run goes through `agent-watchdog.sh`, which stops it after 15 minutes with no output, no file change and no CPU (`devos-stuck:`, exit 126), or at its stage's budget (a review 90 minutes, a second opinion 20, a plan or a revision 75; exit 124); the stop is a notice in the log, and the minute line names the run's last action. |
| `run-agent.sh` | the builder's run, for every tool (PR-106): its command line `run.builder` (`tools.mjs args`), its role kit, its setup, its accounts with the usage-limit switch, then the models given after the prompt file (PR-64), the watchdog, and `.devos/builder-run.env` (`code`, `used`, `accounts`, `model`, `outcome`) for the step (PR-45); the prompt on standard input or one argument that names its file, as the tool takes it, and a run stopped by a signal restarts once (PR-71). With `DEVOS_ONE_RUN=1` (the fix turn, PR-121) it runs only the given model on the account `DEVOS_ONE_ACCOUNT`, with no restart in place, no retry on a server error, and no limit file (a limit ends it, nothing is parked); `DEVOS_RUN_BASE` moves its files away from the builder's. Reviews and plans run through `plan-agent.sh` |
| `agent-cli.mjs` | the Codex and Gemini output in the runner's result shape (`normalize`) (PR-45); their command lines are in the registry since PR-106 |
| `tools.mjs` | the registry of agent tools (PR-106): one file per tool, `devos/agents/<id>.json` (schema `devos/schemas/agent.schema.json`), with its install, its command line per role (`run.builder`, `run.reviewer`, `run.planner`, with `{model}`, `{effort}`, `{turns}`, `{schema}`, `{last}`, `{prompt}`), its effort (`flag`, `model` or `none`, and the levels a flag takes, PR-99), its output format (`parser`), how it answers a plan (`schema` or `file`) and takes its prompt (`stdin`), its key names, its setup, its role kits and its local sign-in check. `ids`, `check` (every file against its rules), `args`, `shell`, `setup`, `install`, `get`, `missing-key` (the error a run without the tool's key stops with), `of` (the tool a command belongs to), `slots` (every tool's account slots) and `secrets --tool T --as R` (E86b, PR-107: the job outputs `R_key` and `R_alt`, the names of the secrets the tool reads, for the callers). It reads the `devos/agents/` beside its own `scripts/` folder, main's in a trusted job, and prints names, never a value. The runners read it, so none names a tool. E87b (PR-110): the supervisor's and the doctor's second opinions run through `plan-agent.sh` too, on any tool, and so does the local loop (`loop.mjs`). E87 (PR-109): `can` says what a tool can do (`headless`, `edit`, `shell`) and `ROLE_NEEDS` what each role needs (the builder and the reviewer all three, a planner `headless` and `edit`); a project adds its own tool by adding its file (parser `contract`, install `none`, secret `DEVOS_AGENT_KEY`; §10 *A new agent tool*), and `devos agents check <id>` checks one before a run |
| `guard-surfaces.mjs` | who may change what, per role |
| `sync-main.sh` | merges main into a branch before a push (PR-14); no workflow calls it since PR-92 (the cycle's publish job merges with `publish-verify.mjs sync`, PR-90, and `/devos accept` pushes only its two files); `.gitattributes` merges the append-only journal and the usage records (`docs/usage/*.jsonl`) by union, a conflict in `docs/USAGE.md` alone is resolved by counting it again (PR-52), and any other conflict first pushes the run's work to `rescue/<branch>-<run id>` so it is never lost |
| `intake-request.mjs` | the request a planning run works from (PR-92): the issue as it stood at the event, the trusted answers before it (every page of the thread; the runner's own comments never count), your triggering comment; refuses an issue no owner, member or collaborator opened, and a resume of a pull request or of an issue without `devos:request` or `devos:method`; and where the plan goes (`mode`, `base`), read again by `intake-publish` |
| `publish-verify.mjs` | the publish job's git (PR-90), in a repository it creates, with no system or global git configuration, hooks off and no fsmonitor; `DEVOS_GIT_TOKEN` authenticates through an environment header. `verify` checks the work job's bundle against main's rules (one ref; descent from the branch on GitHub; no link, submodule or file over 50 MiB; no method file in a product task; nothing in `docs/fences/`, `docs/reviews/` or `docs/PHASES.md`; the builder's surface, with the fence's media allowed) and lays main's method files over the verified tree; `state` holds the builder's outcome to main's limits; `checks` reads the work job's results against main's required checks, with publish's own `guards` result (PR-94); `guards` runs main's guards on the verified tree and main's secret rules on this run's change before any push, and rejects a secret (PR-94); `take-review` keeps an issued fence's change only with a higher `Fence version` and lists each fence in `.devos/fence-changes.txt` (PR-94); `usage` keeps well-formed usage records; `review-tree` writes the review's tree under main's method files, with a method fix's own in `.devos/branch-method/` (PR-108), and `.devos/diff.patch`, the branch against main, and on attempt N > 1 `.devos/diff-since-a<N-1>.patch`, what changed since the branch's `Tnn a<N-1>: review` commit, on the files the branch changes against main now or did then (PR-105); `take-review`, `commit`, `sync` (a main that moved, PR-25; `docs/USAGE.md` counted again, PR-52) and `push`, which tries a GitHub server error again, 3 times (`DEVOS_PUSH_RETRY_WAIT`, PR-104); `plan` checks a planning run's bundle against main's intake or revise surface (PR-92) |
| `scrub.mjs` | removes the values of the named secrets, and their base64, from an agent's text before it is published (PR-90) |
| `install-agent.sh` | one agent tool's CLI at its pin (`pins.mjs`), for the builder, the reviewer and the planner, as the tool's `install` says (`tools.mjs install`, PR-106): an npm package, or a package checked by its SHA-256 (Cursor's) (PR-93, PR-101); E87 (PR-109): or `none`, a command already on the runner (a project's own tool), which it only checks |
| `agent-result.mjs` | the agent output contract (PR-101): one JSON object per run of the builder, the reviewer or the planner, with `agent` (the tool), an optional `provider` and `model` apart, its exit code, final text, token counts, structured answer, permission denials, `limited` and `not_before`; each tool's own output is read where the agent ran, and any other agent's as plain text or as its own contract object |
| `agent-watchdog.sh` | runs the builder's CLI, whatever the tool (PR-106), in 72-minute time slices with two checks: a lost connection with no progress for 10 minutes (`devos-stall:`, exit 125) and no activity at all for `builder.idle_stop_minutes` — no change in the tree, no CLI output (the builder runs with `--output-format stream-json`, Claude Code's with `--verbose` too, one line per message and tool call, so both show their last action, PR-89) and no CPU use by the run's processes (`devos-stuck:` naming the last action, exit 126) are restarted once, then parked (stall) or halted (stuck); a slice that ends while files are still changing (exit 124) is committed and the same attempt continues in a fresh run, up to `builder.max_time_slices` (`builder-status.mjs` → `continue`). The agent's environment never holds a GitHub token, nor any stored key: only the one credential `accounts.sh` exported for the account in use (PR-90); the account slots it clears are every tool's (`tools.mjs slots`), and it runs nothing when it cannot read them (PR-106); also the generic names a job's keys arrive under, `DEVOS_KEY_N` and `DEVOS_ALT_N` (PR-107). With `DEVOS_USAGE_STAGE` set, each run ends with its line in the usage record (`usage.mjs`, PR-52). `DEVOS_STDIN` names the file the CLI reads on standard input; a signal to the watchdog ends the CLI's whole session first, what the CLI left running ends with it, and a run first ends what the last one left in its session, recorded in `<stdout-file>.agent-pid`, when its watchdog was killed outright (PR-71). Every minute (`DEVOS_REPORT_EVERY`, 60 seconds) and at the end it prints the run's progress line, whatever the tool (`progress.sh line`, PR-104) E93 (PR-115): it also runs every review, plan and second opinion (`plan-agent.sh`); its wait ends as soon as the CLI does, and a shell with no `setsid` runs the CLI in its own process. |
| `progress.sh` | one progress line for an agent run, in the run's log (PR-104): `<stage> · <tool> <model> · effort <label> · <minutes> min · <what>`. `line` prints it, `label` gives the effort as it shows it (`builder-model.mjs` `effortLabel`: an effort the model's name carries is `xhigh, from the model name`), and `watch` prints one every `DEVOS_PROGRESS_EVERY` seconds (60) until it is stopped, with the review file's size (`review`), whether the answer file is written (`answer`) or `running`. The watchdog prints the builder's line; `plan-agent.sh` runs `watch` beside its agent, for the review, the plans and the second opinions (E87b). Nothing is posted: no job where an agent runs holds a token that could post (D-E18), so the progress comment of earlier versions is gone |
| `gh-retry.sh` | main's stand-in for `gh` (PR-104): `bash scripts/devos/gh-retry.sh install` puts it first on the PATH of publish (`devos-cycle`) and advance (`devos-advance`) for their later steps. It runs the real `gh`, and on an HTTP 5xx or a dropped connection tries again after 10, 30 and 60 seconds (`DEVOS_GH_RETRY_WAIT`), never on a 4xx or any other error; `gh pr create` first asks whether the try that failed made the pull request. Standard input is kept for the next try only when `gh` reads it |
| `supervisor.mjs` · `devos-supervisor.yml` | the supervisor: after every Dev OS workflow, every 30 minutes and on `/devos approve <id>` / `/devos reject <id>` (on the issue labelled `devos:supervisor`), it closes finished requests (an open `devos:request` or `devos:method` issue whose plan PR `intake/issue-N` is merged and every task row that PR added to `docs/PHASES.md` is ticked PASS on main: a comment, then closed as completed), and it finds what has stopped (a failed cycle run — from the run's event, and on every scan the latest finished cycle run, because runs dispatched with the built-in token fire no event — a failed `ci` on main — re-run when an outside service such as Google Fonts caused it — or a failed production deploy, which it re-runs only when an outside service (network, Google Fonts) failed it and the site was not deployed, and otherwise only reports, a halted or overdue parked task, a rescue branch, nothing running while a task waits, and a cycle run GitHub stopped at its time limit: it ends `cancelled`, with GitHub's note on the job that it exceeded the maximum execution time, read with the workflow's own token and `checks: read` (or, when the note cannot be read, a `cycle` job that ran its whole `timeout-minutes`; a cancelled `wait-and-resume` never counts), and is dispatched again, review-only when the builder's work was pushed, while a run someone cancelled is left alone; the counts per cause read every page of the supervisor issue, PR-70; a cycle run stopped by a GitHub server error, `HTTP 5xx`, after publish's retries: its failed jobs are re-run and the review is kept; a failed `ci` on main that stops at install for a missing lockfile: reported with the steps, with no re-run and no AI, PR-104; `supervisor.mjs classify --run <id> [--workflow ci|devos-deploy]` shows how the rules read a past run), explains it with fixed rules (the project's reviewer agent, whatever its tool, with the prompt `devos/prompts/supervisor.md`, only when none fits, on its model, PR-53; at most `supervisor.max_ai_per_day`; E87b, PR-110: in its own job, `devos-second-opinion.yml`), fixes what is safe (re-run, resume, continue from the branch, recover a rescue branch, start the next task — also while main's checks are red, when no task or cycle runs and nothing waits for the owner, since a task is how main gets fixed, PR-100; at most `supervisor.max_auto_per_key` times per cause, then `devos:needs-you`), and turns the rest into a proposal to approve or setup steps. PR-94: its reads and reports use the built-in token; `DEVOS_PAT` (as `OWNER_TOKEN`) is only in the two steps that act. The second opinion runs in its own job, with a token that only reads and only the reviewer tool's keys, in a copy of main with the facts; its answer comes back in the agent output contract, scrubbed (`scrub.mjs`) of that job's keys, and `act` reads it as data (`--opinion`): plain text, never HTML. A method-fix issue, a change request, a revision or a continuation the second opinion chooses is a proposal whose exact text the report shows, done only on `/devos approve <id>`. Only the workflow's own comments (`supervisor.bot_login`, `github-actions[bot]`) are its history, each by its last marker, and on a task's pull request only a bot's or the owners', members' and collaborators' comments count. PR-95: a run titled without its task ("devos next") takes it from its artifacts; the evidence is the failed steps' log (`gh run view --log-failed`) up to its last error, or the reason no log could be read; and the second opinion's text is shown only in one fenced block under "The reviewer agent's reading of the logs (<tool> <model>; unverified…)", so no link, image or mention renders from it. One comment per incident on the "Dev OS: supervisor" issue — the oldest open one; the act reports on the one the scan found or made (`--issue`), and a later one is closed with a line that names it (PR-100) — posted once (a reported key that was not acted on is never reported again; a halt the owner answered with `/devos revise` is skipped) with the built-in token, so its comments start no workflow; skipped or cancelled runs do not wake it (PR-36). Never merges, pushes to main or handles a secret value; off with `DEVOS_SUPERVISOR=off`. `supervisor.mjs classify --run <id>` shows how the rules read a past run E93 (PR-115): a review that ended with no review of its attempt (a stuck or over-budget reviewer, a time limit) runs again once per attempt, then waits for you (`devos:needs-you`); the idle rule waits while `devos-intake` plans or revises; a red `main` whose checks need scripts `package.json` lacks is reported with no second opinion. |
| `rescue.sh` | the supervisor's recovery of a rescue branch: merges the task branch and main into it (journal by union), pushes it to the task branch without force, deletes the rescue branch; a real conflict stops with nothing pushed |
| `remedies.mjs` | PR-122: the fixed menu of what you can do when a run stops and needs you: `accept`, `revise`, `fence`, `approve`, `setup`, `rerun`, `request`, `manual`, each one line of text and one ready command. The supervisor, the doctor, `verdict.mjs` and the cycle's stop comments end with **Cause** and one to three of them, the recommended one first, never none (`render`; the cycle's shell steps call `remedies.mjs render`). The second opinions answer menu ids only (`options`), never `approve` or `manual`, and their words never become a command |
| `builder-status.mjs` | ok / continue (next time slice, or the next stage of a staged fence) / quota park (usage limit or `devos-stall:`) / switch to `agents.fallback_builder` (PR-76) / halt after the build |
| `run-checks.mjs` | module checks, then guards, typecheck, lint, test, build, e2e → `.devos/ci-results.json`; a Node stack runs its `package.json` scripts with its own package manager (`package-manager.mjs`, PR-112), any other toolchain runs `stack.commands` once its manifest exists, after `install` (PR-48); `--install-only` runs just the install, before the builder. Every check, the Supabase CLI's included, has a time limit (`check_timeout_minutes`, 30) within a budget for all of them (`checks_budget_minutes`, 60): a check that passes it is stopped with everything it started and recorded as `timeout`, with its log, and a check left when the budget is used up is not started. A check gets no input, and what it leaves running is ended when it ends. Playwright's browser install for `e2e` has 10 minutes and its log `e2e-install.log`. Ctrl-C ends the running checks too, and nothing is written (PR-70) |
| `checks-status.sh` | posts `devos/checks`; in the cycle, from `publish`, its description starting `work:` (PR-90) |
| `vercel-deploy.sh` | git-less prebuilt upload, prints only a real URL; `devos-deploy` only, as the cycle makes no preview (PR-90); the Vercel CLI `DEVOS_VERCEL_BIN` names (`devos-deploy`: the one locked in `devos/tools/vercel`, PR-95), else its pinned version (PR-93) |
| `pins.mjs` | the exact version of each tool a workflow installs, from `tool_versions` in the `devos.config.json` beside its own copy (main's, in a trusted job): an npm spec for each agent tool installed from npm (the registry, PR-106), firebase-tools, the Vercel CLI, the Supabase CLI (`DEVOS_SUPABASE_CLI_VERSION` first when it is set, PR-123), the package managers (pnpm, Yarn 1, bun, and corepack for Yarn 2+, PR-112), and each checked package (Cursor's) with its SHA-256; it fails on `latest`, a range or a missing pin (PR-93) |
| `package-manager.mjs` | PR-112: the project's package manager, npm, pnpm, yarn or bun: `stack.package_manager` in `devos.config.json` (written by `devos init`, `devos adopt` and `devos upgrade`), else its lockfile, then `package.json` `packageManager`, then npm, which ships with Node; `DEVOS_PACKAGE_MANAGER` comes first, written by `setup` from main's checkout, so the trusted jobs install and run what main names. `setup` installs it at its pin (the project's own exact `packageManager` version, else `tool_versions`; Yarn 2+ through Corepack; npm is Node's own); `command install` (`npm ci`, `pnpm install --frozen-lockfile`, `yarn install --immutable` or `--frozen-lockfile`, `bun install --frozen-lockfile`), `command run <script>` and `command exec <bin>` print the line `ci.yml`, `devos-work.yml` and `devos-deploy.yml` run; `run-checks.mjs`, `screens.mjs`, `probe.mjs`, `readiness.mjs`, `loop.mjs` and `unit.mjs` use the same |
| `screens.mjs` · `probe.mjs` | motion evidence for the visual check: settled screenshot, filmstrip, reduced-motion screenshot and layout shift in `.devos/screens/motion.json` (PR-35), the two screenshots at 2× (`screenshot_scale`, PR-87), with each capture's console errors, failed requests and axe result (PR-51); the local build is served by `stack.preview` (`next start` when it is empty); strict reachability probe |
| `screens.test.mjs` | self-test of that capture (the fence `- Screens:` line, frame pick, filmstrip, layout shift, console errors, failed requests, axe) |
| `ui-evidence.mjs` | for a UI fence, turns the captures into the required checks `ui-evidence` and `a11y` in `.devos/ci-results.json`: missing evidence is a failed check (PR-51) |
| `readiness.mjs` | for the launch task (a `- Launch:` line naming the main pages, or `none`), the required check `readiness`: headers, the full audit of the project's own package manager (its waivers as `guards.audit_waivers`, PR-113), axe and page speed (largest contentful paint ≤ 2.5 s, layout shift ≤ 0.1) on those pages; the owner's `Readiness waiver: <check> — <reason>` in `docs/DECISIONS.md` excepts a check; `.devos/readiness.md` gives the ASVS level (1, or 2 with personal data or payments) for the review (`docs/method/READINESS.md`, PR-88) |
| `regression.mjs` | for a bug fix (a `- Regression:` line naming the command that runs only the new test, and the test files), the required check `regression`: the command passes on the fixed tree and fails on the base with only the named tests and the changed dependency manifests and lockfiles written in. Both runs are in temporary git worktrees outside the repository, with the installed dependency folders linked in, removed on every exit; a snapshot of the tree before and after (HEAD, its tree, the index, `git status`, every tracked or untracked file's type, mode and SHA-256) must be equal, or the check is red. `- Regression: none — <reason>` adds no check; the reviewer judges the reason (PR-118) |
| `review-mode.mjs` | light or deep review, model (the chosen reviewer's first, PR-53; its `fallback_models` come from `agents.mjs`, PR-64), effort (the developer's light, gate or reviewer effort, raised one step on a retry only when `agents.raise_on_retry` is true, PR-99), turns, critical paths (`deep_paths` and `human_gate_paths`, PR-72, and a changed file that imports a package of `human_gate_imports`, PR-73); a unit's task you revised is reviewed deep (PR-92) E93 (PR-115): a builder that halted (`STATUS: HALT`) and changed nothing but its report gets a light review, whatever the row. |
| `fix-turn.mjs` | PR-121: the runner's one fix turn, the same for every tool, in the work job's Builder step after the builder's run. When the run finished the last stage (exit 0, report `STATUS: DONE`, not review-only) and `scripts/guards/run-all.mjs` is red, it gives the same tool, model and account one more run (`run-agent.sh` with `DEVOS_ONE_RUN=1`, 15 minutes, usage stage `builder-fix`) with the failing lines (40 at most), then runs the guards again. It needs 20 of the step's 80 minutes. Outcome: `not eligible`, `not needed`, `stopped` (budget, time, a limit, a server error: none is retried), `fixed`, `still red` or `halted`, in `.devos/fix-turn.json`, the evidence's `## Fix turn` and a run note; never a decision input. Exactly once: nothing loops. `DEVOS_FIX_TURN=runner` on the step makes Cursor's stop hook step aside there |
| `evidence.mjs` | `.devos/evidence.md`, the reviewer's evidence pack (with `## Fix turn`, PR-121) |
| `render-prompt.mjs` | fills `devos/prompts/*.md` |
| `fence-check.mjs` | a fence's machine-read parts, the same for every agent (PR-58): the first heading names the task; the builder line (`Effort` low, medium, high or xhigh; `Fast` yes or no); the `- Layers:` line in the skills vocabulary (not for a method fix); the `- Paths:` line (relative globs, none that allows every file or names a path the builder may never change); a Done when and a Do NOT section; `- Stages: N` (2 to 4) with its `### Stage` blocks in order; at most 12 Done-when items and 12 Paths entries per stage. The blueprint, the reviewer, intake, the method-fix plan and revise run it on every fence they write; the builder runs it before its first edit and HALTs on a finding; `devos init` repairs T01 until it passes; `guard:fences` runs it on the task's fence. `inScope` is the rule `guard:scope` applies |
| `skills.mjs` | the skills of a task (PR-55, PR-56): `layers` reads the fence's `- Layers:` line (a UI fence without one has design, frontend, accessibility and motion; a method fix none) and adds the gates' layers (the security gate: a backend, api, database or reliability layer, risk 3 or a gate; the test gate: a frontend, architecture, backend, api, database or reliability layer, PR-57), `select` gives a role the files of those layers for the project's stack and modules (required and recommended files, and a conditional file when a topic the fence touches, a module or a deep task calls for it; the builder's and the reviewer's prompt list them: each **required** file is read whole, a skill's `DEVOS-NOTES.md` first, and every other file is listed with what it covers, to open only when the change touches that, PR-105; a topic comes from the fence's own words, never from its code, paths, file names, header lines, `Do NOT` section or a line that says "do not", and `select --json` marks each file `whole` or `listed`), `select --json` prints the selection record, `list` shows every skill with the project's own (`local.json`), and `index` writes `devos/skills/INDEX.md` from `manifest.json` (`--check` for `guard:skills`) |
| `verdict.mjs` | validates the review, applies PR-08 and the gates, records PHASES, picks the action. It reads any tool's output (its last JSON object: Claude Code's result, Cursor's last stream event, Codex's and Gemini's normalised object) and `.devos/reviewer-run.env` (the tool and its exit code, written by the reviewer step): a run that exited 0 with a finished result never counts as a limit, and a tool with no structured answer has its verdict read from the complete review file (PR-54). A PASS that changes a path of `reviewer.human_gate_paths` stops at the human gate, as a schema change does; the branch's paths are read as they are, a rename by both of its paths, and when the diff cannot be read, the gate holds (PR-72) |
| `limits.mjs` | limit patterns (read on the last 4000 characters of each output only, PR-54), reset parsing, `earliestNotBefore`, run cost for every tool |
| `usage.mjs` | the usage record (PR-52): `record` adds one line per agent run to `.devos/usage/pending.jsonl` (stage, task, tool, model, input, output, cache-read and cache-write tokens, the tool's own cost, seconds); `flush` moves the lines to `docs/usage/<task>.jsonl` in the runner's commit; `report --write` rebuilds `docs/USAGE.md`, the totals by model, stage and task, priced from the tool's own cost or `devos/prices.json`; `notice --task X --attempt N` prints one line, what the attempt's runs used (stage, tool, model, minutes, tokens, and the cost where it is known), which publish's step *What this attempt used* posts as the run's notice beside the verdict's (PR-105). Every builder run is recorded by `agent-watchdog.sh` (`DEVOS_USAGE_STAGE`), every reviewer, intake and revise run right after its call; the gate doctor's and the supervisor's runs go on their run summary only (`--summary`). A record never fails a run |
| `media.mjs` · `media-providers/` | generated media (PR-80): makes the items of `docs/design/media.json` still to make, through the plan's provider (`media-providers/xai.mjs` first). The budget is the authorization: `--budget`, else `DEVOS_MEDIA_BUDGET`, else 0; at 0 it only lists each item's estimate and calls nothing, and above 0 it makes items in plan order while their estimates fit. The key, `DEVOS_MEDIA_<PROVIDER>_KEY`, is read from the environment only and never printed. Each file is written through `.part`, checked by its signature and moved into place, and its row records the model, date, terms, cost (`reported` or `price list`) and `prompt_sha`: a made item is kept, a changed request makes it again, a started video's `request_id` is resumed by the next run. 429, 5xx and network errors are tried 3 times; a refusal records `last_error` and the run goes on. Each made item adds a line to `docs/usage/media.jsonl` (stage `media`); the run's report is `.devos/media-report.md`, and `.devos/media-files.txt` lists the files it changed for the runner's commit. `--fence docs/fences/Tnn.md` makes only the items the fence's `- Media:` line names (PR-81), and nothing for a fence that names none. An image the developer owns (source `own`, PR-82) is placed first, as a copy of its `from` in `docs/design/own/`, checked by its signature: free, with no provider or key, at any budget, and kept while its file matches. `devos media` runs it on the developer's computer and asks before it pays |
| `doctor.mjs` | the gate doctor's facts, rules and comment; on a unit's acceptance PR, Vercel's own preview of the branch and the deployment checks (Vercel deploying main from Git, a variable Production and Preview share; names only, PR-91) |
| `setup-check.mjs` · `setup-issue.mjs` | settings by name; the setup issue and resumptions (PR-27). An item applies only to what the project uses: a module it chose at `devos init` (`chosen:`, from `devos/answers.json`) or a fence names, a tool an agent runs on (PR-53) |
| `report.mjs` | the DEV_OS registry link and the step events (PR-61, the registry's event contract v1). `note` (in the cycle's `publish` job, PR-90) appends one event to `.devos/journal.jsonl` at each moment: `build` started and its end (pass, waiting on a usage limit, fail; a time slice that continues ends nothing), `checks`, `review` started and its end, `verdict` (pass, fail, waiting), `gate` (skipped before an automatic merge, waiting at a human gate or a halt) and `merge`; `note --failed` ends a step a runner failure left open as `fail`. The `report` job (with `devos-state`'s `state` job, PR-75, the only jobs with `id-token: write`; neither runs an agent) downloads the journal, asks the registry to link the repository with GitHub's OIDC identity of the workflow (`link`: the registry's owner approves it once and the answer names the project's key; until then the events wait and are not sent), then sends each unsent event once, in order (`flush`). The job runs only when `DEVOS_REPORTING` is `on`, the developer's own answer at `devos init` (PR-62); in a run with every task PASS, or a link run (`task=link`), it runs alone, asks for the link and has nothing to send (PR-65). `history` (in a link run, PR-66): once the link is approved, one event for each task of `docs/PHASES.md` (`verdict pass` for a finished task, dated by its review's commit; `intake pass` for a task to do, dated by the plan's commit), as the run `import-<the plan's commit>`, at most 50 stored in any 61 seconds for 5 minutes, the OIDC token renewed every 4 minutes; only to a project that accepted the contract's version 2 or later; git gives only paths and dates. No key or token is stored; nothing here reads a secret, code, a diff or a prompt; every command exits 0, so reporting never blocks a run. PR-74: each call to GitHub or the registry has 20 seconds; the OIDC token is asked up to 3 times, 2 then 5 seconds apart, and a message names why none came (`permission`, `timeout`, `network`, `HTTP <status>`, `no token`); `flush` stops at the first event the registry does not answer; events not sent stay in the run's evidence (`devos-<task>-a<attempt>`), and re-running the report job sends them. PR-75: `link --wait <minutes>` (0 to 30) asks again every minute while the link is pending, until it is approved or declined or the minutes pass. |
| `loop.mjs` | the same cycle on your machine, with your own sign-in to each CLI: the fence's pool builder and the row's reviewer (PR-53), whatever their tools, with their registry command lines and role kits (E87b, PR-110: `tools.mjs`; on Windows an `.exe` runs directly and a `.cmd` shim through `cmd.exe`, each argument escaped for it); the reviewer's run is read into the agent output contract for `verdict.mjs`; it sets `TASK` and `DEVOS_SCOPE_BASE` (the local base branch) for the guards (PR-58) |

## 5. Guards (`scripts/guards/`, run by `run-all.mjs` as the `guards` check)

`secrets` (no credential or project ref in any file; a finding names the file, line and rule, never the line's text, PR-94) · `phases` (ledger structure; PM rows risk 3
with a gate) · `naming` · `design` (tokens, no raw colours, logical properties) · `i18n` (identical
catalogues) · `boundary` (no visitor data outside declared zones) · `literals` (no hard-coded contact
or locale) · `data` (migrations, RLS, grants, server-only secret key, synthetic seed, pgTAP) ·
`services` (R2 and Firebase rules) · `manual` (this file names every part of DEV_OS's automation; a project's own workflows are its own, PR-69) · `config` (the generated configuration is current) · `design-spec` (every open UI fence has a design specification whose states match its `- Screens:` line and whose criteria are rows of `docs/design/UI_ACCEPTANCE.md`, PR-50) · `skills` (every skill in `devos/skills/` is listed in its manifest, pinned to a full commit, licensed for its use with its licence and notices beside it, and unchanged, PR-51; mapped to its layers, stacks and roles, with a trust review that says it runs no code and fetches nothing, and `INDEX.md` current, PR-55; every read's priority and condition valid, its topics in the manifest's vocabulary, and an entry's notes written by DEV_OS, PR-56, PR-57) · `fences` (the fence of the task this run builds passes `fence-check.mjs`; N/A without `TASK`, PR-58) · `imports` (code outside a feature module of `structure.modules` imports it only through its public entry: JavaScript and TypeScript with `structure.aliases` and tsconfig.json or jsconfig.json `paths`, Python, Go and Dart; files in `structure.exempt`, the tests, may reach inside; a module folder that exists has its public entry; N/A while no module is declared, PR-58) · `scope` (the task branch against `origin/<base>`, read as it is: no quoted names, and both paths of a rename (PR-72), plus the working tree, changes only the fence's `- Paths:`, its report, `docs/SESSION_CONTEXT.md`, `docs/DEVELOPMENT_JOURNAL.md` and a lockfile beside a listed manifest; paths no builder may change and `docs/PHASES.md` are left to the surface guard and the runner; N/A without `TASK` or a Paths line, PR-58; the files of the media the fence's `- Media:` line names are the runner's, PR-81; a file an earlier version of the fence allowed and the branch changed before the fence was reissued stays allowed, named in its note, PR-119) · `media` (with generated media chosen at setup, `docs/design/media.json` plans every image, video and voice item with its kind, use, file, prompt or text, and its provenance once generated; an image the developer owns is an item with the source `own` and its `from` in `docs/design/own/`, and without generated media the plan lists only those, with the provider `none` (PR-82); `docs/DESIGN_SYSTEM.md` names the visual ambition of `devos/answers.json`; N/A for a project that chose neither, PR-79) · `deps` (the dependency gate, Node first, PR-85: in a task run, every package a `package.json` gains is named on the fence's `- Dependencies:` line, a manifest the task creates holding the stack's packages; when a manifest or a lockfile changed, the audit of the project's own package manager (`npm audit`, `pnpm audit`, `yarn audit`, `yarn npm audit --all --recursive` for Yarn 2+, `bun audit`, PR-112) finds no high or critical advisory, each one's JSON read into the same list, a waiver being an entry of `guards.audit_waivers` in `devos/project.json` (the advisory's id, `GHSA-…`, with the owner's recorded `decision`), and a manager's own ignore setting such as pnpm's `pnpm.auditConfig` still applying, PR-113; an added package under a copyleft licence is a warning in its note; N/A without `TASK` or for another toolchain; with `DEVOS_GUARDS_NO_AUDIT=1`, publish's own run, the audit is left to the work job's, PR-94).

**Source folders (PR-73).** The code guards read the folders of `guards.source_roots` (default `src`), and the route checks each one's `app/`. `devos adopt` adds a project's own top-level code folders as `guards.source_roots_extra`.

**Audit waivers (PR-113).** `guards.audit_waivers` in `devos/project.json` is the owner's list of the advisories the dependency gate and the readiness audit leave out, for every package manager: each entry is `{ "id": "GHSA-…", "decision": "<the owner's recorded decision>" }`, and one without a decision waives nothing. Only the owner changes `devos/`, so no agent can waive an advisory.

**The baseline (PR-68).** In a project DEV_OS was added to, `devos/baseline.json` holds the findings of `naming`,
`design`, `i18n`, `literals` and `imports` on the code that existed then. `run-all.mjs` passes a finding it holds (the
same guard, file, rule and line text, up to its count) with the note `N known (baseline)`, and fails every other
finding, so new or changed code must pass. `--no-baseline` shows every finding. `--write-baseline` writes the file
once (it refuses when the file exists), and `--shrink-baseline` removes what is fixed and adds nothing. `secrets`,
`boundary`, `data`, `services` and the method's own guards are never baselined. A product builder never changes
`devos/`. A project started with `devos init` has no baseline.

**DEV_OS beside a project's own files (PR-69).** When DEV_OS is added to an existing project:
- **Merged:** `.gitignore` and `.gitattributes` keep the project's lines, and DEV_OS's missing ones go at the end; in `.gitignore`, only DEV_OS's own lines, never the toolchain's (PR-73).
- **The project's CI workflow** stays at `.github/workflows/ci.yml`, and DEV_OS's `ci.yml` goes to
  `.github/workflows/devos-ci.yml`. A project workflow also named `ci` becomes `ci (project)`.
- **The lock** (`devos/engine.lock.json`) records the file under its engine path with `at`, the place it lives.
  `devos upgrade` reads and writes it there.
- **`CLAUDE.md` and `AGENTS.md`** keep the project's text first. DEV_OS's rules follow between
  `<!-- devos:start` and `<!-- devos:end -->`.
- **Other engine files** that exist and differ stop the adoption until the developer moves them.
- **What DEV_OS plans (PR-111)** is asked first, before any AI tool runs, and kept with the brief and in `devos/answers.json` as `adopted.plan`. `request-only` (preselected): `docs/PHASES.md` has `T01` only, the brief's open work is listed in `docs/SCOPE.md` under `## Open, not planned`, and each later task comes from a change request; the documents check refuses any other task. `open`: `T01`, then the phases of the brief's open work. A project in production (the survey's stage, then the confirmed brief's) is always `request-only`. `--plan request-only|open` answers it.
- **A project DEV_OS handed over (PR-83)** keeps its plan, `devos/project.json` with the cycle's agents, the settings written at setup and the developer's answers; `docs/method/` is the engine's again, with the project's PR-01. The tasks ticked as built are accepted as attempt 0, and the cycle resumes from the first open task (PR-84).
- **`guard:manual`** checks DEV_OS's workflows only: those the lock lists, by their engine name, and every
  `devos-*.yml`.

## 6. Prompts, schemas, rules

`devos/prompts/`: `builder.md`, `reviewer.md`, `intake.md`, `method.md`, `revise.md`, `fence.md` (PR-120), `doctor.md`, `supervisor.md`,
`blueprint.md` (`devos init`'s blueprint: the `/devos-new-project` flow, headless).
`devos/schemas/`: verdict, intake (also revise and method), doctor and supervisor (with `options`, menu ids only, PR-122), and agent (a tool of the registry, `devos/agents/<id>.json`, PR-106).
`docs/method/DESIGN_METHOD.md`: the UI/UX gate — the design contract, the lifecycle, the design specification, the acceptance gate and the resource catalogue (PR-50); the evidence checks, automated failures and design findings, and the design skills (PR-51); the reference library, the developer's references (`docs/design/REFERENCES.md`, screenshots in `docs/design/references/`), a direction of the project's own and a redesign by change request (PR-59); images and PDFs at full quality, named for what they hold (PR-60); the visual ambition and the media plan, `docs/design/media.json` (§8, PR-79), its generation within a budget (PR-80), and the images the developer owns, in `docs/design/own/` (PR-82).
`devos/skills/`: the pinned skills the agents read, `README.md` (how a task gets its skills), `INDEX.md` (the discovery reference: layers, who reads what and when, licences and trust; generated) and `manifest.json` (the layers and topics vocabularies; source, commit, licence, obligations, layers, stacks, modules, trust, audit notes, reads with their priority and condition, and hash of each; `local.json` for a project's own) (PR-51, PR-55, PR-56, PR-57).

`.gitattributes` merges `docs/DEVELOPMENT_JOURNAL.md` by union.

Every fence carries a header line `- Layers: <layer> · <layer>` naming the layers it touches; `skills.mjs` gives the builder and the reviewer the skills of those layers (PR-55). A fence may add `- Topics: <topic> · <topic>` for a topic its own words do not name (its code, paths, file names, header lines and what it forbids never name one, PR-105); a server-side layer or a deep task always adds the security layer (the security gate, PR-56), and a code layer the testing layer (the test gate, PR-57).
Every fence also carries `- Paths: \`<glob>\` · …`, every file and folder the task may change; `guard:scope` holds the task to it, and `fence-check.mjs` checks the fence before a builder runs it (PR-58). A task never deletes the product's `README.md`: `guard:scope` fails it when the task's base has one and the tree does not (PR-77). A reissued fence never makes the branch's own work outside it: a file an earlier version of the fence allowed, and the branch changed before the reissue, stays allowed, that exact file and no other the earlier glob named (PR-119). `guard:scope` reads the fence's versions only up to the branch as it was on GitHub before the run (publish's `DEVOS_SCOPE_TRUSTED`, the work job's `REMOTE_HEAD`), never the bundle's own commits; with neither, as in the local loop, it keeps nothing.
A UI fence carries a header line `- Screens: \`<name> <path>[ click|hover|focus <selector>]\` · …` naming every page, state and interaction to capture. `screens.mjs` reads that line; without it, `devos.config.json` `screens.pages` is used.

| Surface | Files |
|---|---|
| Builder | rules in `.cursor/rules/` (`70-supabase`, `71-r2` and `72-firebase` for the modules) |
| | skills in `.cursor/skills/`: `devos-execute-fence`, `devos-task-report` (the report format, PR-10), `devos-compose-ui`; every prompt that names one gives its path, so every tool reads it (PR-116) |
| | hooks in `.cursor/hooks.json` and `.cursor/hooks/` (shell policy; guards on stop, except in the work job, where `DEVOS_FIX_TURN=runner` gives every tool the runner's fix turn instead, PR-121) |
| | CLI permissions in `.cursor/cli.json` |
| | MCP: `.cursor/mcp.example.json` in the IDE. In runs, Context7 for every tool (PR-47): `devos/ci/mcp.ci.json` for Cursor (builder and reviewer), `devos/ci/mcp.claude.json` for Claude Code, Codex's `mcp_servers` setting, and `devos/roles/gemini/settings.json` for Gemini |
| Reviewer | rules in `CLAUDE.md`; permissions in `.claude/settings.json` (reviews and fences only) |
| | interactive Claude Code commands in `.claude/commands/`: `/devos-review`, `/devos-new-project`, `/devos-method` |
| | helper agents in `.claude/agents/` (read-only, they report and the reviewer decides): `fence-auditor` (every fence written), `design-inspector` (UI captures), `security-auditor` (deep reviews); skill `.claude/skills/devos-fence-writing` (size rules and staging, PR-38). The reviewer, intake and revise runs may use them (`Task`, `Agent`, `Skill` tools) |
| Issue forms | `.github/ISSUE_TEMPLATE/`: `devos-request.yml` ("Dev OS change request"), `devos-method-fix.yml` ("Dev OS method fix") |

## 7. State the runner keeps

- **Ledger:** `docs/PHASES.md` (Done and Verdict written only by `verdict.mjs`), reviews in
  `docs/reviews/`, fences in `docs/fences/`, reports in `docs/reports/`, requests in `docs/requests/`.
- **Usage record** (PR-52): `docs/usage/<task>.jsonl`, one line per agent run (`blueprint.jsonl` for the blueprint
  rounds, `intake-<issue>.jsonl` for planning), and `docs/USAGE.md`, the totals; the runner writes both. The prices are
  yours: `devos/prices.json`, US dollars per million tokens per model.
- **Commit statuses:** `devos/verdict` (the review's result), `devos/checks` (the runner's checks),
  `devos/gate` (the doctor: ready for your merge or not).
- **Labels:** `devos`, `risk-1..3`, `devos:acceptance` (a unit's acceptance PR, PR-91), `devos:auto-merged`, `devos:human-gate`, `devos:halted`,
  `devos:quota-wait`, `devos:fallback-builder` (PR-76), `devos:setup-wait`, `devos:needs-you`, `devos:method`, `devos:intake`,
  `devos:request`, `devos:setup`, `devos:notices` (issue #1: run notices; the builder's progress is in the run's log, PR-104),
  `devos:supervisor` (the supervisor's issue).
- **Branches:** `task/Tnn` (one per task), `devos/unit-Tnn` (a unit, named after its last task, PR-91), `intake/issue-N` (plans), `rescue/task/Tnn-<run id>` (the
  work of a run whose push conflicted; the supervisor recovers it with `rescue.sh`).
- **Comment markers** (HTML comments the runner reads back): `devos-resume` (park and resume),
  `devos-intake-resume`, `devos-held` / `devos-held-done` (PR-20), `devos-doctor`, `devos-setup`,
  `devos-setup-wait`, `devos-setup-missing`, `devos-setup-resumed`, `devos-supervisor` (one per
  incident: key, action, done, AI used, pending proposal), and the builder commit tag
  "(time slice k)" that tells the next run which slice it is.
- **Run scratch** (`.devos/`, never committed, kept as the run's artifact, PR-67: its PNG screenshots in an artifact of their own, `<artifact>-screens`, for `DEVOS_SCREENS_RETENTION_DAYS` days; its `*.env` files never uploaded; no artifact keeps an agent's raw output, its streams or its logs, PR-93): prompts, agent output,
  `ci-results.json`, `logs/`, `evidence.md`, `screens/` (`motion.json` plus settled, filmstrip and reduced-motion PNGs), `*.env` (module services), `limits/`,
  `accounts.md`, `usage/` (usage lines not yet committed), `setup.md`, `setup-result.json`, `supervisor/` (facts, incidents, the AI diagnosis), `fence-changes.txt` (the fences a review
  wrote, with their Fence version, PR-94), `journal.jsonl`, `report-state.json` and
  `link.json` (the registry events, their run and sequence, and the link's answer, PR-61).

## 8. Settings

- **Secrets** (names only; the full list with steps is `devos/setup.json`; no workflow ever
  receives them all at once; checks get presence flags, PR-32, PR-33): `CURSOR_API_KEY`(`_2`),
  `CLAUDE_CODE_OAUTH_TOKEN`(`_2`) or `ANTHROPIC_API_KEY`(`_2`), `DEVOS_PAT`, `VERCEL_TOKEN`,
  `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `SUPABASE_*` + `DEVOS_BACKUP_PASSPHRASE`, `R2_*`, `FIREBASE_*`
  (each applies only while its module is active), `DEVOS_MEDIA_XAI_KEY` (optional, with generated media from xAI:
  only the "Generated media" step of `devos-cycle` receives it, and it is used only when `DEVOS_MEDIA_BUDGET` is
  above 0, PR-81).
  A project with `deploy.bypass` false has no Vercel Protection Bypass for Automation secret, and the setup check does
  not advise one (setup item `vercel-bypass`, condition `bypass:true`, PR-98).
- **Vercel Production environment** (names only; `devos-setup` checks them through the Vercel API):
  `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (every environment),
  `SUPABASE_SECRET_KEY` (Sensitive). The production address the deploy's smoke test probes is a repository variable,
  `DEVOS_PRODUCTION_URL` (below), not a Vercel one (PR-97).
- **Repository variables** (GitHub → Settings → Secrets and variables → Actions → **Variables**).
  A variable that is not set takes its default; changes apply from the next run. `devos init` and `devos adopt` set each switch below with its value, so it shows on this page; a variable already set keeps its value (PR-74).

  | Variable | Values (default **bold**) | What it does | More |
  |---|---|---|---|
  | `DEVOS_PAUSED` | true · **false** | true stops every `devos-*` workflow (`ci.yml` still checks main) | §9 |
  | `DEVOS_VERCEL` | true · **unset** | production deploys on Vercel (the cycle's preview per attempt ended with PR-90) | `devos/setup.json` `vercel-var` |
  | `DEVOS_SUPABASE` | true · **unset** | deploy step: database backup, then migrations | `devos/setup.json` `supabase-var` |
  | `DEVOS_R2` | true · **unset** | deploy step: storage preflight | `devos/setup.json` `r2-var` |
  | `DEVOS_FIREBASE` | true · **unset** | deploy step: Firestore rules, then seed | `devos/setup.json` `firebase-var` |
  | `DEVOS_SUPABASE_CLI_VERSION` | an exact version, 2.99.0 or newer · **not set** (the engine's pin, 2.120.0) | the Supabase CLI `ci` and the cycle's work job install from npm; `latest` is refused. `devos-deploy` runs only the version locked in `devos/tools/supabase`, and stops before anything moves when this asks for another | PR-33, PR-123 |
  | `DEVOS_NODE_VERSION` | a Node version (22, 24) · **26 (not set)** | the Node that `ci`, the cycle's work job and `devos-deploy` run the project's own code on: for a project with a package that does not run on 26 yet. Every other job stays on 26 | PR-123 |
  | `DEVOS_HEAVY` | **notify** · hold | heavy runs are announced; hold also waits for `/devos go` | PR-20 |
  | `DEVOS_CURSOR_ACCOUNT` | **1** · 2 | the Cursor account (builder) a run starts with | PR-29 |
  | `DEVOS_CLAUDE_ACCOUNT` | **1** · 2 | the Claude account (review, planning, revision) a run starts with | PR-29 |
  | `DEVOS_CODEX_ACCOUNT` | **1** · 2 | the Codex account a run starts with (secrets `OPENAI_API_KEY`, `OPENAI_API_KEY_2`) | PR-45 |
  | `DEVOS_GEMINI_ACCOUNT` | **1** · 2 | the Gemini account a run starts with (secrets `GEMINI_API_KEY`, `GEMINI_API_KEY_2`) | PR-45 |
  | `DEVOS_SUPERVISOR` | **on** · off | off stops the supervisor only (the cycle keeps running) | §4 |
  | `DEVOS_ACCOUNT_SWITCH` | **auto** · off | auto: at a usage limit the run continues on the other account; off: only the chosen one (shared by every agent tool) | PR-29 |
  | `DEVOS_REVIEWER_MODEL` | a model id · **the chosen model** | the reviewer's model, same tool (deep reviews, planning, revisions); unset: `agents.reviewer`. `devos init` sets it to the model chosen there; delete it to use the configured model (PR-74). | PR-63 |
  | `DEVOS_REVIEWER_LIGHT_MODEL` | a model id · **the chosen model** | the light reviewer's model, same tool as the reviewer when the project has no light reviewer; unset: `agents.reviewer_light`. `devos init` sets it to the model chosen there; delete it to use the configured model (PR-74). | PR-63 |
  | `DEVOS_BUILDER_MODEL` | a model id · **the chosen model** | the default builder's model, same tool; a fence that names another pool builder keeps that builder's model. `devos init` sets it to the model chosen there; delete it to use the configured model (PR-74). | PR-63 |
  | `DEVOS_SCREENS_RETENTION_DAYS` | days · **3 (not set)** | how long GitHub keeps a cycle run's screenshots (the artifact `devos-<task>-a<attempt>-screens`); the rest of the run's evidence and `ci-evidence` keep the repository's own retention | PR-67 |
  | `DEVOS_REPORTING` | on · **off (not set)** | on: the `report` job links the project to the DEV_OS registry and sends its events; `devos init` sets it only when the developer answers yes; off or not set, nothing is sent | PR-61, PR-62 |
  | `DEVOS_STATE` | **on** · off | with `DEVOS_REPORTING` on, `devos-state` sends the project's state twice a day (03:41 and 15:41 UTC); off stops it; `devos init` and `devos adopt` set it to on when the developer links the project | PR-75 |
  | `DEVOS_MEDIA_BUDGET` | US dollars · **0 (not set)** | the most one cycle run may spend on the media its fence names (`- Media:`); 0 lists each item's estimate and generates nothing; setup never sets it | PR-80, PR-81 |
  | `DEVOS_PRODUCTION_URL` | an `https://` address, no trailing slash · **not set** | the address the deploy's smoke test probes when `deploy.probe` is `production`; else `deploy.production_url_fallback`. Needed only then, with no fallback (setup item `production-url`, kind `address`); setup never sets it | PR-40, PR-97 |

  Accounts, in practice: nothing set = both accounts on, starting with 1 · only account 2 =
  `DEVOS_CURSOR_ACCOUNT`/`DEVOS_CLAUDE_ACCOUNT` = 2 and `DEVOS_ACCOUNT_SWITCH` = off · for a single
  run, the `cursor_account` / `claude_account` choices in devos-cycle's run form. A second account
  exists only if its `_2` secret is set; `devos init` and the guided page offer it as an optional key.

  Models, in practice: `devos.config.json` `agents` is the configured record; a model variable changes the
  next run without a commit, and removing it goes back to the configured model. Several models per role
  (PR-64): an agent in `devos/project.json` `agents` may list `fallback_models`, up to 4 model ids of its own
  tool. A run tries its model on each account, then the next model; a limit moves on, a model the account cannot
  use is skipped at once, and the run waits for the earliest reset only when no model can run. A model variable
  replaces the first model, and the configured model becomes its next one (PR-76). `devos models` shows the
  three roles and sets or removes the variables (`devos models set <reviewer|light|builder> <model>`,
  `devos models reset <role>`). The id is checked as a model id only; the tool reports a model it cannot
  run when the run starts. Another tool (PR-86): `devos models tool <role> <tool> <model>`, or the guided page's
  Another tool, opens a pull request on `devos/models-<role>` that moves the role in `devos/project.json` `agents`
  and the generated config, once the repository has the new tool's key by name and the role's model variable is
  unset. Its next models go with the old tool, a builder's `fast` stays only on Cursor, and the agent keeps its
  id. It asks each effort the new tool takes and chooses none (`--effort`, `--gate-effort`, `--light-effort`, or one
  question each; PR-100). A run never changes a tool on its own (PR-64).

  Effort (PR-78, PR-99): every effort is the developer's choice; the engine has none. A builder's
  `agents.pool[].effort` is `fence` (the reviewer's choice for each task, written in the fence's builder line) or a
  fixed `low`, `medium`, `high` or `xhigh` with, for Cursor, `fast: true` if chosen. Then every fence for that
  builder says exactly that, and `fence-check.mjs` refuses another. A Cursor model id that names its effort
  (`grok-4.7-xhigh-fast`) needs none and runs as it is, and `builder-model.mjs` reports the effort from the id. When
  the account lists no id at the fence's effort and speed, it runs the Fast id at the same effort (PR-86); when it
  lists neither, or the fence names no effort, the run stops and says what to choose (PR-99). The blueprint agent of
  `devos init` and the brief writer of `devos adopt` run at the effort the developer chose for them (Claude Code
  `--effort`, `max` too; Codex `model_reasoning_effort`); Cursor's model id carries its own, and Gemini takes none.
  The reviewer agent's runs take `agents.reviewer.effort` (a deep review, a method fix, planning a request or a
  revision, the supervisor, the doctor), `agents.reviewer.gate_effort` (a gate) and the light effort
  (`agents.reviewer_light.effort`, or `agents.reviewer.light_effort` when the reviewer reviews light tasks itself);
  a Claude Code reviewer's may be `max`. A retry raises the effort one step up to `xhigh` only when
  `agents.raise_on_retry` is true, and `max` stays `max` (PR-86). A choice devos/project.json lacks stops the run
  and names the key; `devos upgrade` asks for each one once (PR-99).
- **`devos.config.json`:** generated — edit `devos/project.json`; engine defaults in `devos/engine.defaults.json`. `max_attempts`; `acceptance` (`unit`: `gate`, `phase` or `task`, PR-91); `builder` (the CLI and its time limits; no model or effort, PR-99); `reviewer`
  (`modes.light/deep` turns, `deep_paths`, `human_gate_paths` (PR-72: a project in production, filled by `devos adopt`), `human_gate_imports` (PR-73: packages whose import in a changed file stops at the gate, filled the same way), no model or effort, PR-99); `agents` (reviewer, reviewer_light, pool, policy, raise_on_retry, and the efforts of each, PR-99; `fallback_builder`, a pool builder of another tool than the default builder's, PR-76, which `devos init` and `devos adopt` ask when the builders use two tools, PR-111; without reviewer_light the reviewer reviews every task at its `light_effort`, PR-53; any of Cursor, Claude Code, Codex and Gemini may take either role (PR-45); a usage limit switches to the same tool's other account, then to the agent's next model in its `fallback_models` (up to 4 model ids of its own tool, PR-64), and with none left the attempt waits for the earliest reset: no other agent takes over, PR-53; `devos init` writes them from the developer's choices, and the setup items `cursor`, `claude`, `codex` and `gemini` apply only when an agent uses that tool, PR-44);
  `required_checks` / `optional_checks`; `stack` (the toolchain, its manifest and the commands of its checks, written by `devos init`, PR-48; `package_manager`, the Node project's own, PR-112; and `scaffold`, the recipe fence T01 follows, PR-49, with `scaffold.modules`, the stack's module convention, PR-58); `structure` (the product's feature modules: `modules`, each with its `dir` and `public` entries, `aliases` and `exempt`, written by the blueprint, PR-58); `screens` (`pages`, `filmstrip_ms`, `settle_max_ms`; a fence `- Screens:` line overrides `pages`); `surfaces` (builder, builder_method, reviewer, intake,
  revise); `resume` (inline wait, relay, back-off, `stall_wait_minutes`); `modules` (supabase, r2, firebase); `heavy`; `retry_build_on`; `check_timeout_minutes` and `checks_budget_minutes` (PR-70);
  `builder.max_time_slices` (4) and `builder.idle_stop_minutes` (30) for the watchdog; `registry` (`url`: the DEV_OS
  registry's address and the audience of the OIDC token, PR-61; it is used only when `DEVOS_REPORTING` is `on`, PR-62); `supervisor`
  (`model`, `max_auto_per_key`, `max_ai_per_day`, `idle_minutes`, `overdue_park_minutes`, issue title and label,
  `bot_login`: the account whose comments are its history, PR-94);
  `tool_versions` (the exact version of each tool the workflows install, read by `pins.mjs`; Cursor's as `version` and
  `sha256_linux_x64`, PR-93).
- **Commands** (owners, members, collaborators only): `/devos intake [resume]`, `/devos revise …`, `/devos accept [note]`,
  `/devos fence` (on a task PR: the fence of the task after it, PR-120),
  `/devos doctor`, `/devos go`, `/devos setup`, `/devos approve <id>`, `/devos reject <id>` (on the
  supervisor issue). A command works only when the comment **starts** with it; editing a comment
  does not run it.

## 9. When something goes wrong

| Symptom | What the automation does | What you do |
|---|---|---|
| Usage limit (any agent) | switches to the same tool's other account, then to the agent's next model (`fallback_models`, PR-64); a model the account cannot use is skipped at once; when no slot can run, parks (no other agent takes over, PR-53), waits (relayed by `devos-wait`) and resumes after the earliest reset | nothing; to resume at once, run `devos-resume` by hand |
| Missing secret, variable, Vercel value | the run does not start or the deploy stops; the setup issue lists it with steps | add it; the rest resumes |
| Review finds an outside cause | `setup_wait`: no retry spent; steps in the verdict | add it, comment `/devos setup` |
| A check fails on the code | the reviewer FAILs with a focus; the builder retries up to `max_attempts` | only at halt: `/devos revise`, `/devos accept` or a change request |
| A server error (a 5xx, a dropped connection, "retriable") | the same agent runs again in place, up to three times, after 30, 60 and 120 seconds; then the run goes on as before (PR-87) | nothing |
| You merged a stopped task by hand | it is not built again; the PR is told to use `/devos accept` (PR-87) | comment `/devos accept`, then merge its pull request |
| The next task has no fence (an acceptance, or a PASS that wrote none) | `/devos accept` has the reviewer write it; otherwise the work job stops on it and the supervisor reports it, never re-running it (PR-120) | comment `/devos fence` on the pull request of the task before it, then merge the PR that carries the fence |
| Review over its turn limit | the verdict is taken from the complete review file (PR-21) | nothing |
| Main moved during a run | merged in before push (the journal by union); a real conflict saves the work on `rescue/…` and the supervisor recovers it; re-checked before any merge (PR-14, PR-25) | nothing |
| The builder runs out of time while still working | the slice is committed and the same attempt continues in a fresh run (up to 4 slices) | nothing; watch issue #1 |
| The builder loses its connection or stops changing anything | restarted once; then parked (connection) or halted (stuck), and the supervisor re-dispatches within its limit | nothing, unless the supervisor asks |
| Any run stops and no rule above covers it | the supervisor asks the reviewer agent, whatever its tool, for a diagnosis (PR-110) and fixes or proposes | approve or reject on the supervisor issue |
| Google Fonts download fails the build | retried three times (PR-24) | nothing |
| Deploy fails (database paused, wrong key) | stops before the app moves, with the reason | fix the setting; a failed deploy re-runs when setup completes |
| The automation itself misbehaves | — | file a "Dev OS method fix" with the run link |
| A run shows "Action required: this workflow file may be malicious" | nothing runs until approved | check the last change to the workflow (usually a step given many secrets); if it is yours, approve once, then fix it with a method fix |
| `ci` or the cycle fails at "Supabase CLI", or the deploy stops on `DEVOS_SUPABASE_CLI_VERSION` | — (the version is pinned, so this needs a changed or wrong variable) | set the variable to an exact version npm has (2.99.0 or newer), or delete it; a deploy needs it deleted |
| The project's install, tests or build fail only since the workflows moved to Node 26 | — | set `DEVOS_NODE_VERSION` to 24 or 22 and re-run; update the package that fails, then delete the variable |
| Everything must stop | — | set `DEVOS_PAUSED` = true (every `devos-*` workflow stops) |

Every stop that needs you ends with **Cause** and **What you can do**: one to three choices from the fixed menu of
`remedies.mjs`, the recommended one first, never none (PR-122). The supervisor also posts them on the task's pull
request and labels it `devos:needs-you`.

## 10. Changing the automation

The normal path is a **method fix issue**, for a problem or an improvement: the reviewer diagnoses
from the logs (or designs the improvement with the recipes below), the builder agent builds, the reviewer reads
every line, you merge. Every method change, whoever makes it, must:

1. keep every invariant in §1 and fit every precedent, or amend one explicitly;
2. add a precedent row (`PRECEDENTS.md`, next id after the "Live maximum" line);
3. **update this manual** where the change lands (`guard:manual` checks the names);
4. prove itself: `node --check` on changed scripts, `node scripts/guards/run-all.mjs`, every changed
   workflow parsed as YAML, and a reproduction of what it fixes or adds.

Recipes:
- **A new stack module:** a script beside `r2.mjs` (isActive, start, cliPresent, env file); a
  `modules.<name>` entry in the config (detect, fence_hint, required_checks, env names); its checks in
  `run-checks.mjs`; its section in `evidence.mjs`; rules in `guard:services` or a new guard; a deploy
  step after the database and before the app; its settings in `devos/setup.json`; a builder rule
  `.cursor/rules/7x-<name>.mdc`; a section in `FULLSTACK_MODULE.md`; intake guidance.
- **A new check:** a package script plus its name in `required_checks` (product) or in a module
  (method). Red overrides PASS automatically.
- **A new guard:** `scripts/guards/<name>.mjs` returning `result(...)`, registered in `run-all.mjs`,
  listed in §5.
- **A new setting:** an item in `devos/setup.json` (method) or `docs/setup-items.json` (product). Its `kind` says
  where it lives and how it is checked: `secret` (presence), `variable` (a switch DEV_OS sets to its `value`),
  `address` (a variable you set to an `https://` address), `vercel` (the Vercel project's Production variables).
  `devos adopt` moves an older copy's own items into `docs/setup-items.json` (PR-97).
- **A new workflow or label:** listed in §3 or §7; anything a bot push should trigger must be
  dispatched explicitly.
- **A new agent tool (E87, PR-109):** one file, `devos/agents/<id>.json` (schema `devos/schemas/agent.schema.json`),
  and anything it runs under `devos/agents/<id>/`. Both are method files, so a product task cannot change them, and
  a review runs main's copy (PR-108).
  - `can`: what it can do: `headless` (runs from a prompt with no person there), `edit` (writes files), `shell` (runs
    commands). The builder and the reviewer need all three, a planner `headless` and `edit`.
  - `run.builder`, `run.reviewer`, `run.planner`: its arguments after `command`, with `{model}`, `{effort}`, `{turns}`,
    `{schema}`, `{last}` and `{prompt}`. `stdin: true` sends the prompt on standard input; false puts its file in
    `{prompt}`. `answer: schema` passes the answer's schema in `{schema}`; `file` asks for the answer in a file.
  - `parser`: the format it writes. `contract` means the tool writes the agent output contract itself, as one JSON
    object on standard output: `contract`, `type: "result"`, `agent`, `model`, `exit_code`, `is_error`, `result`,
    `structured_output` (the answer to `{schema}`), `usage` (`input_tokens`, `output_tokens`, `cache_read_tokens`,
    `cache_write_tokens`), `limited` and `not_before` (`agent-result.mjs`). So any CLI, a multi-provider CLI, a script
    that calls an API, or a custom agent fits with no engine change.
  - `install`: an npm package, a package checked by its SHA-256, or `none`, a command already on the runner (`node`,
    `python3`, `bash`).
  - `keys`: a project's own tool's secret is `DEVOS_AGENT_KEY` (its second account `DEVOS_AGENT_KEY_2`). Every AI
    job's caller names it beside the engine's tools' secrets, and no other name can reach a job (PR-107). `keys.cli` is
    the variable its command reads, such as `OPENROUTER_API_KEY`; `keys.env` names its two account slots. The setup
    check does not list it: set `DEVOS_AGENT_KEY` in the repository's secrets yourself.
  - `effort`: `flag` with its levels, `model` when the model's name carries it, or `none`. A multi-provider CLI takes
    the model as you write it (`provider/model`), and the role's `provider` names the service.
  - Then `devos agents check <id>` on your computer: the file against the registry's rules, the roles it can take,
    whether its command is here, whether the cycle passes its secret, and whether `devos.config.json` gives it a role
    it cannot fill. No AI runs.
  - Example: an agent that calls an OpenAI-compatible API is `command: "node"`, `install: { "kind": "none" }`,
    `parser: "contract"`, `answer: "schema"`, `stdin: true`, `run.planner: ["devos/agents/<id>/run.mjs", "--model",
    "{model}", "--schema", "{schema}"]`, and a `run.mjs` that reads the prompt from standard input, posts it with the
    key from `process.env[keys.cli]`, and prints the contract with the model's answer in `structured_output`. An API
    call alone cannot read the repository or run a command, so its `can` is `["headless"]`: it fills no role of the
    cycle. The second opinions run on the reviewer agent (PR-110), which needs all three.

## 11. A finished project, and the next one

**The end of a project.** After the last gate merge, `devos-advance` dispatches the cycle. `resolve`
reports "every task in docs/PHASES.md is ticked" and the cycle stops; with `DEVOS_REPORTING` on, its
`report` job asks for the link (PR-65). Nothing else runs until new rows exist: `devos-deploy` has
already shipped that merge, and `devos-resume` finds nothing parked.

Close-out is the human's commit:

- `docs/SESSION_CONTEXT.md` records the last verdict and the finished state. Normally the next
  task's first step records a verdict, and there is none.
- Open carry-forwards stay listed with their owners.

**More work later.** File a "Dev OS change request". Its intake PR adds the rows, and your merge
starts the cycle again.

**The next project.** Run `devos init <folder>`. It shows the contract and stops unless you type `accept`, asks
the project type, the stack and a provider for each module (PR-46), then only what it cannot infer, lists the
documents worth preparing, installs the method files (`devos install`), and runs the blueprint
(`devos/prompts/blueprint.md`, the `/devos-new-project` flow headless). It writes `.claude/settings.json` last, once
the documents and fence T01 exist: that file locks the reviewer to reviews and fences.

Keep the precedent rows: they are the rules the scripts implement and this manual cites. The new
project rewrites PR-01 for its environment, and its own rulings continue from the live maximum.
`guard:manual` fails the new repository if this manual is missing.

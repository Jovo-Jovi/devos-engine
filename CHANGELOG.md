# Changelog

The notable changes of each DEV_OS Engine release. Versions follow [Semantic Versioning](https://semver.org/).

## 1.15.2 — 2026-12-26

Run `git pull` in the engine folder, then `devos upgrade` in a project's folder. Your computer needs nothing new: the
engine still runs on Node.js 22 or newer.

- **The workflows run Node 26 (PR-123).** Node 22 stops getting fixes on 2027-04-30, and 26 is the long-term version
  now. If a package of your project does not run on it yet, set the repository variable `DEVOS_NODE_VERSION` to 24 or
  22: `ci`, the cycle's work job and the deploy then run your code on that one.
- **No action runs on Node 20 any more.** GitHub removed it from its runners in September. `astral-sh/setup-uv` (Python
  projects) moves to 10.4.2. The Supabase CLI now comes from npm at its pinned version, not through `supabase/setup-cli`,
  and the deploy installs it from a lockfile, like the Vercel CLI and firebase-tools.
- **If you set `DEVOS_SUPABASE_CLI_VERSION`:** it must be an exact version, 2.99.0 or newer. The deploy runs only the
  engine's locked version (2.120.0), and stops before anything moves while the variable asks for another: delete it.
- **Newer tools.** Vercel CLI 69.1.0 (the older one did not pick Node 26 by itself), firebase-tools 15.39.0, pnpm
  10.34.10, Bun 1.4.5 and Corepack 0.37.0. A project that sets its own `tool_versions` keeps them.

## 1.15.1 — 2026-12-24

Run `git pull` in the engine folder, then `devos upgrade` in a project's folder. Upgrade a project before you switch it
to one of the new models: the workflows' older Claude Code and Codex CLI do not know them.

- **The December models are offered.** Claude Opus 5.6 and Sonnet 5.6 (Claude Code and Cursor); GPT-6 to GPT-6.3 (Codex
  and Cursor); Gemini 4 Carbon, Neon and Hydrogen, and Gemini Helium (Gemini CLI and Cursor). `devos models check`
  suggests a newer model of your role's line, and nothing switches until you confirm.
- **The CLIs that run them.** The workflows install Claude Code 2.1.354, Codex CLI 0.177.4 and Gemini CLI 0.73.0. The
  first two are less than two weeks old at this release, a named exception to the engine's rule. A project that sets its
  own `tool_versions` keeps them.
- **Retired models are no longer offered.** Codex: `gpt-5-codex` and `gpt-5.1-codex` (shut down). Claude Code:
  `claude-sonnet-4-5` (retired). Gemini CLI: `gemini-4-argon`, `gemini-2.5-pro` and `gemini-2.5-flash` (Google answers
  them with another model), and `gemini-3.1-pro` is now `gemini-3.1-pro-preview`, its real name. A project already set to
  one of them is not changed: choose another with `devos models set`.
- **Gemini 4 on the Gemini CLI is not tested.** Google says that CLI is not tuned for Gemini 4. Try a small task first.
- **`node tools/models-refresh.mjs` names a model with no version**, such as `gemini-helium`, for the engine's maintainer.

## 1.15.0 — 2026-12-10

Run `git pull` in the engine folder, then `devos upgrade` in a project's folder.

- **Every stop that needs you names its cause and gives you choices (PR-122).** When a run stops and only you can move
  it on, the comment ends with **Cause** and **What you can do**: one to three choices, the recommended one first. They
  come from a fixed menu: `/devos accept`, `/devos revise`, `/devos fence`, `/devos approve`, `/devos setup`, run it
  again, a change request, or one step to do yourself. This covers the supervisor's reports, the gate doctor's comment,
  a halted or set-up verdict, and the cycle's comments when publish rejects the work or the builder or the runner fails.
  No report ends with "a person needs to look" any more. The supervisor also posts the choices on the task's pull
  request and labels it `devos:needs-you`.
- **A second opinion picks from the menu, and never writes a command.** The reviewer agent's second opinion, for the
  supervisor and the gate doctor, answers with menu choices only. Its own words stay in one fenced block, where nothing
  renders as a link or a mention.
- **A bug fix proves itself (PR-118).** A fence for a defect names its test on a `- Regression:` line. The runner runs
  that test on the fixed tree, where it must pass, and on the base with only the tests added, where it must fail. The
  required check `regression` passes only then.
- **One fix turn when the guards are red (PR-121).** When a builder run finished its last stage but the guards are red,
  the same tool, model and account get one more run of 15 minutes with the failing lines. It is the same for every
  tool, runs once and never retries. Its outcome is recorded, and the checks and the review follow as before.
- **A finished stage no longer reads like a time-out.** After a stage of a staged fence, the comment's headline says
  `stage 1 of 3 done`; after a used-up time slice, `time slice 2 of 4 used`.

## 1.14.6 — 2026-12-09

Run `git pull` in the engine folder, then `devos upgrade` in a project's folder.

- **`/devos fence` writes the fence again.** In 1.14.5 the command started, said the reviewer was writing the fence,
  then stopped: the jobs after its first one were skipped, because the `/devos accept` job it follows is skipped for
  that comment, and GitHub skips a job whose earlier jobs were skipped unless it says otherwise. They now say so. The
  `/devos accept` route was not affected.
- **A plan that never came is reported, and its branch removed.** When the planner leaves nothing, the publish job of
  an intake, a revision or a fence stopped before it could comment. It now tells the pull request or issue, and a
  `devos/fence-Tnn` branch it made is deleted again.
- **A project stopped by 1.14.5's `/devos fence`:** after `devos upgrade`, delete its leftover `devos/fence-Tnn` branch,
  then comment `/devos fence` again.

## 1.14.5 — 2026-12-08

Run `git pull` in the engine folder, then `devos upgrade` in a project's folder.

- **No task waits for a fence nobody will write (PR-120).** Only a PASS writes the next task's fence, so after
  `/devos accept` the next task had none, and the cycle stopped on it with no way forward, as learn-coptic's T07 did.
  `/devos accept` now has the project's reviewer agent write the next task's fence on the same branch when it is
  missing. On a task PR, open or merged, the new `/devos fence` does the same by hand: after a merge, the fence comes
  on a pull request of its own. Merging the PR that carries the fence starts the task.
- **A missing fence is reported with its remedy, never re-run.** The work job's error names `/devos fence`, and the
  supervisor reports it with the steps instead of re-running it twice as an environment failure.
- **A stuck project:** after `devos upgrade`, comment `/devos fence` on the pull request of the task before the one
  that has no fence.

## 1.14.4 — 2026-12-08

Run `git pull` in the engine folder, then `devos upgrade` in a project's folder.

- **A reissued fence no longer blocks the work the branch already did (PR-119).** When a review reissues a fence
  with a narrower `- Paths:` line, `guard:scope` still allows the files the branch had changed under the earlier
  version, and names them in its note. Only those exact files are kept, never the rest of an earlier glob. Before,
  every later attempt failed `guard:scope` and the task halted, as learn-coptic's T06 did. A branch already stuck
  this way passes again after `devos upgrade`.
- **Publish refuses a builder's commit that changes a fence, a review or the ledger, even when a later commit undoes
  it (PR-119).** Before, only the bundle's last tree was checked. `guard:scope` reads the fence's versions only from
  the branch as it was before the run.

## 1.14.3 — 2026-12-07

Run `git pull` in the engine folder, then `devos upgrade` in a project's folder.

- **Every agent tool finds DEV_OS's own role skills (PR-116).** The builder, reviewer and planner prompts give the
  file of each role skill they name, so Claude Code, Codex and Gemini read the UI composition, report and fence-size
  rules that only Cursor found before.
- **GitHub's own actions run at their Node 24 releases (PR-117).** setup-node 7.1.0, upload-artifact 7.0.2,
  download-artifact 8.0.2 and setup-go 7.1.0, each by commit, so GitHub no longer warns that they target Node 20.
  setup-node's automatic npm cache stays off (`package-manager-cache: false`): no workflow caches dependencies
  (PR-94). A downloaded artifact that does not match its recorded digest now fails its step instead of warning. A
  self-hosted runner needs version 2.327.1 or later; GitHub's hosted runners have it.

## 1.14.2 — 2026-12-01

Run `git pull` in the engine folder, then `devos upgrade` in a project's folder.

- **No agent run loops or waits until its job's time limit (PR-115).** Every review, plan, revision and second
  opinion now runs under the builder's watchdog. A run with no output, no file change and no CPU for 15 minutes is
  stopped, and so is one that has used its stage's budget (a review 90 minutes, a second opinion 20, a plan or a
  revision 75), below the job's limit. The stop is named in the log, and the minute line names the run's last action.
- **A review runs again once, not three times (PR-115).** A review that ended with no review of its attempt (a stuck
  or over-budget reviewer, a time limit) runs again once per attempt, then waits for you (`devos:needs-you`).
- **A builder halt gets a light review (PR-115).** When the builder halted and changed nothing but its report, the
  review is light: it reads the report and reissues the fence. The report's `STATUS: HALT` alone never makes a review
  light.
- **The supervisor waits for a plan (PR-115).** Its idle rule no longer starts the next task while a change request or
  a revision is being planned, and a red `main` whose checks need scripts `package.json` lacks is reported with no
  second opinion.
- **No prompt repeats a check without a limit (PR-115).** `fence-check.mjs` runs three times at most and the
  `fence-auditor` once; what is left is named, never chased. A planner that meets a question only you can answer asks
  it then, before reading on.

## 1.14.1 — 2026-12-01

Run `git pull` in the engine folder, then `devos upgrade` in a project's folder. A change request opened on 1.14.0 is
planned when you comment `/devos intake` on its issue.

- **Change requests, `/devos intake` and `/devos revise` run again (PR-114).** On 1.14.0 GitHub refused
  `devos-intake.yml` before any job ran (`Invalid workflow file`): its `revise` job, which calls the planners'
  workflow, granted less than that workflow's `intake` job asks for, and GitHub checks every job of a called workflow,
  even one that does not run. `revise` now grants the same four reads; the planners still only read.
- A test checks every call of a workflow, so a caller that grants too little fails the suite.

## 1.14.0 — 2026-11-30

Everything below, in one release after 1.13.18. Run `git pull` in the engine folder, then `devos upgrade` in a
project's folder; its pull request lists every file that changes.

- **Release candidates for test projects.** `devos upgrade --pre` takes a release candidate (`X.Y.Z-rc.N`, a GitHub
  prerelease). A plain `devos upgrade` and the project page refuse one, so a project for real work never takes it by
  accident, and a project on a candidate takes the release with a plain `devos upgrade`. Everywhere the engine
  compares versions, `1.14.0-rc.1` comes before `1.14.0-rc.2`, and both before `1.14.0`.
- `node tools/release-check.mjs` refuses a version that is neither a release nor a release candidate, and says when it
  checked a candidate.
- **Every agent run shows its progress (PR-104).** The builder of any tool, the reviewer, intake, revise and the
  supervisor's and doctor's second opinions each print one line a minute in the run's log: stage, tool and model, effort,
  minutes, and what the run has done (the files changed and the last action, or the review file's size). An effort a
  model's name carries is shown as such (`xhigh, from the model name`), no longer as "none".
- **A GitHub server error no longer stops a run (PR-104).** Publish and advance try an HTTP 5xx or a dropped connection
  again, 3 times, and so does publish's push; a 4xx is never tried again. When one still stops a cycle run, the
  supervisor re-runs its failed jobs, keeping the review, instead of calling it unknown.
- **A red main for a missing lockfile is explained (PR-104).** The supervisor reports the cause and the steps to fix it,
  with no re-run and no AI.
- The live progress comment, unused since the work job lost its write token (PR-90), is gone, with `builder-report.mjs`.
- **Cheaper reviews and builds (PR-105).** A task's skill topics come from what its fence says it is about, never from
  its code, paths, file names, header lines or what it forbids. The builder and the reviewer read only the **required**
  skill files whole; every other file is listed with what it covers, to open when the change touches that. On
  learn-coptic's T01, the deep review's reading drops from 43 files (531 KB) to 7 (37 KB), with 15 listed.
- **A later attempt's review starts from the last one (PR-105).** The review job gets `.devos/diff-since-a<N-1>.patch`,
  what changed since the last review, and the reviewer judges that review's FAIL lines and the attempt focus against
  it. A line that passed stays passed unless the diff touches what proved it. Every check still runs again.
- **Each run says what it used (PR-105).** Publish's last notice names each stage's tool, model, minutes and tokens for
  the attempt, and the cost where it is known.
- **One file per agent tool, one runner for every tool (PR-106).** Claude Code, Cursor, Codex and Gemini are each
  described by one file, `devos/agents/<id>.json`: install, command line per role, effort, output format, key names
  and role files. The builder of every tool now runs through the same runner and watchdog, and the work job's builder
  step lost its two per-tool loops (about 100 lines). Every tool calls exactly what it called before; a test records each command
  line, credential and install against the last version and fails on any difference.
- A builder run without its key now names the tool and both accounts' secrets for every tool, as Cursor's did.
- A review or planning run can no longer hang on its progress line. A stop that reached the line's watcher while it
  was starting could be lost, and the run then waited until the job's time limit.
- **Each AI job gets only its tool's keys, chosen by name (PR-107).** The planners (intake and revise) now run in their
  own workflow, `devos-intake-planner.yml`, which is handed only the planner tool's keys: before, their job named
  every tool's secrets. Every caller picks the secrets by the names in the tool's registry file, and the jobs inside
  take them as four generic keys, so no workflow step names a tool. Your secrets keep their names.
- A light review can no longer be handed the deep reviewer's key when its own is missing.
- **The review runs under main's rules (PR-108).** The review tree now holds main's method files, so the reviewer's
  prompt, its runner, its tool and model, the role kits and the rules its CLI reads are main's, whatever the branch
  changed. A method fix's own method files are in `.devos/branch-method/` for the reviewer to read and run.
- **Your own agent tool (PR-109).** Add `devos/agents/<id>.json` to use a tool DEV_OS does not ship: any CLI, a
  multi-provider CLI, or a script that calls an API, as long as it prints the agent output contract (`parser:
  "contract"`). Its keys are the secrets `DEVOS_AGENT_KEY` and `DEVOS_AGENT_KEY_2`. `devos agents check <id>` checks
  the file before a run. The manual's §10 *A new agent tool* has the fields and an example.
- Each tool now says what it can do (`can`), and a role given to a tool that cannot fill it is refused with what it
  lacks.
- **The second opinions on any tool (PR-110).** When no rule explains a failure, the supervisor and the gate doctor
  now ask the project's reviewer agent, whatever its tool, no longer only Claude Code. It runs in a job of its own
  (`devos-second-opinion.yml`) that holds only that tool's keys and a token that reads, and the job that acts reads its
  answer as data. A pull request from a fork gets the fixed rules only. `review-user.sh` and `mcp-devos.mjs` are gone.
- **The local loop runs any tool (PR-110).** `node scripts/devos/loop.mjs` builds and reviews with the tools your
  project chose, from their registry files, on Windows too; it no longer requires Cursor and Claude Code.
- **Adopting asks what DEV_OS plans (PR-111).** `devos adopt` asks it first, before any AI tool runs, and the guided
  page asks it beside the survey. **Only what you ask for** (preselected) plans `T01`, which makes DEV_OS's checks run
  on your code as it is; the brief's open work is listed in `docs/SCOPE.md`, not planned, and each next task comes
  from your change request. **The project's open plan** plans `T01`, then the open work, as before. A project in
  production always gets only what you ask for. `--plan request-only|open` answers it in a script.
- **Setup suggests good settings, and chooses none (PR-111).** The light reviewer's question says why one helps; a
  builder's effort lists `fence` first; a Cursor base model is marked as the one whose effort can follow each fence;
  with builders on two tools, `devos init`, `devos adopt` and the setup page ask whether one takes a task over when
  the default builder's tool is out (`agents.fallback_builder`, PR-76). The summary lists each suggestion you left
  unset. `devos init --plan` now accepts `fallback_builder`.
- **Each project keeps its own package manager (PR-112).** npm, pnpm, yarn and bun projects are installed and run with
  their own: the checks, the work job, the deploy, the screenshots and the local loop no longer run pnpm on a project
  that does not use it. The manager is `stack.package_manager` in `devos/project.json`: `devos adopt` reads it from
  the lockfile (or `package.json` `packageManager`, else npm), `devos init` keeps pnpm for its own stacks, and
  `devos upgrade` writes it once for an older project. Its version is your `packageManager` field's, or the engine's
  pin. The agents may run each manager's scripts, and Cursor refuses a dependency added with another manager.
- **`devos remove` takes the whole of DEV_OS out of a project.** Any project, installed or adopted, at any engine version:
  - its pull request removes `devos/` and `devos.config.json` with every file DEV_OS wrote. Without an engine lock it
    removes each file at DEV_OS's own paths, listed first;
  - it cuts DEV_OS's section out of `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` and `SETUP.md`, and its block out of
    `.gitignore` and `.gitattributes`, so they are as they were before the adoption;
  - it puts back the files the adoption set aside in `docs/before-adopt/`, where they were;
  - it keeps the documents DEV_OS wrote for the project, with `docs/method/` that they cite: `--with-documents`
    removes them too. A DEV_OS file you edited is still kept and listed.

  After the merge, the second run also deletes DEV_OS's `devos/*` and `task/*` branches and the ruleset `devos-main`,
  which otherwise holds every pull request into main for a check nothing reports any more; and on this computer
  DEV_OS's branches, `.devos/` and its copy of the project for adoption. `devos remove --plan --json` shows what a run
  would do and changes nothing, and `--yes` answers its questions yes, never for your services' keys.
- **Remove DEV_OS from a project's page.** At its foot, the page shows what removing DEV_OS does and asks for the
  repository's name, typed, before it opens the pull request (the documents too, if you tick it). Once you merge it,
  **Bring this folder up to date** shows what DEV_OS left on this computer and on GitHub, and the name typed again
  clears it; your services' keys stay. Each step reads the plan again and refuses one that changed.
- **Every package manager's audit gates a dependency change (PR-113).** The dependency gate and the launch task's
  readiness audit run your project's own audit (`npm audit`, `pnpm audit`, `yarn audit`, `yarn npm audit`,
  `bun audit`) instead of pnpm's, and read each one's report the same way: a high or critical advisory fails. You
  waive one in `devos/project.json` `guards.audit_waivers`, with its id and your recorded decision, whatever the
  manager.

## 1.13.18 — 2026-11-26

- **Reviews and plans by Cursor, Codex and Gemini get their whole prompt (PR-103).** Before, the runner wrote the answer section over the prompt it was reading, so those tools got only the answer section and none of the review's or plan's instructions. Claude Code was never affected.
- **A review-only run reviews (PR-103).** The review job no longer puts the attempt's builder model into `DEVOS_BUILDER_MODEL`, the developer's own variable. A review-only run has no builder model, so its "unknown" stopped the reviewer before it ran.
- The reviewer step's progress line no longer keeps the step open for up to 5 minutes after the reviewer finishes.

## 1.13.17 — 2026-11-26

- **The review reaches publish (PR-102).** The review job now hands over its review file and any fence it reissued; before, it handed over none, so a cycle stopped after the review. Publish checks that the review job reviewed the tree it verified, not the same commit: each job writes its own commit of that tree, so the old check failed every run. The reviewer has 120 minutes, the review job 135, and the step prints a line every 5 minutes while the reviewer works.

## 1.13.16 — 2026-11-25

- **Any of the four tools reviews and plans (PR-101).** The reviewer and the light reviewer can be Cursor, Claude Code, Codex or Gemini, and so can the planner of `/devos intake`, method fixes and `/devos revise`. The review runs in a job of its own, `review`, between the builder's job and publish, at the builder's trust level: the reviewer has its shell and its own keys, and the job holds no write token, no PAT, no publishing secret and no OIDC token. Publish takes only the review file and fences from it, as data, and decides from main's rules as before.
- **One output contract for every agent run.** Each run of the builder, the reviewer and the planner leaves one JSON object with the tool, an optional provider and the model kept apart, its exit code, final text, token counts, structured answer and usage limit. A job that decides reads only that object. `provider` may be set on any agent in `devos/project.json`; projects without it work as before.
- **A review job that stops is run again.** When the review job ends with no review of the attempt, publish pushes the builder's work and stops, and the supervisor runs the review again (review only).
- The check that a review tool runs no shell (`tools/review-probe.mjs`) is gone: no review runs in a job that holds a write token.

## 1.13.15 — 2026-11-25

- **The next task starts while main's checks are red (PR-100).** A failing `ci` on main no longer holds the next open task back: when no task or cycle is running and nothing waits for you, the supervisor starts it, since a task is how main gets fixed. It still reports the failure.
- **One "Dev OS: supervisor" issue (PR-100).** The supervisor's act step reports on the issue its scan found or made, so one run never opens two. When two are open from before, the oldest is the issue, and the later one is closed with a line that names it.
- **`devos models tool` asks the new tool's efforts (PR-100).** Moving a role to a tool that takes an effort asks each one it needs, with nothing chosen for you, or takes `--effort`, `--gate-effort` and `--light-effort`. The Models panel's **Another tool** asks them the same way. An effort the tool does not take is refused.
- **Any tool may review, once it is checked to run with no shell (PR-100).** The review runs as its own user with no shell (PR-90). `node tools/review-probe.mjs <tool> --model <id>`, for the engine's maintainer, checks whether Cursor, Codex, Gemini or Claude Code runs a command when its shell is off: it says holds, fails or inconclusive. Until the cycle runs a checked tool that way, it still asks for Claude Code as the reviewer. The Keys step already asks for the chosen reviewer's key.

## 1.13.14 — 2026-11-25

- **Adopted from GitHub's `main` as it is now.** `devos adopt` fetches GitHub's `main` first. A checkout whose `main` is behind it, or has diverged from it, stops the survey: it names GitHub's commits the checkout lacks and says to `git pull`. Before, a project could be adopted from an old `main`, and its pull request then showed conflicts. A `main` ahead of GitHub's is a note: the pull request carries those commits. A fetch that fails stops too, with git's reason, since the adoption pushes to GitHub at its end.
- **GitHub's new commits before the push.** When GitHub's `main` moved since the brief, the push waits. If git merges the new commits into `devos/adopt` cleanly, devos asks, merges them after your yes, writes the baseline again with their findings, and runs DEV_OS's checks again; then the pull request opens without conflicts. If git cannot, or you say no, nothing is pushed, and the last lines give the merge by hand and the way to start again. `devos adopt --publish` takes a branch with such a merge, or with your own fix, after devos's commits.

## 1.13.13 — 2026-11-24

- **Names that differ from DEV_OS's only in letter case go aside, on every system.** A committed `docs/decisions.md` or `docs/glossary.md` is the same file as DEV_OS's `docs/DECISIONS.md` or `docs/GLOSSARY.md` on Windows and macOS. Before, devos took it for a file git does not track, DEV_OS's documents could not take their names, and the adoption stopped at the end with `guard:naming` crashed. Now the survey finds such a file in git's own list, on every system, and it goes aside after the same single yes, under its own name (`docs/before-adopt/decisions.md`), in the first commit of `devos/adopt`. A folder in other letter case, a file DEV_OS adds its rules to (`claude.md`), or a name git tracks in both cases stops the adoption with the two `git mv` that fix it.
- **A check that cannot read one of DEV_OS's documents goes back to the AI tool.** When a guard crashes on a document (a glossary without its fenced list, say), the tool gets another round to fix it, as for the documents' other checks, instead of the adoption stopping after them.
- **A stopped adoption can be tried again without starting over.** The brief and your answers (the contract, the Control Tower link, the cycle's agents, the deploy) are kept, and the last line says how to go on. `devos adopt --install` asks whether to use the brief after the commits you made to fix what stopped it, and whether to use your answers again, so nothing is asked twice; on the guided page, **Try again from the brief** does the same, beside **Start over with a new brief**.
- **The agents' lists say where each model comes from.** A model marked "listed by your account" is one your Cursor account lists; Claude Code, Codex and Gemini do not list theirs, so their lists are DEV_OS's, and their models say "effort asked next". Under the first list, a line says where each list comes from and that each tool's key for GitHub, like your modules' keys, is asked at the Keys step. A model typed without its marks is still found.

## 1.13.12 — 2026-11-24

- **Adopting no longer stops on files with DEV_OS's names that git ignores.** When your `.gitignore` leaves out a file such as `docs/DECISIONS.md` or `docs/GLOSSARY.md`, `devos adopt` no longer asks you to commit it first. It joins the same plan and the same single yes as the committed ones (the terminal, the guided page's **Move them aside and continue**, or `--move-aside`):
  - devos commits a copy of it in `docs/before-adopt/` in the first commit of `devos/adopt`, and the AI tool that writes DEV_OS's documents carries over what still holds;
  - once DEV_OS is committed on the branch, it moves your own copy out of the project into `~/.devos/adopt/<owner>__<repo>/before-adopt/`. Git treats an ignored file as disposable, so pulling the merge would otherwise overwrite it with DEV_OS's file. A file already kept there is never overwritten, and a new brief never clears that folder;
  - the survey, the question, the pull request and `devos/answers.json` say which files were not in git.

  An ignored folder or link with one of DEV_OS's names still stops the adoption, and says to move it out of the project.
- **The guided page asks the adoption's tool, model and effort on its first screen.** After the survey, you choose the tool, the model and (for Claude Code and Codex) the effort that write the brief and DEV_OS's documents, with nothing picked; **Write the brief** waits for all three. Before, the screen said to choose but showed nothing until the brief had started.

## 1.13.11 — 2026-11-24

- **DEV_OS never picks a model or an effort for you.** Every role starts empty, in the terminal and on the guided page: the reviewer, the light reviewer, each builder, the default builder when there are several, who picks the builder for each task, the blueprint agent and the agent that writes an adoption. Nothing is filled in from the choices of an earlier project, and `devos init` no longer offers to save them as defaults.
- **Each role's effort is your choice too.** For Claude Code and Codex you choose the reviewer's effort (deep reviews, method changes, intake, the supervisor and the doctor), its effort on a gate, and the effort of light reviews (the light reviewer's own, or the reviewer's when it does them). A builder's effort is one for every task, or `fence`: the reviewer chooses it in each fence. The blueprint agent and the adoption agent (`devos adopt --effort <level>`) have one as well. Whether a retry raises the reviewer's effort one step is your yes or no (`agents.raise_on_retry`).
- **A missing choice stops the run and says what to set.** The cycle's workflows, the supervisor, the doctor and the local loop no longer fall back on models or efforts of DEV_OS's own: `devos/engine.defaults.json` names none. When one is missing, the run stops and names the key in `devos/project.json` (precedent PR-99).
- **`devos upgrade` asks an older project once.** A project set up before 1.13.11 is asked for the efforts DEV_OS used to choose and for `raise_on_retry`, with nothing chosen; the answers go into `devos/project.json` on the upgrade branch, so the next upgrade asks nothing. From the project page, the upgrade says to run `devos upgrade` in a terminal when it has questions.

## 1.13.10 — 2026-11-24

- **Adopting a project with files named like DEV_OS's no longer stops cold.** When the project has its own `docs/DECISIONS.md`, `docs/GLOSSARY.md`, a Cursor rule such as `.cursor/rules/00-project.mdc`, or another committed file with one of DEV_OS's names, `devos adopt` lists where each would go and asks once (yes by default, a **Move them aside and continue** button on the guided page, or `--move-aside` to skip the question). A yes moves them to `docs/before-adopt/` (`docs/X` to `docs/before-adopt/X`, `.cursor/rules/00-project.mdc` to `docs/before-adopt/cursor-rules/00-project.mdc`) in the first commit of the `devos/adopt` branch, so your checkout and `main` stay as they are and nothing is lost. The AI tool that writes DEV_OS's documents carries over every decision, term and convention that still holds, and never changes what was moved. The pull request lists each move. A no changes nothing and says the command to run later. A handed-over project's own engine files that differ go aside the same way.
- **The survey says what stops the adoption.** `devos adopt --check` and the guided page's survey list the files to move aside and everything that stops the adoption, and the Ready line agrees with them: it no longer says "Ready: yes" above a stop. Each stop that remains (a link where DEV_OS writes, a task or cycle under way in an older copy, a setting that would take away a rule, a file not committed, a place already taken) names the `git` or `gh` commands that fix it.

## 1.13.9 — 2026-11-11

- **Three more Cursor models.** `gemini-4-carbon`, `claude-fable-5-1-thinking` and `claude-haiku-5-5-thinking` are now among the models offered for Cursor: Cursor offers them, and `node tools/models-refresh.mjs` found them missing. Claude Fable 5.2 stays first, and no default changes.

## 1.13.8 — 2026-11-11

- **`devos models check`: are your models the newest of their line?** It compares the reviewer's, the light reviewer's and the builder's model with what each tool offers now: Cursor's own list (`agent models`), the provider's models API when its key is already in your shell (`ANTHROPIC_API_KEY` for Claude Code, `OPENAI_API_KEY` for Codex, `GEMINI_API_KEY` or `GOOGLE_API_KEY` for Gemini; the key goes only to that provider and is never printed or kept), else the engine's own list. It suggests only a newer model of the same line (Fable 5.1 to Fable 5.2, never Opus to Fable), and says when a model is no longer offered. A model Cursor lists only with its effort (`grok-4.7-high`) counts as offered, since the cycle adds the fence's effort to it. Nothing changes until you confirm: `devos models check --apply`, or **Use** after **Check for newer models** in the guided page's Models panel. Both set the role's model variable, with no commit.
- **The engine's model lists stay current.** `node tools/models-refresh.mjs` (for the engine's maintainer) reads the same live lists and adds the newer models to `lib/data/tools.json`, the lists every project is offered first. It never removes one. See `dev/MAINTAINERS.md`.

## 1.13.7 — 2026-11-11

- **The protection bypass secret is advised only where it is sent (PR-98).** The setup check no longer advises `VERCEL_AUTOMATION_BYPASS_SECRET` to a project whose `deploy.bypass` is false (the default): the deploy's smoke test, the doctor and the screenshots send it only when `deploy.bypass` is true, and with it false the doctor already says no bypass secret is added.
- **Claude Fable 5.2.** `claude-fable-5-2` (released 2026-11-09) is first in the Claude models offered for Claude Code and for Cursor. The defaults stay on Claude Opus 5.5 and Sonnet 5.5; choose Fable 5.2 for a role with `devos models set <role> claude-fable-5-2`, or on the guided page.

## 1.13.6 — 2026-11-11

- **The production address is a GitHub variable, asked for only when it is used (PR-97).** The deploy's smoke test reads `DEVOS_PRODUCTION_URL` from the repository's variables, and only when `deploy.probe` is `production`. Until now the setup check asked every Vercel project to add it to Vercel's Production variables instead, where nothing read it, and the deploy stopped until it was there. Now it is asked for only when the smoke test probes production and `devos/project.json` gives no `deploy.production_url_fallback`, and the check wants an `https://` address in the GitHub variable. A project that probes its deployment (the default) is no longer asked for it at all. You may delete `DEVOS_PRODUCTION_URL` from Vercel.
- **Adopting an older copy of DEV_OS keeps the project's own settings (PR-97).** The settings in its `devos/setup.json` that DEV_OS does not list move to `docs/setup-items.json`, which the setup check reads with DEV_OS's, so they are still checked. When the copy's settings say nothing of its deploy, the production address its own `devos-deploy.yml` smoke-tested becomes `deploy.probe` `production` with `deploy.production_url_fallback`. The adoption's output and its pull request name both.

## 1.13.5 — 2026-11-11

- **A new project's end says what the cycle still needs.** When the setup check stops because a key or a setting is missing, the guided page no longer shows a generic error: it says the repository is created and pushed, lists what is missing, says where to set it, and offers Check again. A project that did start its first cycle also lists the keys left to set, and what to set in Vercel yourself (such as `DEVOS_PRODUCTION_URL`) appears on its Keys, GitHub and finish screens.
- **One Keys step for both flows.** A new project's Keys step now lists every key the cycle uses, marked saved, skipped, needed or optional, as the adoption's does. "Create the repository" and the adoption's "Push and open the pull request?" are each one card with counts, and the names sit behind a disclosure.
- **Opening a current project has its own steps** (This computer · Find the project · Project page), and the first screen's texts follow the choice. The project's page also shows its tasks from `docs/PHASES.md`, the last cycle run, whether the setup check's issue is open, and links to the repository, its cycle runs and its pull requests.
- **More guidance.** A "How it works" opener for a new project, Change links on "Check your answers", short explanations on the agent steps, a documents checklist and the time so far while the blueprint is drafted, and the file rules of the documents step behind "What files work". Precedent ids such as "(PR-29)" no longer show in the page's texts.
- **Motion and access.** Continue brings the next screen in from the right and Back from the left; a screen drawn again no longer replays its arrival. A step's tick draws in once on the rail, choices and buttons press, and the finish mark draws itself. Back and Continue stay in one place on every step. The step rail can be reached with the keyboard, and the "Engine output" and contract rows are at least 24 px tall. Everything stays still under "reduce motion".

## 1.13.4 — 2026-11-11

- **Adopting a project on the guided page is a guided flow, like a new project.** It has its own steps in the sidebar (your project, DEV_OS, GitHub) instead of the new project's. Each question is its own screen: the survey as facts, the brief to keep or change, the contract, the Control Tower link, and the cycle's agents from their whole model lists, grouped by tool and searchable (a long list was cut at its last 200 lines before). A Keys step lists every key the cycle needs, marked as already on GitHub or needed now, and what to set in Vercel yourself. The end shows the pull request, what happens next, and anything still to set. The engine's output stays whole, behind a disclosure. In a terminal, `devos adopt` asks exactly as before.

## 1.13.3 — 2026-11-10

- **Production deploys on Vercel run again (PR-96).** In 1.13.2 the deploy's settings check no longer had the Vercel credentials, so it could not read the project's variables on Vercel and reported them all missing: every production deploy stopped at "Settings the deploy needs" with nothing touched. The check holds them again, as `devos-setup` does; the install steps still hold no secret. Run `devos upgrade` and merge its pull request yourself: your merge starts the deploy.

## 1.13.2 — 2026-11-10

- **The deploy's tools are locked, and its secrets stay where they are used (PR-95).** `devos-deploy` now installs the Vercel CLI and, for Firebase, firebase-tools from lockfiles in `devos/tools/`, with every package of their trees checked and no install script run, in a step that holds no secret. Your Vercel token is only in the Deploy step, so the project's install, the guards and the Firestore step never see it.
- **The supervisor hears about every failed run.** A task the cycle started by itself used to fail unseen until the supervisor's schedule came round, which GitHub runs only when it can. The cycle now starts the supervisor itself when one of its runs fails.
- **The supervisor's report names the task and shows the log.** A run titled "devos next" takes its task from its artifacts, and the diagnosis gets the failed steps' log, or a line saying why it could not be read.
- **Claude's reading of the logs is shown as plain text.** It sits in one fenced block under a fixed heading, so no link, image or mention in it renders or notifies anyone.

## 1.13.1 — 2026-11-10

- **The supervisor proposes; you approve (PR-94).** Your `DEVOS_PAT` is now only in the two supervisor steps that act; it reads and reports with the workflow's own token. Its Claude Code diagnosis runs like the review, as a user of its own with no shell, and its answer is scrubbed of secret values. An issue, a revision or a continuation the diagnosis chooses is now a proposal: the supervisor's comment shows the exact text, and nothing is opened or posted until you reply `/devos approve <id>`. Only the workflow's own comments count as the supervisor's history, so a comment someone else writes on its issue cannot pose as one.
- **Publish checks the guards itself, before anything is pushed.** It runs main's guards on the verified tree and main's secret rules on every file the run changed. A secret stops the attempt with nothing pushed; any other red guard is red in the checks, whatever the work job reported. The dependency audit stays the work job's, as publish runs no package manager.
- **An issued fence changes only in the open.** A review that changes a fence the branch already has must raise its `Fence version`, or the change is not kept. The reviewer is told to keep an existing next fence as it is, and the verdict comment and a unit's acceptance report list the fences it wrote.
- **Every action pinned by commit, no toolchain cache, no input inside a script.** GitHub's own actions are now pinned by commit too, the Go and uv setups keep no cache, and every workflow passes its inputs to a script through the environment.
- **A secret finding never repeats the secret.** `guard:secrets` names the file, the line and the rule, not the line's text.

## 1.13.0 — 2026-11-09

- **The cycle runs each attempt in two jobs (PR-90).** The builder and your project's checks run in a job that holds no GitHub write token, no `DEVOS_PAT` and no deployment key, and is handed only the chosen builder tool's keys; the builder sees only the one key it is using. A second job checks the work against main's rules before anything is pushed: one branch, nothing it may not change (the method, the fences, the reviews, `docs/PHASES.md`, anything outside the builder's surface), and the risk, gates and required checks taken from main. Work that fails a rule is never pushed and never reviewed, and the pull request says why.
- **The review runs without a shell.** Claude Code reviews as a user of its own, with read and write access to the review file and fences only, the documentation lookups, and a `fence_check` tool; every command it used to run is already in the evidence. Its text is scrubbed of secret values before it is posted. The reviewer must be Claude Code for now; set `agents.reviewer` to a Claude model if you chose another tool.
- **No runner merge can deploy.** The runner merges with the workflow's own token, which starts no workflow, and `devos-deploy` also skips a pull request merged by a bot. Production still deploys when you merge.
- **The cycle makes no Vercel preview of its own.** It holds no Vercel token, so no code of a task branch can reach one. The screenshots and the readiness checks use the local build, as they did when a preview was behind the Vercel login. If you want a preview of a task branch, turn on Vercel's Git integration for branches with `main` off; a Hobby team blocks it for the runner's commits. Production still deploys from `devos-deploy` after your merge.
- **A method fix never changes a workflow.** The runner never pushes a workflow or action file, as it would run with your repository's secrets; when a fix needs one, the reviewer's answer on the issue gives you the exact change to apply.
- **The doctor's tokens are in the steps that use them**, and its second opinion runs like the review.
- **Only your merge reaches main (PR-91).** Tasks are built in units: by default a unit ends at a row with a Gate and at the last row of a phase (`acceptance.unit` in `devos/project.json`: `gate`, `phase` or `task`). Inside a unit a PASS merges into the unit's branch, `devos/unit-<its last task>`. When the unit is complete the cycle opens one pull request into main, labelled `devos:acceptance`, with a completion report: each task's verdict, review and pull request, the files it changes, and how to run it on your machine. It stops there. Merge it to accept the unit: production deploys from your merge and the next unit starts. Close it, and nothing else is built until you reopen it. Risk-3 tasks still wait for your merge of their own pull request; a Gate is now signed once, by the unit's acceptance. Method fixes still go straight to a pull request into main for you.
- **Planning works the same way (PR-92).** `/devos intake`, a method fix and `/devos revise` run the planner in a job that can write nothing to GitHub; a second job checks the plan against what a plan may change (documents, new rows in `docs/PHASES.md`, a task's fence) before it pushes it or opens the pull request. Only an issue opened by the repository's owners, members or collaborators is planned, from the issue as it stood when you asked. `/devos accept` runs the method's own script. The planner is Claude Code, like the review.
- **Revise a unit before you accept it.** `/devos revise <what to change>` on a unit's acceptance pull request reissues the fence of the unit's last task with your change, and the cycle builds it again inside the unit; the acceptance pull request's report and status are renewed when it passes. `/devos accept` on a task you merged into a unit records it on that unit.
- **`devos adopt` keeps every AI tool, each fenced as far as it allows.** In an adoption the project's text may not be yours, so the tool is kept to reading and writing files, as far as it allows. Claude Code has no shell, web access, MCP server, project settings or project `CLAUDE.md`, and reads nothing outside its folder (it needs 2.1.257 or later). Cursor has no shell, web page or MCP server, and Gemini no shell, web page or web search. Claude Code and Cursor may not read an environment file, a key or a credential. Codex keeps its own sandbox, where it can run commands without network. Cursor and Codex can still read files outside the project, so for a project whose text you did not write, choose Claude Code. Adoption stops when the project tracks configuration the chosen tool would load and run (`.cursor/mcp.json`, `.gemini/`, `.codex/`). DEV_OS writes `devos.config.json` and runs the fence and guard checks itself after each round. `devos init` keeps the blueprint's tools, since the words there are yours.
- **One list of secret files.** Environment files, private keys, service-account and cloud credentials, Terraform variables and state, and `.npmrc`, `.netrc`, `.pgpass` and `.envrc` are never read or copied by `devos adopt`, and the engine's `.gitignore` leaves them out. One with no secret in it can still be committed with `git add -f`. When your `.gitignore` is no longer DEV_OS's copy, as an adopted project's never is, the upgrade pull request lists it as a conflict: add the new lines by hand.
- **Every CLI at a version you can name (PR-93).** The workflows install Claude Code, Codex, Gemini CLI, firebase-tools, the Vercel CLI and pnpm at the exact versions in `tool_versions` (`devos.config.json`; set your own in `devos/project.json`), never `latest`, and Cursor's agent package by its version and the SHA-256 of its download. The three third-party actions (`astral-sh/setup-uv`, `subosito/flutter-action`, `supabase/setup-cli`) are pinned by commit; GitHub's own actions stay on their major tags, and the toolchains they set up (uv, Go, Flutter) follow their stable release. `devos upgrade` brings newer pins with each release.
- **No agent's raw output in an artifact.** The builder's streams and logs, the reviewer's output, and the doctor's and the supervisor's model output are never uploaded; the journal, the check logs and the evidence are kept as before.
- **New projects protect main.** `devos init` gives the repository a read-only default workflow token (every DEV_OS workflow names its own permissions) and a ruleset, `devos-main`: every change to `main` by pull request, no force-push or deletion, `devos/verdict` required, and repository admins (you) able to bypass it. A private repository on GitHub Free has no rulesets: `devos init` says so in one line and goes on. `devos adopt` leaves an existing project's settings as they are.
- **The guided page's faint text is easier to read** in the dark theme (contrast 4.8:1 or more on every surface).
- **On Windows, a tool's argument with `%` or a double quote is refused,** rather than passed through `cmd.exe`, which would expand or end it.
- **The doctor checks your deployment settings** on an acceptance pull request: it warns when Vercel deploys main from Git (production should come only from your merge) or when Production and Preview share a variable, and links Vercel's own preview of the branch when your project builds branches.

## 1.12.0 — 2026-11-09

- **The launch task (PR-88).** With a full-scope plan, the last task before launch proves the product is ready for production. Its fence names the main pages on a `- Launch:` line, and the runner checks them before the review: security headers, the full dependency audit, accessibility, and page speed (largest contentful paint up to 2.5 s, layout shift up to 0.1). A failed check stops the launch until it is fixed or you waive it in writing in `docs/DECISIONS.md` (`Readiness waiver: speed — <your reason>`).
- **A production-readiness checklist.** The reviewer goes through `docs/method/READINESS.md`, per layer, on the launch task: security, frontend, speed, backend and API, database, architecture and operations, and testing.
- **OWASP ASVS 5.0.0 and Trail of Bits' sharp edges.** Both now ship with DEV_OS, read whole and pinned. The launch review verifies the ASVS at level 1, or level 2 when the project stores personal data or takes payments. A deep review reads the chapters of the subject it touches.
- **Test runs leave the repository's files as they were.** The tests that use the fake agent tools now make a copy executable, so they no longer change six files' permissions in `test/fixtures/agents/`.
- **A Claude Code builder shows its progress (PR-89).** It now streams its work like Cursor's, so the progress comment shows its plan, its latest note, what it has read, run and edited so far, and its last action, and the usage record counts a run stopped before its end.
- **`devos upgrade` is safer.** A rollback puts back an engine file your `.gitignore` leaves out, an upgrade that removes such a file no longer fails, and a version that is not a release (`1.13.0-beta.1`) is named in one line instead of a stack trace.
- **The handbook names no client.** The project the method was distilled from is called the reference project throughout, Dev OS v1 is no longer named after a project, and the setup steps for Vercel, Supabase, R2 and Firebase are complete on their own.

## 1.11.0 — 2026-11-09

- **`/devos accept` (PR-87).** Comment `/devos accept`, with a note if you like, on the pull request of a task that stopped without a PASS to accept it as it is. DEV_OS records your decision as the task's next attempt (`docs/reviews/Tnn-aN.md`) and ticks its row in `docs/PHASES.md` on that branch; merging the pull request starts the next task. On a task you already merged by hand, a pull request of its own carries the record. A task you merge by hand without it is no longer built again from scratch: its pull request tells you to use `/devos accept`.
- **Screenshots at 2×.** The settled and reduced-motion screenshots the builder and the reviewer read are taken at twice the pixel density, so an overlap of a few pixels is plain to see. The filmstrip frames stay at 1×.
- **A temporary server error is tried again.** When a builder, review or planning run stops on a server error (an HTTP 5xx such as Cursor's 502, a dropped connection, or an error the tool marks retriable), the same run starts again in place, up to three times, after 30, 60 and 120 seconds, before the task stops.

## 1.10.0 — 2026-11-08

- **The dependency gate (PR-85), Node first.** Every fence names the packages its task may add to a manifest on a `- Dependencies:` line (or `none`), and `fence-check` checks the names. A new guard, `guard:deps`, fails a task whose `package.json` gains a package its fence does not name, and, whenever the dependencies change, any high or critical advisory `pnpm audit` reports; a waiver lives in `package.json` `pnpm.auditConfig`, with your recorded decision. A new package under a copyleft licence (GPL, AGPL, LGPL, MPL and the like) is a warning for the reviewer, not a failure. A manifest the task creates, the scaffold, holds the stack's own packages. The prompts, the fence-writing skill, the fence auditor and the handbook say so.
- **A role can move to another tool (PR-86).** `devos models tool <role> <tool> <model>`, or "Another tool" in the guided page's Models panel, moves the reviewer, the light reviewer or the default builder to another tool and model, for example the reviewer from Claude Code to Cursor's Grok. It opens a pull request, as next models do, once the repository has the new tool's key; the role's next models, which were the old tool's, are cleared. A model variable for that role must be removed first.
- **Max effort for Claude Code.** The guided page offers Max for a Claude Code blueprint agent, and a Claude Code reviewer's efforts in `devos/project.json` may be `max`. A retry still raises the review effort only up to extra high.
- **The builder's effort is never lowered quietly.** When your Cursor account lists no model at the fence's effort, the builder runs the Fast model at that same effort; with neither, it runs the configured model, and the run says the effort changed (a warning, and a line in the evidence).
- **Cursor's `cursor-grok-*` models are listed under Grok,** not "Other families".

## 1.9.0 — 2026-11-06

- **Local development is a handover (PR-83).** `devos init --local` (and the guided page's "Local development") writes the plan with you, then hands the project over: once you approve the blueprint, DEV_OS's scripts, guards, workflows, agent settings and engine lock leave the folder before the first commit. The plan in `docs/` (with `docs/method/`, which the fences cite), `README.md`, `SETUP.md` and `devos/answers.json` stay, and you build the rest your own way, ticking each task in `docs/PHASES.md`. A local project's fences name only the stack's own commands. No agent tool needs to be signed in, and the optional GitHub backup is a plain private repository where nothing runs. `devos continue` and `devos verify` know a handed-over project, and `devos adopt` brings DEV_OS back later.
- **`devos adopt` brings a handed-over project back (PR-84).** On a project `devos init --local` handed over, it needs no AI tool: the brief comes from the project's own plan, and its documents, its settings, the cycle's agents and your answers stay. DEV_OS's files come back on the branch `devos/adopt` with a pull request, `docs/method/` is the engine's again with your PR-01, and `CLAUDE.md` gets the reviewer's rules. The tasks you ticked as built are listed and, after your yes, accepted as attempt 0 (`docs/reviews/Tnn-a0.md`, `PASS a0`), and the cycle resumes from the first open task. A tick after an open task, or a first open task without a committed fence, stops it before anything is written.

## 1.8.0 — 2026-11-05

- **`devos remove`** takes DEV_OS out of a project, in two runs. The first removes, on a new branch `devos/remove`, every file DEV_OS installed and still owns, with the engine lock and `devos.config.json`, opens a pull request and pauses the cycle (`--local`: one commit, nothing pushed). It keeps your documents, fences, reviews and `devos/answers.json`, the settings written for your project at setup, `docs/method/` (your fences and reviews cite it), `.gitignore` and `.gitattributes`, and lists every DEV_OS file you edited, which it keeps. After the merge, the second run lists what DEV_OS left on GitHub (its secrets, `DEVOS_*` variables, including the Control Tower link, and `devos:` labels) and deletes it only after you type yes. Your services' keys (hosting, database, storage) are asked apart, and a secret DEV_OS does not know is never touched. It also deletes the branch `devos/adopt` of an adoption that was never merged: on this computer after yes, and on GitHub after a typed yes.

## 1.7.0 — 2026-11-05

- **Images you own (PR-82).** A project with screens takes your own images (a logo, product or team photos) at setup, apart from the design references: a second drop zone on the guided page, and one more question in `devos init`. They are kept as they are in `docs/design/own/`, and the media plan lists each one with the source `own`, with or without generated media (without it, the plan holds only these). The "Generated media" step and `devos media` place each one where the product serves it: a checked copy, free, with no key and at any budget. It is never generated, edited or cropped, and the builder never changes it.
- **The media step is quiet without media.** A fence that names no media makes nothing, even in a project without a media plan; before, each task's run said the plan was missing.
- **A PATH entry in double quotes is found on Windows** (`"C:\Program Files\x"`), with a semicolon inside the quotes too, when DEV_OS looks for an AI tool, git or gh.

## 1.6.0 — 2026-11-05

- **Effort you can choose.** The guided page asks the blueprint agent's effort (high by default; Claude Code and Codex) and each builder's: chosen by the reviewer for each task, or fixed for every task, with Fast for Cursor. A fixed effort is written in every fence, and `fence-check` refuses another (PR-78). A Cursor model id that names its effort runs as it is, and the runner reports that effort.
- **Generated media and the visual ambition, chosen at setup.** A project with screens can choose generated media (xAI: images, video or voice) and its visual ambition (Calm, Expressive or Showcase), on the guided page and in `devos init`. Both are kept in `devos/answers.json` for the blueprint. Nothing is generated yet.
- **The media plan (PR-79).** With generated media chosen, the blueprint writes `docs/design/media.json`: every image, video and voice item the screens need, with its use, file, prompt (or text and voice) and `planned` status. `DESIGN_SYSTEM.md` names the visual ambition and follows it. A screen shows an item by its file path, with a designed fallback until the file exists, and a new guard, `guard:media`, checks the plan, the ambition and, once an item is generated, its provenance. A change request may add items.
- **Generation within a budget (PR-80).** `devos media` makes a project's planned media on your computer, with the key in your shell (`DEVOS_MEDIA_XAI_KEY`); xAI is the first provider (Grok Imagine images and video, text to speech). The budget is the authorization: without one (0) it only estimates, and with one it asks before it pays. Each file is checked before it is kept, made once, recorded with its model, date, terms and cost in the plan and in `docs/usage/media.jsonl`, and a started video is resumed rather than paid twice. It never commits.
- **Generated media in the cycle (PR-81).** A fence whose screens show planned media names them (`- Media:`), and a "Generated media" step makes them before the builder, within the repository variable `DEVOS_MEDIA_BUDGET` (not set: 0, an estimate only), and commits them. Only that step receives `DEVOS_MEDIA_XAI_KEY`, which setup now offers as an optional key when xAI media was chosen. A failure never stops the task, the builder can never change a planned file, and the reviewer's evidence says what was made.
- **Two small fixes.** A README with no final newline gets a blank line before `## How this project is built`, and two tests no longer share a name.

## 1.5.0 — 2026-11-04

- **Local mode, step 1: a project set up on this computer.** `devos init --local` ends with the approved blueprint, a local SETUP.md and the first commit, with no gh needed. One question can add a private GitHub backup where only CI runs (`DEVOS_PAUSED` is set before the first push). `devos continue`, `devos verify` and the project's page know a local project. Each task is then built in your IDE from its fence and reviewed on its branch.
- **The guided page offers automated or local development.** Its first screen asks "Automated development (GitHub)" or "Local development (this computer)". The local path asks no link, visibility or hosting, lists no keys, and ends with the optional private backup. `devos init --help` and `devos help` explain both ways, `devos doctor --local` checks only Node.js and git, a project that already has an `origin` is not asked for a backup again, and `devos verify` shows a missing gh as a note for a local project.
- **The product README is kept up to date.** The blueprint writes the project's `README.md` for its users (what it does, features, screenshots, getting started, what it is built with, status), and setup adds how the project is built. A task that builds a feature or changes a screen updates it; no fence deletes it, and `guard:scope` fails a task that does (PR-77).

## 1.4.5 — Unreleased

- **A weekly limit waits days, not an hour.** A reset stated in days ("resets in 5 days") is read half a day early; before, it was read as nothing and retried every hour.
- **A fallback builder of another tool.** When the builder's tool is out for longer than a run waits, `agents.fallback_builder` builds the rest of the task, under the `devos:fallback-builder` label.
- **A model variable never strands a role.** The configured model becomes the variable's next model, so a model the tool cannot use moves on to it.
- **A resume never stops on its label, and the supervisor can restart a task.** A failed removal of the `devos:quota-wait` label no longer ends the step before the run starts, and the supervisor's own token may re-dispatch (`actions: write`).

## 1.4.4 — 2026-11-02

- **The project's state reaches the Control Tower twice a day.** A new workflow, `devos-state`, asks for the link and sends the task history at 03:41 and 15:41 UTC, in its own concurrency group so it never holds a task. The repository variable `DEVOS_STATE` switches it off.
- **A link waits for its approval.** After the connect pull request, and after `devos init` links a project, `devos-state` asks the Control Tower every minute for up to 15 minutes until the link is approved or declined.

## 1.4.3 — 2026-11-02

- **Reporting survives a slow token service.** The report job gives each call 20 seconds and asks GitHub for the OIDC token up to 3 times. Its messages name the real cause, and say that events not sent stay in the run's evidence, where re-running the report job sends them.
- **Every switch shows on the Variables page.** `devos init` and `devos adopt` set the pause, supervisor, heavy-run and account switches, each agent tool's account, the three role models and screenshot retention, each with its value. A variable already set keeps its value.
- **More builder strengths:** motion, accessibility, i18n, security, devops and docs.

## 1.4.2 — 2026-11-02

- **The blueprint agent starts on Windows when its CLI came from npm.** DEV_OS looked the program up with `where`, which lists npm's shell script with no extension before `claude.cmd`; it now tries only the PATHEXT extensions, as the agent check does. When an agent cannot start, the message says why.

## 1.4.1 — 2026-11-02

- **The code guards read every source folder.** `guards.source_roots` (default `src`) names the folders `naming`, `design`, `i18n`, `literals` and `boundary` read, and the route checks read each one's `app/`.
- **A new sign-in or payment import stops at the human gate.** `reviewer.human_gate_imports` names the packages. A PASS that adds or changes a source file importing one stops for a person and is reviewed deep.
- **Adopting writes those settings and leaves the toolchain `.gitignore` alone.** `devos adopt` adds the project's top-level code folders as `guards.source_roots_extra` and, in production, the sign-in and payment packages as `reviewer.human_gate_imports_extra`. It merges only DEV_OS's own `.gitignore` lines, never the toolchain's.
- **`devos upgrade` stages an engine file the project's `.gitignore` leaves out,** so a later upgrade still commits it.

## 1.4.0 — 2026-11-01

### Adopting an existing project (D-E13)

- **`devos adopt --check [folder]` surveys a project you already have.** It is the first step of adding DEV_OS to a
  project in development or in production. In the project's own clone, it reports:
  - its stage (prototype, in development or production, with the reasons);
  - its stack and the catalogue stack it matches, its services (database, auth, payments, email and others);
  - its workflows and where it deploys, and an older copy of DEV_OS, with its precedents;
  - the engine files and project documents DEV_OS would overlap;
  - what stops the adoption: no GitHub origin, uncommitted changes, an account that does not administer the
    repository, or a project that already has the engine.
- **It changes nothing.** It reads tracked files only, and of environment files only an example file's variable
  names. `--json` prints the survey.
- **`devos adopt [folder]` writes the brief you confirm.** After the survey, your own AI tool writes a brief:
  - what the project is and its stage, with the reasons;
  - how it is built, what is done and what is open;
  - its risks and the personal data it handles;
  - what DEV_OS will add, and its questions for you.
  - **Where it works.** In `~/.devos/adopt/`, on a copy of the tracked files, never in the project. The copy leaves
    out environment files other than an example one, and private keys: the tool sends what it reads to its
    provider. The project's HEAD and status are checked unchanged after every round.
  - **Your answer.** Type `yes` to keep the brief, or write what to change and the tool revises it. `--agent`
    chooses the tool. It then asks whether to add DEV_OS now; `no` keeps the brief for `devos adopt --install`.
- **`devos adopt --install [folder]` adds DEV_OS on a branch.** From the brief you confirmed for this commit:
  - **Where.** A new branch `devos/adopt`, made in a worktree in `~/.devos/adopt/`, in one commit. Your checkout
    stays on `main`, unchanged.
  - **The documents.** Your AI tool writes DEV_OS's documents from the brief: what exists as the baseline of the
    scope, the open work as the phases, and `T01` to make DEV_OS's checks run on your code. If it changes your
    code, your own documents or an engine file, or commits, DEV_OS stops and removes the branch. So does Ctrl-C.
  - **Beside your files.** Your CI, `.gitignore` and `CLAUDE.md` are kept, with DEV_OS's beside them or after them.
    A file of yours with one of DEV_OS's names stops it before the brief.
  - **The baseline.** The guards' findings on your code as it is go to `devos/baseline.json`, and every guard must
    pass before the commit.
  - **The commit.** It holds only what was checked: your git hooks do not run on it. DEV_OS's files are committed
    even where your `.gitignore` leaves them out, and devos names them.
  - **Before anything is written,** it shows the contract and asks for the Control Tower link and the cycle's agents,
    as `devos init` does.
  - It needs a default branch named `main`.
- **`devos adopt --publish [folder]` opens the pull request.** It pushes `devos/adopt` and opens its pull request
  into `main` once you type `yes`, the same step `devos adopt` ends with:
  - **The description** summarises the brief: what it is, its stage, the open work and what DEV_OS adds, with the
    settings by name. The brief's risks, personal data and questions stay on your computer.
  - **The repository** gets what the cycle needs, as `devos init` sets it: the keys (typed hidden, or by name to set
    later), the variables, the labels `devos:request` and `devos:method`, and GitHub Actions allowed to create and
    approve pull requests, which applies to every workflow of the repository. Keys and variables already there are
    kept, and the keys are named. Your workflows' default permissions, your Wiki and your Projects stay as they are.
  - **The cycle** starts once you merge: the supervisor starts `T01` within half an hour. Run again, `--publish`
    does only what is missing.
- **An older copy of DEV_OS is adopted too.** A project that tracks DEV_OS's cycle workflow and scripts, copied by
  hand with no engine lock, gets the engine in the same pull request:
  - **Its method files become the engine's:** scripts, guards, workflows, prompts and kits. Those the engine no
    longer ships are removed (`scripts/devos/`, `scripts/guards/`, `devos-*.yml` workflows, `devos/` kits), so no
    old script runs beside the new ones; the pull request names them. Its CI is replaced where it is, beside the
    project's own when it was placed there.
  - **Its documents stay:** phases, fences, reviews, carry-forwards, `CLAUDE.md`, its own rules and setup items.
    No AI tool writes documents; only the brief is written, for the pull request.
  - **Its settings stay:** `devos.config.json` becomes the smallest `devos/project.json` over DEV_OS's defaults.
    Its values are kept, and arrays keep everything the engine added. The role surfaces are always DEV_OS's, and a
    setting that would take away a rule (a null, or a list turned into something else) stops the adoption.
  - **Its precedents:** DEV_OS's rulings bind, with its own PR-01. Its file is kept at
    `docs/method/before-adopt/PRECEDENTS.md` for reference, to carry over any ruling of its own.
  - **Between tasks only.** It stops while a pull request from a `task/` branch is open or a DEV_OS cycle has not
    completed. After the merge, the cycle goes on with the next open task.
  - **Links** where devos writes, the generated config and the lock among them, stop it before the brief.
- **A project in production stays in your hands (PR-72).**
  - **Your deploy stays yours.** A project that deploys itself keeps its deploy: DEV_OS never deploys and never
    sets its deploy variable. For Vercel, `devos adopt` asks first, and you may choose DEV_OS's deploy of `main` at
    the gates you sign instead. A repository that already has `DEVOS_VERCEL` keeps DEV_OS's deploy.
  - **Your gate on the risky paths.** The survey names the critical paths: the deploy files and workflows, the
    schema directories, and the sign-in and payment files, by directory name and by what the code imports. They
    are always reviewed deep. When the brief you confirm says production, a task that changes one stops for your
    review and merge (`reviewer.human_gate_paths_extra` in `devos/project.json`), even at risk 1 or 2. A move or a
    deletion counts. The list is what exists when DEV_OS is added; name a later file there yourself.
- **The guided page can add DEV_OS to an existing project.** `devos ui`, with no folder, offers Existing project:
  a folder on this computer or a GitHub address, then the survey and the same questions `devos adopt` asks.
  Nothing in the project changes until you merge DEV_OS's pull request.
- **The code a project already has gets a baseline (PR-68).** The guards pass what `devos/baseline.json` records:
  the findings of `naming`, `design`, `i18n`, `literals` and `imports` on the code that existed when DEV_OS was
  added, matched by file, rule and line text. New or changed code must pass. `secrets`, `boundary`, `data` and
  `services` are never baselined. `node scripts/guards/run-all.mjs --write-baseline` writes it once,
  `--shrink-baseline` removes what is fixed, and `--no-baseline` shows every finding. A project started with
  `devos init` has no baseline and works as before.
- **DEV_OS's files sit beside a project's own (PR-69).** For the coming install by pull request:
  - **Merged:** `.gitignore` and `.gitattributes`.
  - **Kept beside:** a project's own CI workflow stays where it is, and DEV_OS's goes to `devos-ci.yml`, which
    `devos upgrade` now updates there.
  - **Your instructions first:** your `CLAUDE.md` and `AGENTS.md` keep your text, with DEV_OS's rules after it.
  - **The manual guard** no longer asks the manual to name a project's own workflows.

### Fixes

- **An agent can no longer stop itself (PR-71).** The agents got their whole prompt on the command line, so a
  command the builder ran to stop its servers (`pkill -f "next dev"`) also matched the builder, whose prompt named
  that command, and stopped it.
  - **The prompt is never an argument.** Claude Code, Codex and Gemini read it on standard input, and Cursor gets
    one line that names the file. This holds for the builder, the reviewer and the planning runs.
  - **The builder stops only what it started,** by its PID; `pkill` and `killall` are denied to it.
  - **A builder stopped by a signal from inside its run restarts once in place,** from what it finished, as a lost
    connection does. The watchdog, if signalled itself, ends the agent's whole session first, and what an agent
    left running ends with it.
- **The gates read a branch's paths as they are (PR-72).** A rename counts by both of its paths, and a name git
  would quote is read plainly, for the schema gate (PR-17), the review depth, the method gate (PR-28) and
  `guard:scope`. Before, moving a file out of a gated folder listed only its new path.
- **A check that hangs fails; it never holds the cycle (PR-70).**
  - **A time limit for every check.** Each check has 30 minutes (`check_timeout_minutes`), and all of them 60
    (`checks_budget_minutes`), the Supabase CLI's checks included. At its limit, a check is stopped with everything
    it started, and it is recorded as `timeout`, with its log. A check gets no input, and what it leaves running
    ends with it. Before, a check that never ended held the run until GitHub cancelled the whole job, and the
    review never ran.
  - **The browser install is logged.** Playwright's browser install for `e2e` has 10 minutes, and its output goes
    to `.devos/logs/e2e-install.log` instead of being thrown away.
  - **The supervisor resumes a stopped run.** A cycle run GitHub stopped at its job's time limit ends "cancelled",
    which no rule acted on, so the task waited. The supervisor now dispatches its attempt again: review-only when
    the builder's work was pushed. A run that someone cancelled is left alone. Its workflow gets `checks: read` to
    read GitHub's note, and its counts per cause now read every page of its issue.

## 1.3.2 — 2026-10-28

### Fixes

- **`devos` keeps its last lines.** When its output went to a busy pipe, such as the guided page reading `devos init`,
  the command could end before that output was written, and the last line, often the one that explains the stop, was
  lost. It now ends only after its output is written.

## 1.3.1 — 2026-10-28

### Storage

- **Screenshots are kept 3 days (PR-67).** A cycle run's PNG screenshots, most of its Actions storage, now go to an
  artifact of their own, `devos-<task>-a<attempt>-screens`, kept 3 days. The repository variable
  `DEVOS_SCREENS_RETENTION_DAYS` changes that. The rest of the run's evidence and `ci-evidence` are kept as before,
  without the screenshots. No `.devos/*.env` file is uploaded any more.

## 1.3.0 — 2026-10-27

### The Control Tower

- **A linked project's plan reaches the Control Tower (PR-66).** Once the Control Tower has approved the link, a link
  run (**Ask the Control Tower now**, or `devos-cycle` with `task=link`) sends one event for each task of
  `docs/PHASES.md`: `verdict pass` for a finished task, dated by its review's commit, and `intake pass` for a task
  still to do. The Control Tower then shows every task, what is done and the current phase. The events carry the
  contract's fields only, and git gives only paths and dates. A second link run on the same plan sends duplicates
  only, and a long plan goes at 50 events a minute, the rest at the next link run.
- **Contract version 2.** The contract now says that a link run sends the plan, including tasks finished before the
  link. The plan goes only to a project that accepted version 2: a project linked under version 1 reads it on its
  page and presses **Accept by pull request**; once that pull request is merged, a link run sends the plan.

## 1.2.1 — 2026-10-27

### Fixed

- **The Control Tower link is asked without a task to run (PR-65).** A project whose every task is PASS never asked
  for its link: only a `devos-cycle` run with a task did. Now a link run (`devos-cycle` with `task=link`) builds
  nothing and runs only its `report` job, which asks. Merging the project page's link pull request starts one, and
  with the link on, the page's **Ask the Control Tower now** does the same; neither starts one while a `devos-cycle`
  run is queued or going. A run with every task PASS asks too, so with `DEVOS_REPORTING` on, every run asks until the
  link is approved, as task runs did; a declined repository stops asking when `DEVOS_REPORTING` is `off`. The
  `report` job is still the only one that gets `id-token: write`, and no agent runs.
- **The project page says what the link waits for.** With `DEVOS_REPORTING` on, the page says "On" and that a cycle
  run asks the Control Tower, not "Linked": the link exists only once the Control Tower's operator approves it.

## 1.2.0 — 2026-10-27

### The guided page

- **New or current project.** After the computer check, the page asks whether to start a new project or open a
  current one. A current project comes from your projects folder, from its folder, or from its GitHub address: the gh
  account must own or administer the repository, and DEV_OS checks that it is a DEV_OS project before it clones it
  into your projects folder.
- **A project's page.** It shows the project's setup, its version next to this engine's and the latest release, its
  models (the Models panel) and its Control Tower link. Opening a project changes nothing in it.
- **Upgrade from the project's page.** When the project on GitHub is older than this engine, **Upgrade to 1.2.0 by
  pull request** (this engine's version) runs `devos upgrade` in its folder. An engine older than the latest release
  is told to update first. After you merge the pull request on GitHub, **Bring this folder up to date** pulls it into
  the folder, fast-forward only.
- **Choose a folder.** On *Open a current project*, **Choose a folder…** opens this computer's own folder dialog
  (Windows, macOS, or zenity or kdialog on Linux) and opens the project you pick. Pasting the path still works.
- **Connect to the Control Tower from the project's page.** It is offered only when this engine, the project on GitHub
  and the latest release are the same version. The page shows the contract and asks for an explicit yes. Then a pull
  request records your answer in `devos/answers.json`, and the repository variable `DEVOS_REPORTING` turns on. The
  folder on your computer is not touched.

### Agents

- **Several models per role (PR-64).** The reviewer, the light reviewer and each builder in `devos/project.json`
  `agents` may list `fallback_models`, up to 4 model ids of their own tool. A run tries its model on each account,
  then the next model: a usage limit moves on, a model the account cannot use is skipped at once, and the run waits
  for the earliest reset only when no model can run. No other tool ever takes over. A model variable still replaces
  the first model only.
- **Edit the next models (PR-64).** `devos models` shows each role's next models, and `devos models fallback <role>
  <model>,<model>` (or `none`) changes them by pull request. On a project's page, the Models panel's **Next models**
  orders, removes and adds them, then saves by pull request. Your project folder is not touched.

## 1.1.0 — 2026-10-27

### Agents

- **Change a model without a commit.** The repository variables `DEVOS_REVIEWER_MODEL`, `DEVOS_REVIEWER_LIGHT_MODEL`
  and `DEVOS_BUILDER_MODEL` each replace one role's model from the next cycle run, with the same tool; removing one
  goes back to the model in `devos.config.json` (PR-63). `devos models` shows the three roles and sets or removes them,
  and so does the Models panel of a started project in the guided page (`devos ui`), with each tool's model list.
- **A second account at setup.** `devos init` and the guided page offer each agent tool's second account key as an
  optional key. At a usage limit the run continues on the other account, and waits for the earliest reset when both
  are limited (PR-29).

## 1.0.0 — 2026-10-26

The first public release.

### Setup

- `devos init` takes an empty folder to a GitHub repository that AI agents build, review and ship task by task, from
  the terminal or from a guided page in the browser (`devos ui`).
- The contract, version 1, is shown in full and accepted before anything is written or sent.
- Sixteen project types and twenty stacks, each with its own checks, first-task scaffold and module providers.
- Claude Code, Cursor, Codex or Gemini as the reviewer and the builders, with any model their tool offers.
- Keys are typed once and handed straight to GitHub secrets. DEV_OS never stores one.
- `devos upgrade` proposes a new engine version as a pull request; `devos verify` and `devos watch` say what stands
  between a computer and a green first run.

### The method it installs

- The automated cycle on GitHub Actions: fence, build, checks, review, verdict, human gates, merge and deploy.
- Guards, the UI/UX gate, the security and test gates, a skills catalogue with 18 vendored skills, and the usage
  record of every agent run.

### The Control Tower link

- Linking a project to the private DEV_OS Control Tower is optional and asked as a plain yes or no at setup. Nothing
  is sent without a yes, and the engine works the same either way.
- Before you answer, the contract says what the Control Tower keeps, why, for how long and where, and how to reach its
  operator to see, correct or delete it.

### Licences

- The engine is under PolyForm Shield 1.0.0, the files it installs into a project under MIT, and the third-party files
  under their own licences (`LICENSES.md`, `THIRD_PARTY_NOTICES.md`).

## Before 1.0.0

Versions 0.1.0 to 0.3.0 were private pre-releases.

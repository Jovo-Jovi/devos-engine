---
name: devos-fence-writing
description: How the Dev OS reviewer writes a perfect fence - judging its size, splitting a big task into stages, and checking it before it is final. Use whenever you write or reissue docs/fences/Tnn.md.
---
# Writing a fence

A fence is a specification the builder executes alone (CLAUDE.md "Fence format"). Quality comes
first: never lower the builder's effort to save time; when a task is big, **split it into stages**.

## 1. Judge the size before writing

Count, from the PHASES row, its "Phase outlines" entry and the code it touches:

| Signal | One run | Split |
|---|---|---|
| Numbered steps | ≤ 6 | more |
| Files created or changed | ≤ 12 | more |
| Distinct concerns (data/migration · server/API · UI states · motion · e2e and captures · docs/ledgers) | ≤ 2 | 3 or more |
| Done-when items | ≤ 12 | more |
| Risk 3 with a visible change | — | always 2+ stages |
| History: a similar earlier task needed more than one time slice (`git log --format=%s origin/main \| grep -E "^T[0-9]+ a[0-9]+: builder .*time slice"`) | — | split |

A builder run has 72 minutes; aim for about 60 minutes of work per stage.

## 2. Splitting into stages (PR-38)

- Add the header bullet `- Stages: N` (2 to 4). Inside **Steps**, group the numbered steps under
  `### Stage k — <title>` blocks; each block lists its steps, the files it may touch, and the
  Done-when ids it proves at the end of that stage.
- One concern per stage, in this order: data and server first, then UI states, then motion, then
  e2e, captures, ledgers and the report.
- Every stage leaves the tree green: the stack's typecheck, lint and the tests it touches pass
  after it (`devos.config.json` `stack.commands`). No stage depends on a later one.
- The runner runs one stage per builder run and tells the builder which stage it is on. Each stage
  appends `## Attempt A · Stage k of N` to the report; the last stage runs **every** Done-when
  command and writes the full report. The review comes once, after the last stage.
- If even 4 stages would not fit (about 4 hours of work), write the fence with 4 stages for the most
  important part and say in `human_attention` how the rest should become a separate task (a change
  request the owner files). You cannot add ledger rows.

## 3. Name what it may change

The header carries `- Paths: \`<glob>\` · …`: every file and folder the task may change, each in
backticks (a module's folder from `devos.config.json` `structure.modules`, a test folder, a manifest).
`guard:scope` fails the run on a change outside them; the report, `docs/SESSION_CONTEXT.md`,
`docs/DEVELOPMENT_JOURNAL.md` and a lockfile beside a listed manifest are always allowed (PR-58).
More than 12 entries is more than one run: split into stages or tasks.

It also carries `- Dependencies: \`<package>\` · …`: every package the task may add to a manifest, each in
backticks, or `- Dependencies: none`. `guard:deps` fails a package a manifest gains that the line does not name,
and a high or critical advisory of the stack's audit (PR-85).

The launch task's fence (`scope` `full`, the last task before launch) also carries `- Launch: / · /<page> · …`.
That line names the main pages, 10 at most, each a path; write `- Launch: none` for a product without pages. The
runner then checks those pages for headers, accessibility and speed, and runs the full audit. The reviewer goes
through `docs/method/READINESS.md` with the ASVS at the project's level (PR-88).

A bug fix's fence (a request that reports something existing working wrong) also carries
`- Regression: \`<command that runs only the new test>\` · tests \`<path>\``. The test sits inside `- Paths:` and shows
the defect through code the base already has (a unit or integration test when it can). The runner proves the
command fails on the base with only the test added and passes on the fix: the required check `regression`
(PR-118). Write `- Regression: none — <reason>` only when no automated test can show the defect.

## 4. Check it before it is final

1. Write the fence.
2. Run `node scripts/devos/fence-check.mjs docs/fences/Tnn.md`, fix its findings and run it again: three runs at
   most. It checks the title, the builder line, the layers, the paths, Done when, Do NOT and the stages (PR-58). A
   finding still there after the third is named where the fence goes (the verdict's `Owner attention`, or your
   answer), never chased further (PR-115).
3. Run the `fence-auditor` agent on it once; fix every BLOCKER and DEFECT it reports. Do not run it again (PR-115).
4. Only then give its path in `Next prompt:`.

## 5. Reviewing with help

- UI task: run the `design-inspector` agent on the captures before you judge the design ledger.
- Deep review (risk 3, a gate, a critical path): run the `security-auditor` agent on the branch.
- You stay the judge: agents report, you decide and cite their evidence in the verdict.

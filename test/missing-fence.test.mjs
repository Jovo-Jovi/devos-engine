// E99 (PR-120): no task waits for a fence nobody will write. Static checks of the wiring; the scripts' own behaviour is in
// intake-two-jobs U20–U21 (publish, prompt), resilience (a) (accept --next-fence) and resilient-runs (d) (supervisor).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAYLOAD = path.join(root, "payload", "files");
const read = (file) => readFileSync(path.join(PAYLOAD, file), "utf8").replaceAll("\r\n", "\n");
const code = (text) => text.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
const job = (text, name) => {
  const start = text.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, name);
  const rest = text.slice(start + 1);
  const end = rest.slice(1).search(/\n {2}[a-z][a-z-]*:\n/);
  return end === -1 ? rest : rest.slice(0, end + 2);
};

test("missing-fence.test.mjs (a) /devos fence and an acceptance with no next fence run the reviewer, and only it writes the fence", () => {
  const intake = code(read("dot-github/workflows/devos-intake.yml"));
  const prep = job(intake, "fence-prep");
  for (const text of [
    "needs: accept",
    "(needs.accept.result == 'success' && needs.accept.outputs.next_fence != '') ||",
    "startsWith(github.event.comment.body, '/devos fence'))",
    "node \"$T/accept.mjs\" --next-fence --task \"$prev\"",
    "branch=\"devos/fence-$task\"",
    "gh api -X POST \"repos/$REPO/git/refs\" -f ref=\"refs/heads/$branch\" -f sha=\"$start\"",
  ]) assert.equal(prep.includes(text), true, text);
  assert.match(job(intake, "fence"), /stage: fence/);
  const publish = job(intake, "fence-publish");
  for (const text of [
    "node \"$T/publish-verify.mjs\" plan --kind fence --branch \"$BR\" --task \"$TASK\"",
    "--title \"Dev OS: $TASK's fence\"",
  ]) assert.equal(publish.includes(text), true, text);
  assert.match(job(intake, "accept"), /next_fence: \$\{\{ steps\.a\.outputs\.next_fence \}\}/);

  const planner = job(code(read("dot-github/workflows/devos-intake-planner.yml")), "fence");
  for (const text of [
    "if: inputs.stage == 'fence'",
    "node scripts/devos/render-prompt.mjs fence \"$TASK\" 1 --out .devos/fence-prompt.md",
    "bash scripts/devos/plan-agent.sh revise .devos/fence-prompt.md devos/schemas/intake.schema.json .devos/fence.json \"$EFFORT\" 60",
    "git add -A -- \"docs/fences/$TASK.md\"",
  ]) assert.equal(planner.includes(text), true, text);
  assert.equal(planner.includes("DEVOS_REVISE_UNIT"), false);
});

test("missing-fence.test.mjs (b) a merged fence starts the task, and every stop names /devos fence instead of a dead end", () => {
  assert.equal(read("dot-github/workflows/devos-advance.yml").includes("startsWith(github.event.pull_request.head.ref, 'devos/fence-') ||"), true);
  assert.equal(read("dot-github/workflows/devos-work.yml").includes(
    "::error::docs/fences/$TASK.md does not exist: no reviewer has written it. Comment /devos fence on the pull request of the task before $TASK (open or merged): the project's reviewer agent writes it (PR-120)."), true);
  assert.equal(read("scripts/devos/verdict.mjs").includes(
    "Comment \\`/devos fence\\` on this pull request: the project's reviewer agent writes ${next.task}'s fence on this branch (PR-120). Then merge it."), true);
  const supervisor = read("scripts/devos/supervisor.mjs");
  // Both wordings: 1.14.4 and earlier (the reviewer has not issued this fence) and E99's.
  assert.equal(supervisor.includes("does not exist: (?:the reviewer has not issued this fence|no reviewer has written it)/"), true);
  assert.equal(supervisor.includes("running again never writes a missing fence"), true);
  assert.equal(read("devos/prompts/fence.md").includes("{{TASK}}"), true);
  const automation = read("docs/method/AUTOMATION.md");
  for (const text of ["`/devos fence`", "fence-prep", "fence-publish", "devos/prompts/fence.md", "--next-fence"]) {
    assert.equal(automation.includes(text), true, text);
  }
  assert.match(read("docs/method/PRECEDENTS.md"), /^\| PR-120 \|/m);
});

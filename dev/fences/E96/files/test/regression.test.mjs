// E96 (PR-118): a product bug fix proves itself. The runner runs the fence's `- Regression:` command on the fixed tree
// (it must pass) and on the base with only the named tests written in (it must fail), each in a temporary git worktree,
// and proves the job's own tree is exactly as it was: HEAD, its tree, the index, `git status`, and every tracked or
// untracked file's type, mode and hash. These tests run regression.mjs itself on temporary repositories.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { checkFence, regressionLine } from "../payload/files/scripts/devos/fence-check.mjs";
import { compareSnapshots, prove, snapshot, withRegression } from "../payload/files/scripts/devos/regression.mjs";
import { requiredFor } from "../payload/files/scripts/devos/publish-verify.mjs";
import { chosenAgents } from "./chosen-agents.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(root, "payload", "files", "scripts", "devos", "regression.mjs");
// The proof runs a bash command in worktrees with linked folders and POSIX modes: the work job runs on Linux.
const POSIX = process.platform === "win32" ? "the proof runs in the work job on Linux (bash, symlinks, file modes)" : false;
const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (dir, ...args) => {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};
const LINE = "- Regression: `node --test tests/calc.test.mjs` · tests `tests/calc.test.mjs`";
const CALC_TEST = 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { add } from "../src/calc.mjs";\nimport { two } from "dep";\ntest("add", () => assert.equal(add(two, two), 4));\n';

/**
 * A repository whose branch `fix` fixes add() and adds its test, beside every kind of change the proof must leave as
 * it was: a renamed, a deleted, a binary and an executable file, a symlink, an untracked and an ignored file, and an
 * installed dependency folder the test imports from.
 */
function repo() {
  const dir = mkdtempSync(path.join(tmpdir(), "devos-regression-repo-"));
  const w = (rel, text, mode) => { mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); writeFileSync(path.join(dir, rel), text); if (mode) chmodSync(path.join(dir, rel), mode); };
  git(dir, "init", "-q", "-b", "main");
  w(".gitignore", "node_modules/\n.devos/\nignored.log\n");
  w("src/calc.mjs", "export const add = (a, b) => a - b;\n");
  w("README.md", "# demo\n");
  w("old.txt", "moved later\n");
  w("gone.txt", "deleted later\n");
  w("bin.dat", Buffer.from([0, 255, 1, 254, 2]));
  w("run.sh", "#!/bin/sh\necho hi\n", 0o755);
  w("package.json", '{ "name": "demo", "type": "module" }\n');
  w("package-lock.json", '{ "lock": "base" }\n');
  symlinkSync("README.md", path.join(dir, "link.md"));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  git(dir, "checkout", "-q", "-b", "fix");
  w("src/calc.mjs", "export const add = (a, b) => a + b;\n");
  w("tests/calc.test.mjs", CALC_TEST);
  w("tests/ok.test.mjs", 'import test from "node:test";\ntest("ok", () => {});\n');
  w("tests/wrong.test.mjs", 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { add } from "../src/calc.mjs";\ntest("wrong", () => assert.equal(add(2, 2), 5));\n');
  w("package-lock.json", '{ "lock": "fixed" }\n');
  w("bin.dat", Buffer.from([9, 0, 200, 7]));
  w("run.sh", "#!/bin/sh\necho fixed\n", 0o755);
  git(dir, "mv", "old.txt", "new.txt");
  git(dir, "rm", "-q", "gone.txt");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "fix");
  // The job's own tree after its steps: untracked and ignored files, and the installed dependency folder.
  w("notes.txt", "untracked\n");
  w("ignored.log", "ignored\n");
  w("node_modules/dep/package.json", '{ "name": "dep", "type": "module", "exports": "./index.js" }\n');
  w("node_modules/dep/index.js", "export const two = 2;\n");
  w("src/calc.mjs", "export const add = (a, b) => a + b; // an edit not committed\n");
  return dir;
}

const worktrees = (dir) => git(dir, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length;

test("regression.test.mjs (a) a defect proven: the test fails on the base and passes on the fix, with the installed dependencies linked in", { skip: POSIX }, async () => {
  const dir = repo();
  const tmp = mkdtempSync(path.join(tmpdir(), "devos-regression-tmp-"));
  try {
    const r = await prove({ root: dir, line: regressionLine(LINE), base: "main", minutes: 1, tmp });
    assert.equal(r.status, "pass", r.reason + (r.head?.out ?? "") + (r.base?.out ?? ""));
    assert.equal(r.reason, "the named test fails on the base and passes on the fixed tree");
    assert.equal(r.head.exit, 0);
    assert.notEqual(r.base.exit, 0);
    assert.match(r.base.out, /strictly equal[\s\S]*0 !== 4/);
    assert.equal(r.base_sha, git(dir, "rev-parse", "main").trim());
    assert.deepEqual(r.changed, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("regression.test.mjs (b) a test that passes on the base too does not reproduce; (c) one that fails on the fix does not pass", { skip: POSIX }, async () => {
  const dir = repo();
  try {
    const ok = await prove({ root: dir, line: regressionLine("- Regression: `node --test tests/ok.test.mjs` · tests `tests/ok.test.mjs`"), base: "main", minutes: 1 });
    assert.equal(ok.status, "fail");
    assert.equal(ok.reason, "does not reproduce: the named test passes on the base too");
    const wrong = await prove({ root: dir, line: regressionLine("- Regression: `node --test tests/wrong.test.mjs` · tests `tests/wrong.test.mjs`"), base: "main", minutes: 1 });
    assert.equal(wrong.status, "fail");
    assert.equal(wrong.reason, "the fix does not pass: the named test fails on the fixed tree");
    assert.equal(wrong.base, null);
    const missing = await prove({ root: dir, line: regressionLine("- Regression: `node --test tests/nope.test.mjs` · tests `tests/nope.test.mjs`"), base: "main", minutes: 1 });
    assert.equal(missing.reason, "the named test tests/nope.test.mjs is not in the fixed tree");
    // The worktrees never go inside the repository, and the repository itself, though its folder is named
    // devos-regression-repo-…, is never removed.
    const inside = await prove({ root: dir, line: regressionLine(LINE), base: "main", minutes: 1, tmp: path.join(dir, ".devos") });
    assert.equal(inside.reason, `the temporary folder ${path.join(dir, ".devos")} is inside the repository; the proof uses one outside it`);
    assert.equal(existsSync(path.join(dir, "src", "calc.mjs")), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("regression.test.mjs (d) the tree is exactly as it was: added, deleted, renamed, binary, executable, symlinked, untracked and ignored files, and no worktree left", { skip: POSIX }, async () => {
  const dir = repo();
  const tmp = mkdtempSync(path.join(tmpdir(), "devos-regression-tmp-"));
  try {
    const before = snapshot(dir);
    for (const rel of ["new.txt", "bin.dat", "run.sh", "link.md", "notes.txt", "tests/calc.test.mjs", "src/calc.mjs"]) assert.ok(before.files[rel], rel);
    assert.equal(before.files["gone.txt"], undefined);
    assert.equal(before.files["ignored.log"], undefined);
    assert.match(before.files["run.sh"], /^755 /);
    assert.match(before.files["link.md"], /^link /);
    const ignored = readFileSync(path.join(dir, "ignored.log"), "utf8");
    const status = git(dir, "status", "--porcelain=v2", "--untracked-files=all");
    const r = await prove({ root: dir, line: regressionLine(LINE), base: "main", minutes: 1, tmp });
    assert.equal(r.status, "pass", r.reason);
    assert.deepEqual(compareSnapshots(before, snapshot(dir)), []);
    assert.deepEqual(snapshot(dir), before);
    assert.equal(git(dir, "status", "--porcelain=v2", "--untracked-files=all"), status);
    assert.equal(readFileSync(path.join(dir, "ignored.log"), "utf8"), ignored);
    assert.equal(readFileSync(path.join(dir, "node_modules", "dep", "index.js"), "utf8"), "export const two = 2;\n");
    assert.equal(worktrees(dir), 1);
    for (const name of ["devos-regression-head", "devos-regression-base"]) assert.equal(existsSync(path.join(tmp, name)), false, name);
    // The comparison names what differs.
    const after = { ...before, files: { ...before.files, "notes.txt": "644 1 x", "extra.txt": "644 1 y" } };
    delete after.files["new.txt"];
    assert.deepEqual(compareSnapshots(before, after), ["extra.txt (new)", "new.txt (gone)", "notes.txt (changed)"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("regression.test.mjs (e) fails closed: a command that writes into the job's tree turns the check red and names the path", { skip: POSIX }, async () => {
  const dir = repo();
  try {
    process.env.DEVOS_TEST_REAL_TREE = dir;
    const line = regressionLine('- Regression: `node --test tests/calc.test.mjs; s=$?; echo more >> "$DEVOS_TEST_REAL_TREE/notes.txt"; exit $s` · tests `tests/calc.test.mjs`');
    const r = await prove({ root: dir, line, base: "main", minutes: 1 });
    assert.equal(r.status, "fail");
    assert.ok(r.changed.includes("notes.txt (changed)"), r.changed.join(", "));
    assert.match(r.reason, /^the working tree changed during the proof: .*notes\.txt \(changed\)/);
    assert.equal(worktrees(dir), 1);
  } finally {
    delete process.env.DEVOS_TEST_REAL_TREE;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("regression.test.mjs (f) a timeout ends the command and all it started; (g) a worktree a killed run left is removed first", { skip: POSIX }, async () => {
  const dir = repo();
  const tmp = mkdtempSync(path.join(tmpdir(), "devos-regression-tmp-"));
  try {
    const started = Date.now();
    const r = await prove({ root: dir, line: regressionLine("- Regression: `sleep 60 & sleep 60; true` · tests `tests/calc.test.mjs`"), base: "main", minutes: 0.02, tmp });
    assert.equal(r.status, "fail");
    assert.equal(r.reason, "the fixed tree's run timed out after 0.02 minutes");
    assert.ok(Date.now() - started < 20000, `${Date.now() - started} ms`);
    assert.equal(spawnSync("pgrep", ["-f", "sleep 60 & sleep 60"]).status === 0, false);
    assert.equal(worktrees(dir), 1);
    // A killed run's worktree: registered with git and on disk.
    git(dir, "worktree", "add", "--detach", "--quiet", path.join(tmp, "devos-regression-base"), "main");
    assert.equal(worktrees(dir), 2);
    const again = await prove({ root: dir, line: regressionLine(LINE), base: "main", minutes: 1, tmp });
    assert.equal(again.status, "pass", again.reason);
    assert.equal(worktrees(dir), 1);
    assert.equal(existsSync(path.join(tmp, "devos-regression-base")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("regression.test.mjs (h) the base run uses the fix's lockfile, and only the named tests: the fix itself stays out", { skip: POSIX }, async () => {
  const dir = repo();
  const out = mkdtempSync(path.join(tmpdir(), "devos-regression-out-"));
  try {
    process.env.DEVOS_TEST_OUT = out;
    const line = regressionLine('- Regression: `cp package-lock.json src/calc.mjs "$DEVOS_TEST_OUT/" 2>/dev/null; mkdir -p "$DEVOS_TEST_OUT/$(basename "$PWD")"; mv "$DEVOS_TEST_OUT/package-lock.json" "$DEVOS_TEST_OUT/calc.mjs" "$DEVOS_TEST_OUT/$(basename "$PWD")/"; node --test tests/calc.test.mjs` · tests `tests/calc.test.mjs`');
    const r = await prove({ root: dir, line, base: "main", minutes: 1 });
    assert.equal(r.status, "pass", r.reason);
    assert.equal(readFileSync(path.join(out, "devos-regression-base", "package-lock.json"), "utf8"), '{ "lock": "fixed" }\n');
    assert.equal(readFileSync(path.join(out, "devos-regression-base", "calc.mjs"), "utf8"), "export const add = (a, b) => a - b;\n");
    // The fixed tree is HEAD's commit: an edit the job did not commit is not in it.
    assert.equal(readFileSync(path.join(out, "devos-regression-head", "calc.mjs"), "utf8"), "export const add = (a, b) => a + b;\n");
  } finally {
    delete process.env.DEVOS_TEST_OUT;
    rmSync(dir, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test("regression.test.mjs (i) the - Regression: line, fence-check and publish's required checks", async () => {
  assert.deepEqual(regressionLine(`## T07\n\n${LINE}\n`), { found: true, none: false, reason: "", command: "node --test tests/calc.test.mjs", tests: ["tests/calc.test.mjs"], errors: [] });
  assert.deepEqual(regressionLine("- Regression: none — only visible on a real phone"), { found: true, none: true, reason: "only visible on a real phone", command: "", tests: [], errors: [] });
  assert.deepEqual(regressionLine("- Layers: testing").found, false);
  assert.deepEqual(regressionLine("- Regression: none").errors, ["says `none` without its reason: `- Regression: none — <why no automated test can show the defect>`"]);
  assert.deepEqual(regressionLine("- Regression: `x` · tests `/a.ts` · `t/*.ts` · `t/b.ts` · `t/b.ts`").errors, [
    "test `/a.ts` must be relative to the repository root, without ..",
    "test `t/*.ts` must be one file, not a glob or a folder",
    "test `t/b.ts` is named twice",
  ]);
  const fence = (line) => `## T07 — Fix\n\n- Paths: \`src/**\` · \`tests/calc.test.mjs\`\n${line}\n\n### Done when\n- D1\n\n### Do NOT\n- x\n`;
  assert.deepEqual(checkFence(fence(LINE), "docs/fences/T07.md").filter((f) => f.includes("Regression")), []);
  assert.deepEqual(checkFence(fence("- Regression: `node --test e2e/x.test.mjs` · tests `e2e/x.test.mjs`"), "docs/fences/T07.md").filter((f) => f.includes("Regression")), [
    "the `- Regression:` test `e2e/x.test.mjs` is outside the `- Paths:` line (PR-118)",
  ]);
  assert.deepEqual(checkFence(fence("- Regression: npm test"), "docs/fences/T07.md").filter((f) => f.includes("Regression")).length, 1);
  const cfg = { required_checks: ["test"], stack: { toolchain: "go" } };
  assert.deepEqual(await requiredFor({ root, cfg, fenceText: fence(LINE), results: [] }), ["test", "regression"]);
  assert.deepEqual(await requiredFor({ root, cfg, fenceText: fence("- Regression: none — only visible on a real phone"), results: [] }), ["test"]);
  assert.deepEqual(await requiredFor({ root, cfg, fenceText: fence("- Regression: npm test"), results: [] }), ["test", "regression"]);
  assert.deepEqual(await requiredFor({ root, cfg, fenceText: fence(""), results: [] }), ["test"]);
  // A red proof is a failed required check (PR-08); a green one replaces it.
  const ci = { results: [{ name: "test", required: true, status: "pass" }], failed_required: [], all_required_passed: true };
  const red = withRegression(ci, "T07", { status: "fail", reason: "does not reproduce: the named test passes on the base too" });
  assert.deepEqual([red.all_required_passed, red.failed_required, red.results.at(-1).status], [false, ["regression"], "fail"]);
  const green = withRegression(red, "T07", { status: "pass", reason: "ok" });
  assert.deepEqual([green.all_required_passed, green.failed_required, green.results.filter((r) => r.name === "regression").length], [true, [], 1]);
});

/** A staged project on a fix branch, with the work job's ci-results.json, for the script as the work job runs it. */
function project(line) {
  const dir = mkdtempSync(path.join(tmpdir(), "devos-regression-project-"));
  const staged = spawnSync(process.execPath, [path.join(root, "tools", "stage.mjs"), dir], { encoding: "utf8", windowsHide: true });
  assert.equal(staged.status, 0, staged.stderr);
  const template = readFileSync(path.join(root, "payload", "templates", "devos", "project.json"), "utf8");
  const projectJson = { ...JSON.parse(template.replaceAll("__PROJECT_KEY__", "DEMO")), agents: chosenAgents() };
  writeFileSync(path.join(dir, "devos", "project.json"), `${JSON.stringify(projectJson, null, 2)}\n`);
  const config = spawnSync(process.execPath, [path.join(dir, "scripts", "devos", "config.mjs"), "--write"], { cwd: dir, encoding: "utf8", windowsHide: true });
  assert.equal(config.status, 0, config.stderr);
  mkdirSync(path.join(dir, "src"), { recursive: true });
  writeFileSync(path.join(dir, "src", "calc.mjs"), "export const add = (a, b) => a - b;\n");
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  git(dir, "checkout", "-q", "-b", "task/T07");
  writeFileSync(path.join(dir, "src", "calc.mjs"), "export const add = (a, b) => a + b;\n");
  mkdirSync(path.join(dir, "tests"), { recursive: true });
  writeFileSync(path.join(dir, "tests", "calc.test.mjs"), CALC_TEST.replace('import { two } from "dep";\n', "const two = 2;\n"));
  mkdirSync(path.join(dir, "docs", "fences"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "PHASES.md"), "| Task | Phase | Station | Name | Risk | Gate | Done | Verdict |\n|---|---|---|---|---|---|---|---|\n| T07 | E | 1 | Fix add | 2 | — | [ ] | — |\n");
  writeFileSync(path.join(dir, "docs", "fences", "T07.md"), `## T07 — Fix add\n\n- Paths: \`src/**\` · \`tests/calc.test.mjs\`\n${line}\n\n### Done when\n- D1\n\n### Do NOT\n- x\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "T07 a1: builder (work job)");
  mkdirSync(path.join(dir, ".devos"), { recursive: true });
  writeFileSync(path.join(dir, ".devos", "ci-results.json"), JSON.stringify({ results: [{ name: "test", required: true, status: "pass" }], failed_required: [], all_required_passed: true }));
  return dir;
}

test("regression.test.mjs (j) the work job's step: the report, the required check, and N/A without the line in the fence's head", { skip: POSIX }, () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "devos-regression-tmp-"));
  const run = (dir) => spawnSync(process.execPath, [SCRIPT, "--task", "T07", "--base", "main"], { cwd: dir, encoding: "utf8", env: { ...process.env, ...GIT_ENV, DEVOS_ROOT: dir, RUNNER_TEMP: tmp } });
  const dir = project(LINE);
  try {
    const r = run(dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^regression: PASS — the named test fails on the base and passes on the fixed tree$/m);
    const ci = JSON.parse(readFileSync(path.join(dir, ".devos", "ci-results.json"), "utf8"));
    assert.deepEqual([ci.all_required_passed, ci.results.at(-1).name, ci.results.at(-1).status, ci.results.at(-1).required], [true, "regression", "pass", true]);
    const report = readFileSync(path.join(dir, ".devos", "regression.md"), "utf8");
    assert.match(report, /^- \*\*PASS\*\*: the named test fails on the base and passes on the fixed tree\.$/m);
    assert.match(report, /^- This tree is unchanged: HEAD, its tree, the index, `git status` and \d+ files' hashes compared before and after; no temporary worktree left\.$/m);
    assert.equal(existsSync(path.join(dir, ".devos", "logs", "regression-base.log")), true);
    assert.equal(worktrees(dir), 1);
    // The evidence pack carries the report.
    const ev = spawnSync(process.execPath, [path.join(dir, "scripts", "devos", "evidence.mjs"), "--task", "T07", "--attempt", "1"], { cwd: dir, encoding: "utf8", env: { ...process.env, ...GIT_ENV, DEVOS_ROOT: dir } });
    assert.equal(ev.status, 0, ev.stderr);
    assert.match(readFileSync(path.join(dir, ".devos", "evidence.md"), "utf8"), /## Regression proof \(PR-118\)\n\n- \*\*PASS\*\*/);
    // No line: N/A, and ci-results.json untouched.
    writeFileSync(path.join(dir, "docs", "fences", "T07.md"), "## T07 — Fix add\n\n- Paths: `src/**`\n\n### Done when\n- D1\n\n### Do NOT\n- x\n");
    const before = readFileSync(path.join(dir, ".devos", "ci-results.json"), "utf8");
    const na = run(dir);
    assert.equal(na.status, 0, na.stderr);
    assert.match(na.stdout, /^regression: N\/A \(no - Regression: line\)$/m);
    assert.equal(readFileSync(path.join(dir, ".devos", "ci-results.json"), "utf8"), before);
    // A `- Regression:` bullet below the head (in the fence's prompt) is not the line, as for fence-check and publish.
    writeFileSync(path.join(dir, "docs", "fences", "T07.md"), "## T07 — Fix add\n\n- Paths: `src/**`\n\n### Prompt\n\n- Regression: the menu no longer opens\n\n### Done when\n- D1\n\n### Do NOT\n- x\n");
    const lower = run(dir);
    assert.equal(lower.status, 0, lower.stderr);
    assert.match(lower.stdout, /^regression: N\/A \(no - Regression: line\)$/m);
    assert.equal(readFileSync(path.join(dir, ".devos", "ci-results.json"), "utf8"), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("regression.test.mjs (k) a run stopped mid-proof removes its worktrees", { skip: POSIX }, async () => {
  const dir = project("- Regression: `sleep 60` · tests `tests/calc.test.mjs`");
  const tmp = mkdtempSync(path.join(tmpdir(), "devos-regression-tmp-"));
  try {
    const child = spawn(process.execPath, [SCRIPT, "--task", "T07", "--base", "main"], { cwd: dir, env: { ...process.env, ...GIT_ENV, DEVOS_ROOT: dir, RUNNER_TEMP: tmp }, stdio: "ignore" });
    const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve(code ?? signal)));
    const until = Date.now() + 20000;
    while (worktrees(dir) < 3 && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    assert.equal(worktrees(dir), 3);
    child.kill("SIGTERM");
    assert.equal(await exited, 143);
    assert.equal(worktrees(dir), 1);
    assert.equal(existsSync(path.join(tmp, "devos-regression-head")), false);
    assert.equal(existsSync(path.join(tmp, "devos-regression-base")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("regression.test.mjs (l) the work job runs the proof after every step that runs the project's code, before the evidence pack", () => {
  const work = readFileSync(path.join(root, "payload", "files", "dot-github", "workflows", "devos-work.yml"), "utf8");
  const at = (name) => work.indexOf(`      - name: ${name}\n`);
  for (const name of ["Checks (evidence for the reviewer)", "Screenshots for the reviewer's visual check (the local build)", "UI evidence and accessibility checks (PR-51)", "Production readiness (PR-88)", "Regression proof (PR-118)", "Evidence pack (PR-22)"]) assert.ok(at(name) > 0, name);
  assert.ok(at("Production readiness (PR-88)") < at("Regression proof (PR-118)") && at("Regression proof (PR-118)") < at("Evidence pack (PR-22)"));
  assert.ok(work.includes('        run: node scripts/devos/regression.mjs --task "$TASK"\n'));
});

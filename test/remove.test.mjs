import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mergeAgentFile, placeEngineFiles } from "../lib/adopt.mjs";
import { asideMoves, cutBlock, cutSection, isDocument, planRemove, settingGroups } from "../lib/remove.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// E85d (D-E19): the engine's version from package.json, so a release candidate's bump changes no line here
// (test/version.test.mjs names it).
const VERSION = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
const bin = path.join(root, "bin", "devos.mjs");
const windows = process.platform === "win32";
const SLUG = "acme/demo";

function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

function git(args, cwd) {
  return spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
}

function ok(args, cwd) {
  const result = git(args, cwd);
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

function initRepo(dir) {
  ok(["init", "-q", "-b", "main"], dir);
  for (const [key, value] of [["user.email", "devos@example.com"], ["user.name", "devos"], ["core.autocrlf", "false"], ["maintenance.auto", "false"], ["gc.auto", "0"]]) {
    ok(["config", key, value], dir);
  }
}

function commitAll(dir, message) {
  ok(["add", "-A"], dir);
  ok(["commit", "-q", "-m", message], dir);
}

// A gh on PATH that answers from a state file and logs every call: list commands print the state as JSON, a delete
// takes the name out of it, and anything else succeeds.
function writeGh(dir) {
  writeFileSync(path.join(dir, "gh.mjs"), `import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(process.env.DEVOS_GH_LOG, args.join(" ") + "\\n");
const file = process.env.DEVOS_GH_STATE;
const state = JSON.parse(readFileSync(file, "utf8"));
const kinds = { secret: "secrets", variable: "variables", label: "labels" };
const kind = kinds[args[0]];
if (kind && args[1] === "list") process.stdout.write(JSON.stringify(state[kind].map((name) => ({ name }))));
else if (kind && args[1] === "delete") {
  state[kind] = state[kind].filter((name) => name !== args[2]);
  writeFileSync(file, JSON.stringify(state));
} else if (args[0] === "api" && args[1] === "-X" && args[2] === "DELETE") {
  const id = Number(args[3].split("/").pop());
  state.rulesets = (state.rulesets ?? []).filter((row) => row.id !== id);
  writeFileSync(file, JSON.stringify(state));
} else if (args[0] === "api" && args[1].endsWith("/rulesets")) process.stdout.write(JSON.stringify(state.rulesets ?? []));
else if (args[0] === "pr" && args[1] === "create") process.stdout.write("https://github.com/acme/demo/pull/7\\n");
`);
  if (windows) writeFileSync(path.join(dir, "gh.cmd"), "@echo off\r\nnode \"%~dp0gh.mjs\" %*\r\n");
  else {
    writeFileSync(path.join(dir, "gh"), "#!/bin/sh\nexec node \"$(dirname \"$0\")/gh.mjs\" \"$@\"\n");
    chmodSync(path.join(dir, "gh"), 0o755);
  }
}

/** An installed, committed project; with `origin`, a GitHub-named origin that git reaches in a local bare repository. */
function stage({ origin = false, settings = null } = {}) {
  const parent = mkdtempSync(path.join(tmpdir(), "devos-remove-"));
  const project = path.join(parent, "project");
  const stubs = path.join(parent, "bin");
  mkdirSync(project);
  mkdirSync(stubs);
  initRepo(project);
  const installed = spawnSync(process.execPath, [bin, "install", project, "--key", "DEMO"], { encoding: "utf8", windowsHide: true });
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  mkdirSync(path.join(project, "docs", "fences"), { recursive: true });
  writeFileSync(path.join(project, "docs", "fences", "T01.md"), "## T01 — The first task\n");
  writeFileSync(path.join(project, "docs", "PHASES.md"), "# Phases\n");
  writeFileSync(path.join(project, "devos", "answers.json"), "{\"name\": \"Demo\"}\n");
  commitAll(project, "install");
  if (origin) {
    const bare = path.join(parent, "origin.git");
    ok(["init", "-q", "--bare", "-b", "main", bare], parent);
    ok(["remote", "add", "origin", `https://github.com/${SLUG}.git`], project);
    ok(["config", `url.${pathToFileURL(bare).href}.insteadOf`, `https://github.com/${SLUG}.git`], project);
    ok(["push", "-q", "-u", "origin", "main"], project);
  }
  writeGh(stubs);
  const log = path.join(parent, "gh-log.txt");
  const state = path.join(parent, "gh-state.json");
  writeFileSync(log, "");
  writeFileSync(state, JSON.stringify(settings ?? { secrets: [], variables: [], labels: [] }));
  // DEVOS_HOME: DEV_OS's folder on this computer, where its copy of a project for adoption is kept.
  const env = { ...process.env, PATH: `${stubs}${path.delimiter}${process.env.PATH}`, DEVOS_GH_LOG: log, DEVOS_GH_STATE: state, DEVOS_HOME: parent, GIT_TERMINAL_PROMPT: "0" };
  return { parent, project, log, state, env };
}

function devos(staged, args, input) {
  return spawnSync(process.execPath, [bin, "remove", ...args], { cwd: staged.project, encoding: "utf8", windowsHide: true, timeout: 180000, env: staged.env, input });
}

function names(dir, range) {
  return ok(["diff", "--name-only", range], dir).split(/\r?\n/).filter(Boolean).sort();
}

test("remove.test.mjs (a) the plan: what DEV_OS owns goes, its section and block are cut, and the documents are told apart", () => {
  const files = [
    { path: ".gitignore", sha256: "g" },
    { path: ".gitattributes", sha256: "t" },
    { path: "devos/a.md", sha256: "a" },
    { path: "devos/b.md", sha256: "b" },
    { path: "devos/c.md", sha256: "c" },
    { path: "scripts/devos/x.mjs", sha256: "x" },
    { path: "docs/method/AUTOMATION.md", sha256: "m" },
    { path: ".github/workflows/ci.yml", sha256: "w", at: ".github/workflows/devos-ci.yml" },
  ];
  const current = new Map([[".gitignore", "g"], [".gitattributes", "t"], ["devos/a.md", "a"], ["devos/b.md", "edited"], ["devos/c.md", null], ["scripts/devos/x.mjs", "edited"], ["docs/method/AUTOMATION.md", "m"], [".github/workflows/ci.yml", "w"]]);
  assert.deepEqual(planRemove(files, current), [
    { path: ".gitattributes", at: ".gitattributes", outcome: "remove" },
    { path: ".github/workflows/ci.yml", at: ".github/workflows/devos-ci.yml", outcome: "remove" },
    { path: ".gitignore", at: ".gitignore", outcome: "block" },
    { path: "devos/a.md", at: "devos/a.md", outcome: "remove" },
    { path: "devos/b.md", at: "devos/b.md", outcome: "remove" },
    { path: "devos/c.md", at: "devos/c.md", outcome: "gone" },
    { path: "docs/method/AUTOMATION.md", at: "docs/method/AUTOMATION.md", outcome: "document" },
    { path: "scripts/devos/x.mjs", at: "scripts/devos/x.mjs", outcome: "edited" },
  ]);
  assert.equal(planRemove(files, current, { documents: true }).find((item) => item.path === "docs/method/AUTOMATION.md").outcome, "remove");
  for (const file of ["docs/PRODUCT_BRIEF.md", "docs/OPEN_QUESTIONS.md", "docs/design/UI_ACCEPTANCE.md", "docs/fences/T01.md", "docs/reviews/T01-a1.md", "docs/method/PRECEDENTS.md"]) assert.equal(isDocument(file), true, file);
  for (const file of ["docs/journal.md", "README.md", "docs/before-adopt/decisions.md"]) assert.equal(isDocument(file), false, file);
  // DEV_OS's section, as devos adopt merges it, comes out whole.
  for (const own of ["@AGENTS.md\n", "# Our rules\n\nBe kind.\n"]) assert.equal(cutSection(mergeAgentFile(own, "DEV_OS's rules.\n")), own);
  assert.equal(cutSection(mergeAgentFile("", "DEV_OS's rules.\n")), "");
  assert.equal(cutSection("# Ours\n"), null);
  // DEV_OS's block, as devos adopt merges it, comes out whole, and lines after it stay.
  assert.equal(cutBlock("node_modules/\n.env\n\n# DEV_OS (added by devos adopt)\n.devos/\n*.key\n"), "node_modules/\n.env\n");
  assert.equal(cutBlock("a\n\n# DEV_OS (added by devos adopt)\n.devos/\n\nlater/\n"), "a\n\nlater/\n");
  assert.equal(cutBlock("# DEV_OS (added by devos adopt)\n.devos/\n"), "");
  assert.equal(cutBlock("node_modules/\n"), null);
  // The newest move of each file into docs/before-adopt/ counts.
  const log = "\nR100\0docs/decisions.md\0docs/before-adopt/decisions.md\0M\0README.md\0\nR087\0old/decisions.md\0docs/before-adopt/decisions.md\0R100\0.cursor/rules/00-project.mdc\0docs/before-adopt/cursor-rules/00-project.mdc\0";
  assert.deepEqual([...asideMoves(log)], [["docs/before-adopt/decisions.md", "docs/decisions.md"], ["docs/before-adopt/cursor-rules/00-project.mdc", ".cursor/rules/00-project.mdc"]]);
  const items = JSON.parse(readFileSync(path.join(root, "payload", "files", "devos", "setup.json"), "utf8")).items;
  const groups = settingGroups(items, {
    secrets: ["CURSOR_API_KEY", "ANTHROPIC_API_KEY_2", "DEVOS_PAT", "DEVOS_MEDIA_XAI_KEY", "DEVOS_OTHER", "VERCEL_TOKEN", "SUPABASE_DB_PASSWORD", "STRIPE_SECRET_KEY"],
    variables: ["DEVOS_PAUSED", "DEVOS_REPORTING", "MY_FLAG"],
    labels: ["devos:intake", "devos:needs-you", "bug"],
  });
  assert.deepEqual(groups, {
    secrets: ["ANTHROPIC_API_KEY_2", "CURSOR_API_KEY", "DEVOS_MEDIA_XAI_KEY", "DEVOS_OTHER", "DEVOS_PAT"],
    services: ["SUPABASE_DB_PASSWORD", "VERCEL_TOKEN"],
    variables: ["DEVOS_PAUSED", "DEVOS_REPORTING"],
    labels: ["devos:intake", "devos:needs-you"],
  });
});

test("remove.test.mjs (b) devos remove --local takes DEV_OS out on a branch devos/remove and keeps the project's documents and an edited file", () => {
  const staged = stage();
  try {
    for (const rel of ["devos/prompts/doctor.md", "scripts/devos/doctor.mjs"]) {
      const file = path.join(staged.project, ...rel.split("/"));
      writeFileSync(file, `${readFileSync(file, "utf8")}// A line of this project.\n`);
    }
    commitAll(staged.project, "edit");
    const refused = devos(staged, ["--local"], "no\n");
    assert.equal(refused.status, 0, refused.stdout + refused.stderr);
    assert.equal(refused.stdout.includes("devos remove: nothing was changed"), true, refused.stdout);
    assert.equal(git(["rev-parse", "--verify", "--quiet", "refs/heads/devos/remove"], staged.project).status, 1);
    const result = devos(staged, ["--local"], "yes\n");
    assert.equal(result.status, 0, result.stdout + result.stderr);
    for (const line of [
      "- keeps 1 DEV_OS file you edited: scripts/devos/doctor.mjs",
      "- keeps 8 documents DEV_OS wrote for the project, with docs/method/ that they cite: docs/ (8); devos remove --with-documents removes them too",
      "- keeps .gitignore: the project still uses it",
      "It commits this on a new branch devos/remove (--local: nothing is pushed).",
      "devos: branch devos/remove committed locally (--local). Merge it, then run devos remove again to clear what is left.",
    ]) assert.equal(result.stdout.includes(line), true, `${line}\n${result.stdout}`);
    assert.match(result.stdout, /devos remove: \d+ removed, 0 cut, 0 put back, 1 kept \(edited\), 8 documents kept\n/);
    assert.equal(ok(["branch", "--show-current"], staged.project).trim(), "main");
    assert.equal(ok(["status", "--porcelain"], staged.project), "");
    assert.equal(ok(["log", "-1", "--format=%s", "devos/remove"], staged.project).trim(), `DEV_OS remove (engine ${VERSION})`);
    // devos/ goes whole, an edit there too; the project is left with its own files and DEV_OS's documents.
    const left = ok(["ls-tree", "-r", "--name-only", "devos/remove"], staged.project).split(/\r?\n/).filter(Boolean).sort();
    const lock = JSON.parse(ok(["show", "main:devos/engine.lock.json"], staged.project));
    assert.deepEqual(left, [
      ".gitignore",
      "docs/PHASES.md",
      "docs/fences/T01.md",
      ...lock.files.filter((file) => file.path.startsWith("docs/method/")).map((file) => file.path),
      "scripts/devos/doctor.mjs",
    ].sort());
    assert.equal(readFileSync(staged.log, "utf8"), "");
    writeFileSync(path.join(staged.project, "note.txt"), "x\n");
    const dirty = devos(staged, ["--local"], "yes\n");
    assert.equal(dirty.status, 1);
    assert.equal(dirty.stdout.includes("devos: the working tree is not clean; commit or stash first"), true, dirty.stdout);
    rmSync(path.join(staged.project, "note.txt"));
    const again = devos(staged, ["--local"], "yes\n");
    assert.equal(again.status, 1);
    assert.equal(again.stdout.includes("devos: branch devos/remove already exists. If its pull request is merged, pull, delete the branch (git branch -D devos/remove) and run devos remove again; if not, merge or delete it first"), true, again.stdout);
    // --with-documents takes them too.
    ok(["branch", "-q", "-D", "devos/remove"], staged.project);
    const all = devos(staged, ["--local", "--with-documents", "--yes"], "");
    assert.equal(all.status, 0, all.stdout + all.stderr);
    assert.equal(all.stdout.includes("- removes 8 documents DEV_OS wrote for the project, with docs/method/ (--with-documents)"), true, all.stdout);
    assert.equal(all.stdout.includes("Go on? (yes/no) [no]: yes (--yes)"), true, all.stdout);
    assert.deepEqual(ok(["ls-tree", "-r", "--name-only", "devos/remove"], staged.project).split(/\r?\n/).filter(Boolean).sort(), [".gitignore", "scripts/devos/doctor.mjs"]);
  } finally {
    cleanup(staged.parent);
  }
});

test("remove.test.mjs (c) devos remove pushes devos/remove, opens its pull request and pauses the cycle", () => {
  const staged = stage({ origin: true });
  try {
    const result = devos(staged, [], "yes\n");
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes(`It commits this on a new branch devos/remove, opens a pull request on ${SLUG}, and pauses the cycle (DEVOS_PAUSED true) so it starts no new task.`), true, result.stdout);
    assert.equal(result.stdout.includes("devos: pull request opened; the cycle is paused. After you merge it, run devos remove again: it deletes what DEV_OS left on GitHub after you type yes."), true, result.stdout);
    assert.equal(ok(["ls-remote", "--heads", "origin", "devos/remove"], staged.project).includes("refs/heads/devos/remove"), true);
    const calls = readFileSync(staged.log, "utf8").split(/\r?\n/).filter(Boolean);
    assert.equal(calls.length, 2, calls.join("\n"));
    assert.equal(calls[0].startsWith("pr create --base main --head devos/remove --title Remove DEV_OS --body-file "), true, calls[0]);
    assert.equal(calls[1], `variable set DEVOS_PAUSED --body true --repo ${SLUG}`);
    const body = readFileSync(path.join(staged.project, ".git", "devos-remove-body.md"), "utf8");
    for (const needle of [`Remove DEV_OS (engine ${VERSION})`, "- scripts/devos/run-checks.mjs", "- devos/engine.lock.json", "- devos.config.json", "- .gitattributes", "kept, the documents DEV_OS wrote for the project and docs/method/ that they cite:\n", "- docs/method/PRECEDENTS.md", "- .gitignore — the project still uses it", "its `devos/*` and `task/*` branches, the ruleset devos-main"]) {
      assert.equal(body.includes(needle), true, needle);
    }
  } finally {
    cleanup(staged.parent);
  }
});

test("remove.test.mjs (d) after the merge, devos remove clears this computer after a yes, and GitHub (branches, ruleset, settings) after a typed yes", () => {
  const settings = {
    secrets: ["CURSOR_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "DEVOS_PAT", "VERCEL_TOKEN", "STRIPE_SECRET_KEY"],
    variables: ["DEVOS_PAUSED", "DEVOS_REPORTING", "DEVOS_STATE", "APP_REGION"],
    labels: ["devos:intake", "devos:needs-you", "bug"],
    rulesets: [{ id: 41, name: "devos-main" }, { id: 42, name: "release" }],
  };
  const staged = stage({ origin: true, settings });
  try {
    ok(["branch", "task/T01"], staged.project);
    ok(["push", "-q", "origin", "task/T01"], staged.project);
    const removed = devos(staged, ["--local", "--yes"], "");
    assert.equal(removed.status, 0, removed.stdout + removed.stderr);
    ok(["merge", "-q", "--ff-only", "devos/remove"], staged.project);
    ok(["branch", "-q", "-D", "devos/remove"], staged.project);
    mkdirSync(path.join(staged.project, ".devos", "logs"), { recursive: true });
    writeFileSync(path.join(staged.project, ".devos", "logs", "run.log"), "x\n");
    const copy = path.join(staged.parent, ".devos", "adopt", "acme__demo");
    mkdirSync(copy, { recursive: true });
    // --plan --json says what is left and changes nothing.
    const plan = devos(staged, ["--plan", "--json"], "");
    assert.equal(plan.status, 0, plan.stdout + plan.stderr);
    assert.deepEqual(JSON.parse(plan.stdout), {
      phase: "github",
      repository: SLUG,
      computer: { branches: ["task/T01"], folders: [path.join(staged.project, ".devos"), copy] },
      github: { branches: ["task/T01"], ruleset: "devos-main", secrets: ["CLAUDE_CODE_OAUTH_TOKEN", "CURSOR_API_KEY", "DEVOS_PAT"], variables: ["DEVOS_PAUSED", "DEVOS_REPORTING", "DEVOS_STATE"], labels: ["devos:intake", "devos:needs-you"], services: ["VERCEL_TOKEN"] },
    });
    assert.equal(readFileSync(staged.log, "utf8").includes("delete"), false);
    const kept = devos(staged, [], "no\nno\nno\n");
    assert.equal(kept.status, 0, kept.stdout + kept.stderr);
    for (const line of [
      "devos remove: DEV_OS is not installed in",
      "On this computer, DEV_OS left:",
      "- .devos/ in the project folder (its runs' files)",
      `- ${copy} (DEV_OS's copy of the project for adoption)`,
      "kept them on this computer",
      `On GitHub (${SLUG}), DEV_OS left:`,
      "- branches: task/T01 (their pull requests close with them)",
      "- the ruleset devos-main: it requires the devos/verdict check on every pull request into main, which nothing reports any more",
      "- secrets: CLAUDE_CODE_OAUTH_TOKEN, CURSOR_API_KEY, DEVOS_PAT",
      "- variables: DEVOS_PAUSED, DEVOS_REPORTING, DEVOS_STATE (DEVOS_REPORTING and DEVOS_STATE: the Control Tower link; deleting them ends it)",
      "- labels: devos:intake, devos:needs-you (removed from issues and pull requests too)",
      `kept DEV_OS's settings on ${SLUG}`,
      `gh api -X PUT repos/${SLUG}/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false; gh repo edit ${SLUG} --enable-wiki --enable-projects`,
      `Keys of your services that DEV_OS set up on ${SLUG}: VERCEL_TOKEN. Your product may still use them.`,
      "kept your services' keys",
    ]) assert.equal(kept.stdout.includes(line), true, `${line}\n${kept.stdout}`);
    assert.match(kept.stdout, /- the branch task\/T01 \([0-9a-f]+ install\)/);
    assert.equal(readFileSync(staged.log, "utf8").includes("delete"), false);
    const deleted = devos(staged, [], "yes\nyes\nno\n");
    assert.equal(deleted.status, 0, deleted.stdout + deleted.stderr);
    for (const line of ["deleted the branch task/T01 on this computer", "deleted .devos/", `deleted ${copy}`, "deleted the branch task/T01 on GitHub", "deleted the ruleset devos-main"]) {
      assert.equal(deleted.stdout.includes(line), true, `${line}\n${deleted.stdout}`);
    }
    assert.equal(existsSync(path.join(staged.project, ".devos")), false);
    assert.equal(existsSync(copy), false);
    assert.equal(git(["rev-parse", "--verify", "--quiet", "refs/heads/task/T01"], staged.project).status, 1);
    assert.equal(ok(["ls-remote", "--heads", "origin", "task/T01"], staged.project), "");
    const state = JSON.parse(readFileSync(staged.state, "utf8"));
    assert.deepEqual(state, { secrets: ["VERCEL_TOKEN", "STRIPE_SECRET_KEY"], variables: ["APP_REGION"], labels: ["bug"], rulesets: [{ id: 42, name: "release" }] });
    const deletes = readFileSync(staged.log, "utf8").split(/\r?\n/).filter((line) => line.includes(" delete ") || line.includes("DELETE"));
    assert.deepEqual(deletes, [
      `api -X DELETE repos/${SLUG}/rulesets/41`,
      `secret delete CLAUDE_CODE_OAUTH_TOKEN --repo ${SLUG}`,
      `secret delete CURSOR_API_KEY --repo ${SLUG}`,
      `secret delete DEVOS_PAT --repo ${SLUG}`,
      `variable delete DEVOS_PAUSED --repo ${SLUG}`,
      `variable delete DEVOS_REPORTING --repo ${SLUG}`,
      `variable delete DEVOS_STATE --repo ${SLUG}`,
      `label delete devos:intake --repo ${SLUG} --yes`,
      `label delete devos:needs-you --repo ${SLUG} --yes`,
    ]);
    // --yes never deletes the services' keys.
    const yes = devos(staged, ["--yes"], "");
    assert.equal(yes.status, 0, yes.stdout + yes.stderr);
    assert.equal(yes.stdout.includes(`kept the keys of your services on ${SLUG} (VERCEL_TOKEN): --yes never deletes them`), true, yes.stdout);
    const services = devos(staged, [], "yes\n");
    assert.equal(services.status, 0, services.stdout + services.stderr);
    assert.equal(services.stdout.includes("deleted secret VERCEL_TOKEN"), true, services.stdout);
    assert.deepEqual(JSON.parse(readFileSync(staged.state, "utf8")).secrets, ["STRIPE_SECRET_KEY"]);
    const clean = devos(staged, [], "");
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.equal(clean.stdout.includes(`devos remove: nothing of DEV_OS is left here or on ${SLUG}`), true, clean.stdout);
  } finally {
    cleanup(staged.parent);
  }
});

test("remove.test.mjs (e) an adoption that was never merged: its branch devos/adopt goes on this computer after yes, and on GitHub after a typed yes", () => {
  const parent = mkdtempSync(path.join(tmpdir(), "devos-remove-adopt-"));
  const project = path.join(parent, "project");
  const tree = path.join(parent, "tree");
  const stubs = path.join(parent, "bin");
  try {
    mkdirSync(project);
    mkdirSync(stubs);
    initRepo(project);
    writeFileSync(path.join(project, "README.md"), "# Demo\n");
    commitAll(project, "start");
    const bare = path.join(parent, "origin.git");
    ok(["init", "-q", "--bare", "-b", "main", bare], parent);
    ok(["remote", "add", "origin", `https://github.com/${SLUG}.git`], project);
    ok(["config", `url.${pathToFileURL(bare).href}.insteadOf`, `https://github.com/${SLUG}.git`], project);
    ok(["push", "-q", "-u", "origin", "main"], project);
    ok(["worktree", "add", "-q", "-b", "devos/adopt", tree, "HEAD"], project);
    writeFileSync(path.join(tree, "devos.txt"), "DEV_OS\n");
    ok(["add", "-A"], tree);
    ok(["commit", "-q", "-m", "DEV_OS adopt: Demo (engine 1.7.0)"], tree);
    ok(["push", "-q", "origin", "devos/adopt"], tree);
    writeGh(stubs);
    const log = path.join(parent, "gh-log.txt");
    const state = path.join(parent, "gh-state.json");
    writeFileSync(log, "");
    writeFileSync(state, JSON.stringify({ secrets: [], variables: [], labels: [] }));
    const env = { ...process.env, PATH: `${stubs}${path.delimiter}${process.env.PATH}`, DEVOS_GH_LOG: log, DEVOS_GH_STATE: state, DEVOS_HOME: parent, GIT_TERMINAL_PROMPT: "0" };
    const run = (input) => spawnSync(process.execPath, [bin, "remove", project], { cwd: parent, encoding: "utf8", windowsHide: true, timeout: 180000, env, input });
    const kept = run("no\nno\n");
    assert.equal(kept.status, 0, kept.stdout + kept.stderr);
    assert.match(kept.stdout, /- the branch devos\/adopt \([0-9a-f]+ DEV_OS adopt: Demo \(engine 1\.7\.0\)\)\n/);
    assert.equal(kept.stdout.includes("- branches: devos/adopt (their pull requests close with them)"), true, kept.stdout);
    assert.equal(git(["rev-parse", "--verify", "--quiet", "refs/heads/devos/adopt"], project).status, 0);
    const result = run("yes\nyes\n");
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("deleted the branch devos/adopt on this computer"), true, result.stdout);
    assert.equal(result.stdout.includes("deleted the branch devos/adopt on GitHub"), true, result.stdout);
    assert.equal(git(["rev-parse", "--verify", "--quiet", "refs/heads/devos/adopt"], project).status, 1);
    assert.equal(existsSync(tree), false);
    assert.equal(ok(["ls-remote", "--heads", "origin", "devos/adopt"], project), "");
    assert.equal(ok(["ls-remote", "--heads", "origin", "main"], project).includes("refs/heads/main"), true);
  } finally {
    cleanup(parent);
  }
});

test("remove.test.mjs (f) devos help, the README and the changelog name devos remove and its flags", () => {
  const help = spawnSync(process.execPath, [bin, "help"], { encoding: "utf8", windowsHide: true });
  assert.equal(help.status, 0);
  assert.equal(help.stdout.includes("devos upgrade [--local] [--pre]\ndevos remove [folder] [--local] [--with-documents] [--plan --json] [--yes]\n"), true, help.stdout);
  for (const args of [["--nope"], ["--json"], ["--plan"], ["--plan", "--json", "--yes"]]) {
    const usage = spawnSync(process.execPath, [bin, "remove", ...args], { encoding: "utf8", windowsHide: true });
    assert.deepEqual([usage.status, usage.stdout], [2, "devos remove [folder] [--local] [--with-documents] [--plan --json] [--yes]\n"], args.join(" "));
  }
  const readme = readFileSync(path.join(root, "README.md"), "utf8");
  assert.equal(readme.includes("| `devos remove [folder] [--local] [--with-documents] [--plan --json] [--yes]` | Takes DEV_OS out of a project, installed or adopted, at any version,"), true);
  const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
  assert.equal(changelog.includes("**`devos remove`**"), true);
  assert.equal(changelog.includes("- **`devos remove` takes the whole of DEV_OS out of a project.**"), true);
});

test("remove.test.mjs (g) an adopted project goes back to itself: DEV_OS's section and block cut, its files put back, the plan first", () => {
  const parent = mkdtempSync(path.join(tmpdir(), "devos-remove-adopted-"));
  const project = path.join(parent, "project");
  try {
    mkdirSync(project);
    initRepo(project);
    const own = { "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": "# How we work\n", ".gitignore": "node_modules/\n.env\n", "docs/decisions.md": "# Our decisions\n", ".cursor/rules/00-project.mdc": "---\nalwaysApply: true\n---\nOurs.\n", "src/index.ts": "export {};\n" };
    for (const [rel, text] of Object.entries(own)) {
      mkdirSync(path.dirname(path.join(project, rel)), { recursive: true });
      writeFileSync(path.join(project, rel), text);
    }
    commitAll(project, "start");
    // What devos adopt does: the files with DEV_OS's names set aside in a commit of their own, then DEV_OS beside the
    // project's files, its section and its block merged in, and its documents.
    mkdirSync(path.join(project, "docs", "before-adopt", "cursor-rules"), { recursive: true });
    ok(["mv", "docs/decisions.md", "docs/before-adopt/decisions.md"], project);
    ok(["mv", ".cursor/rules/00-project.mdc", "docs/before-adopt/cursor-rules/00-project.mdc"], project);
    ok(["commit", "-q", "-m", "DEV_OS adopt: 2 files with DEV_OS's names moved to docs/before-adopt/"], project);
    const placed = placeEngineFiles(project, "DEMO");
    assert.equal(placed.code, 0, JSON.stringify(placed));
    writeFileSync(path.join(project, "CLAUDE.md"), mergeAgentFile(own["CLAUDE.md"], "You are the reviewer surface.\n"));
    writeFileSync(path.join(project, "SETUP.md"), "# SETUP — demo\n\nGenerated by devos adopt from devos/setup.json.\n");
    writeFileSync(path.join(project, "docs", "DECISIONS.md"), "# Decisions\n");
    commitAll(project, "DEV_OS adopt: Demo (engine 1.14.0)");
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
    const remove = (args) => spawnSync(process.execPath, [bin, "remove", ...args], { cwd: project, encoding: "utf8", windowsHide: true, timeout: 180000, env });
    // The plan changes nothing.
    const plan = remove(["--plan", "--json"]);
    assert.equal(plan.status, 0, plan.stdout + plan.stderr);
    const value = JSON.parse(plan.stdout);
    assert.deepEqual([value.phase, value.lock, value.cut, value.restore, value.edited], ["files", true, [".gitignore", "CLAUDE.md"], [{ path: ".cursor/rules/00-project.mdc", from: "docs/before-adopt/cursor-rules/00-project.mdc" }], []]);
    assert.equal(value.remove.includes("SETUP.md") && value.remove.includes(".gitattributes") && value.remove.includes("devos.config.json") && value.remove.includes(".cursor/rules/00-project.mdc"), true, plan.stdout);
    assert.deepEqual(value.keep, [{ path: "docs/before-adopt/decisions.md", reason: "it was docs/decisions.md, and docs/DECISIONS.md stays there (devos remove --with-documents frees it)" }]);
    assert.equal(value.documents.remove, false);
    assert.equal(value.documents.paths.includes("docs/DECISIONS.md"), true);
    assert.equal(ok(["status", "--porcelain"], project), "");
    assert.equal(git(["rev-parse", "--verify", "--quiet", "refs/heads/devos/remove"], project).status, 1);
    const withDocuments = JSON.parse(remove(["--plan", "--json", "--with-documents"]).stdout);
    assert.deepEqual(withDocuments.restore.map((item) => item.path), [".cursor/rules/00-project.mdc", "docs/decisions.md"]);
    // The removal itself, with every document gone: the project is as it was before the adoption. With
    // core.ignorecase, as on Windows and macOS, docs/decisions.md comes back under its own letter case, not
    // docs/DECISIONS.md's, which the removal takes out beside it.
    ok(["config", "core.ignorecase", "true"], project);
    const result = remove(["--local", "--with-documents", "--yes"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("- cuts DEV_OS's part out of .gitignore, CLAUDE.md"), true, result.stdout);
    assert.equal(result.stdout.includes("- puts back 2 of your files from docs/before-adopt/: .cursor/rules/00-project.mdc, docs/decisions.md"), true, result.stdout);
    const left = ok(["ls-tree", "-r", "--name-only", "devos/remove"], project).split(/\r?\n/).filter(Boolean).sort();
    assert.deepEqual(left, Object.keys(own).sort());
    for (const [rel, text] of Object.entries(own)) assert.equal(ok(["show", `devos/remove:${rel}`], project), text, rel);
  } finally {
    cleanup(parent);
  }
});

test("remove.test.mjs (h) without an engine lock, every file at DEV_OS's own paths is listed and removed", () => {
  const staged = stage();
  try {
    ok(["rm", "-q", "devos/engine.lock.json"], staged.project);
    const edited = path.join(staged.project, "scripts", "devos", "doctor.mjs");
    writeFileSync(edited, `${readFileSync(edited, "utf8")}// A line of this project.\n`);
    commitAll(staged.project, "a copy without its lock");
    const result = devos(staged, ["--local", "--yes"], "");
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes(`devos remove: DEV_OS's files in ${staged.project}, without an engine lock`), true, result.stdout);
    assert.match(result.stdout, /- removes \d+ files at DEV_OS's own paths \(no lock tells one you edited, so here is each\):\n/);
    assert.equal(result.stdout.includes("\n  scripts/devos/doctor.mjs\n"), true, result.stdout);
    assert.equal(ok(["log", "-1", "--format=%s", "devos/remove"], staged.project).trim(), "DEV_OS remove (no engine lock)");
    const left = ok(["ls-tree", "-r", "--name-only", "devos/remove"], staged.project).split(/\r?\n/).filter(Boolean);
    assert.equal(left.some((file) => file.startsWith("scripts/") || file.startsWith("devos/") || file.startsWith(".github/") || file === "devos.config.json"), false, left.join("\n"));
    assert.equal(left.includes("docs/PHASES.md") && left.includes("docs/method/PRECEDENTS.md") && left.includes(".gitignore"), true, left.join("\n"));
  } finally {
    cleanup(staged.parent);
  }
});

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { agentLines, cleanup, githubCopy, stage } from "./harness.mjs";
import { AGENT_START, GATE_IMPORTS, PLAN_LABELS, adoptModules, adoptPullBody, askDeploy, asideStop, checkAdoptDocs, keepAside, keptAsideFolder, plainFile, publicText, requestOnlyRows, strayPaths } from "../lib/adopt.mjs";

// E36b (D-E13): from a confirmed brief, DEV_OS goes onto a new branch devos/adopt, made in a worktree outside the
// project, with the documents the AI tool writes and the baseline; the developer's checkout is never touched.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// E85d (D-E19): the engine's version from package.json, so a release candidate's bump changes no line here
// (test/version.test.mjs names it).
const VERSION = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
const bin = path.join(root, "bin", "devos.mjs");
// E79 (PR-99): the agent that writes the adoption, its model and its effort are the developer's.
// E88 (PR-111): the plan answered by --plan, so no run asks it; (ap) and (aq) ask it.
const AGENT = ["--plan", "request-only", "--agent", "claude:claude-opus-5-5", "--effort", "high"];
// E36c: before DEV_OS writes anything, the contract, the Control Tower link, and the cycle's agents as devos init asks
// them. E79: every agent, model and effort answered (agentLines), with no blueprint agent and nothing saved.
const asked = (link = "no") => `accept\n${link}\n${agentLines({ withBlueprint: false }).join("\n")}\n`;
const FILES = {
  "package.json": JSON.stringify({ name: "demo-app", scripts: { build: "next build", test: "vitest run" }, dependencies: { next: "15.0.0", react: "19.0.0" }, devDependencies: { typescript: "5.6.0", vitest: "2.0.0" } }, null, 2),
  "app/page.tsx": "export default function Page() {\n  return null;\n}\n",
  "src/lib/contact.ts": "export const mail = \"team@example.com\";\n",
  ".github/workflows/ci.yml": "name: ci\non: push\njobs: {}\n",
  ".gitignore": "node_modules\n.env\n",
  "docs/notes.md": "# Notes\n",
  "CLAUDE.md": "# Our own notes\nUse pnpm.\n",
};

function setUp(extra = {}, tools = []) {
  const staged = stage({ tools });
  const folder = staged.project;
  for (const [file, text] of Object.entries({ ...FILES, ...extra })) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), text);
  }
  const git = (args) => {
    const result = spawnSync("git", args, { cwd: folder, encoding: "utf8", windowsHide: true, env: staged.env });
    return { status: result.status, out: String(result.stdout ?? "") };
  };
  for (const args of [["init", "-q", "-b", "main"], ["config", "core.autocrlf", "false"], ["add", "-A"], ["commit", "-q", "-m", "the project"], ["remote", "add", "origin", "https://github.com/devtest/demo-app.git"]]) {
    assert.equal(git(args).status, 0, args.join(" "));
  }
  githubCopy(folder, "devtest/demo-app", staged.env);
  const run = (args, input, env = {}) => spawnSync(process.execPath, [bin, "adopt", ...args], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 300000,
    input,
    env: { ...staged.env, STUB_REPO: "full", ...env },
  });
  const rounds = () => {
    const log = path.join(staged.parent, "claude.log");
    return existsSync(log) ? readFileSync(log, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)) : [];
  };
  const toolRounds = () => {
    const log = path.join(staged.parent, "tool.log");
    return existsSync(log) ? readFileSync(log, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)) : [];
  };
  return { staged, folder, git, run, rounds, toolRounds };
}

function unchanged(t, head) {
  assert.equal(t.git(["rev-parse", "HEAD"]).out, head);
  assert.equal(t.git(["status", "--porcelain"]).out, "");
  assert.equal(t.git(["branch", "--show-current"]).out.trim(), "main");
  assert.equal(t.git(["worktree", "list"]).out.trim().split("\n").length, 1);
}

test("adopt-install.test.mjs (m) yes after the brief puts DEV_OS on devos/adopt in one commit, and the checkout stays as it was", () => {
  const t = setUp({ ".gitignore": "node_modules\n.env\n.claude/\ndocs/design/\n" });
  try {
    // The project's own hook would stop any commit; DEV_OS's commit does not run it.
    const hook = path.join(t.folder, ".git", "hooks", "pre-commit");
    writeFileSync(hook, "#!/bin/sh\nexit 1\n");
    chmodSync(hook, 0o755);
    const head = t.git(["rev-parse", "HEAD"]).out;
    const result = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}no\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes(`devos: nothing was pushed; devos/adopt stays on this computer. Run devos adopt --publish ${t.folder} when ready.\n`), true, result.stdout);
    assert.equal(result.stdout.includes("devos: committed although your .gitignore leaves them out: .claude/"), true, result.stdout);
    assert.equal(result.stdout.includes("Narrow your .gitignore, so later upgrades keep them too.\n"), true, result.stdout);
    assert.equal(result.stdout.includes(`devos: DEV_OS is on the branch devos/adopt of ${t.folder}, in one commit. The baseline holds 2 known findings of i18n, literals.\n`), true, result.stdout);
    assert.equal(result.stdout.includes("devos: your checkout is still on main, unchanged."), true, result.stdout);
    assert.equal(result.stdout.includes(".github/workflows/devos-ci.yml placed beside your own"), true, result.stdout);
    unchanged(t, head);
    assert.equal(t.git(["log", "-1", "--format=%s", "devos/adopt"]).out.trim(), `DEV_OS adopt: Demo App (engine ${VERSION})`);
    assert.equal(t.git(["rev-list", "--count", "main..devos/adopt"]).out.trim(), "1");
    const files = t.git(["diff", "--name-only", "main..devos/adopt"]).out.split("\n").filter(Boolean);
    for (const file of [".github/workflows/devos-ci.yml", ".github/workflows/ci.yml", ".gitignore", "CLAUDE.md", "devos/answers.json", "devos/baseline.json", "devos/engine.lock.json", "docs/PHASES.md", "docs/fences/T01.md", ".claude/settings.json"]) {
      assert.equal(files.includes(file), true, file);
    }
    assert.equal(files.some((file) => file.startsWith("app/") || file.startsWith("src/") || file.startsWith(".devos/")), false, files.join("\n"));
    assert.equal(t.git(["show", "devos/adopt:.github/workflows/ci.yml"]).out, "name: ci (project)\non: push\njobs: {}\n");
    assert.equal(t.git(["ls-tree", "-r", "--name-only", "devos/adopt", ".claude/agents"]).out.split("\n").filter(Boolean).length > 0, true);
    assert.equal(t.git(["ls-tree", "--name-only", "devos/adopt", "docs/design/UI_ACCEPTANCE.md"]).out, "docs/design/UI_ACCEPTANCE.md\n");
    assert.equal(t.git(["show", "devos/adopt:CLAUDE.md"]).out, `# Our own notes\nUse pnpm.\n\n${AGENT_START}\n# CLAUDE.md\n\nStub reviewer rules.\n<!-- devos:end -->\n`);
    assert.equal(t.git(["show", "devos/adopt:.claude/settings.json"]).out, readFileSync(path.join(root, "payload", "files", "dot-claude", "settings.json"), "utf8").replaceAll("\r\n", "\n"));
    // E65: the documents round of Claude Code runs no command and reaches no web page (devos writes the config and runs
    // the checks), reads only its folder and no secret file, and loads none of the project's settings or MCP servers.
    const docs = t.rounds().filter((round) => round.stdin.startsWith("# DEV_OS adoption: the documents of a project that already exists\n"));
    assert.equal(docs.length >= 1, true);
    for (const round of docs) {
      const at = round.args.indexOf("--allowedTools");
      assert.deepEqual(round.args.slice(at, at + 9).slice(0, 8), ["--allowedTools", "Read,Glob,Grep,Write,Edit", "--disallowedTools", "Bash,PowerShell,WebFetch,WebSearch", "--setting-sources", "user", "--strict-mcp-config", "--settings"]);
      const file = round.args[at + 8];
      assert.equal(path.basename(file), "claude-settings.json");
      assert.equal(path.basename(path.dirname(file)).endsWith(".fence"), true, file);
      assert.equal(JSON.parse(readFileSync(file, "utf8")).permissions.blockReadsOutsideWorkingDirectories, true);
      assert.equal(round.args.some((arg) => /WebFetch|WebSearch|Bash\(/.test(arg) && arg !== "Bash,PowerShell,WebFetch,WebSearch"), false);
    }
    const answers = JSON.parse(t.git(["show", "devos/adopt:devos/answers.json"]).out);
    assert.equal(answers.key, "DEMO-APP");
    assert.equal(answers.type, "saas");
    assert.deepEqual(answers.blueprint_agent, { tool: "claude", model: "claude-opus-5-5", effort: "high" });
    // E79 (PR-99): every round runs at the effort the developer gave (--effort high), never one of DEV_OS's.
    for (const round of t.rounds()) assert.deepEqual(round.args.slice(0, 5), ["-p", "--model", "claude-opus-5-5", "--effort", "high"], round.args.join(" "));
    assert.deepEqual(answers.adopted, { stage: "in-development", head: head.trim(), engine: VERSION, plan: "request-only" });
    assert.deepEqual([answers.contract_version, answers.registry_link, answers.attachments], ["2", false, []]);
    assert.equal(typeof JSON.parse(t.git(["show", "devos/adopt:devos/project.json"]).out).agents.reviewer.model, "string");
    // E89 (PR-112): no lockfile and no packageManager: npm, which ships with Node, and the run says so.
    assert.equal(JSON.parse(t.git(["show", "devos/adopt:devos/project.json"]).out).stack.package_manager, "npm");
    assert.equal(JSON.parse(t.git(["show", "devos/adopt:devos.config.json"]).out).stack.package_manager, "npm");
    assert.equal(result.stdout.includes("devos: no lockfile and no packageManager in package.json, so the checks use npm, which ships with Node (stack.package_manager in devos/project.json); commit package-lock.json, or set your own manager there\n"), true, result.stdout);
    assert.equal(t.git(["show", "devos/adopt:SETUP.md"]).out.startsWith("# SETUP — Demo App\n\nGenerated by devos adopt from devos/setup.json."), true);
    const baseline = JSON.parse(t.git(["show", "devos/adopt:devos/baseline.json"]).out);
    assert.deepEqual(Object.keys(baseline.guards), ["i18n", "literals"]);
    const done = t.rounds();
    assert.equal(done.length, 2);
    assert.equal(done[1].stdin.startsWith("# DEV_OS adoption: the documents of a project that already exists\n"), true, done[1].stdin.slice(0, 80));
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (n) a tool that changes the project's own files or an engine file, stages, commits or plants a folder stops the adoption, and nothing is kept", () => {
  for (const [mode, why] of [
    ["touch-code", "devos: claude changed files outside DEV_OS's documents: app/page.tsx\n"],
    ["touch-docs", "devos: claude changed files outside DEV_OS's documents: docs/method/AUTOMATION.md, docs/notes.md\n"],
    ["commit", "devos: claude moved the branch devos/adopt\n"],
    ["settings-dir", "devos: claude changed DEV_OS's engine files: .claude/settings.json\n"],
    ["hide-engine", "devos: claude changed DEV_OS's engine files: scripts/guards/lib.mjs\n"],
  ]) {
    const t = setUp();
    try {
      const head = t.git(["rev-parse", "HEAD"]).out;
      const result = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}`, { STUB_ADOPT: mode });
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.equal(result.stdout.includes(why), true, result.stdout);
      assert.equal(result.stdout.includes(`devos: nothing was kept: the branch devos/adopt is removed, and ${t.folder} is as it was\n`), true, result.stdout);
      unchanged(t, head);
      assert.equal(t.git(["branch", "--list", "devos/adopt"]).out, "");
    } finally {
      cleanup(t.staged.parent);
    }
  }
});

test("adopt-install.test.mjs (o) files of the project's with DEV_OS's names go aside on devos/adopt after a yes, and a no changes nothing; a tracked link where DEV_OS writes, or an older copy with a task under way, still stop it before the brief", () => {
  // E78: a project's own Claude Code settings and its own scope document, both with DEV_OS's names.
  const own = { ".claude/settings.json": "{\"permissions\":{\"allow\":[\"Bash(npm test)\"]}}\n", "docs/SCOPE.md": "# Our scope\n" };
  const plan = ".claude/settings.json → docs/before-adopt/claude/settings.json, docs/SCOPE.md → docs/before-adopt/SCOPE.md";
  const t = setUp(own);
  try {
    const head = t.git(["rev-parse", "HEAD"]).out;
    // The check names the moves, and its Ready line agrees with them.
    const check = t.run(["--check", t.folder]);
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.equal(check.stdout.includes(`Move aside: 2 files with DEV_OS's names, to docs/before-adopt/ on the adopt branch after your yes (${plan})\n`), true, check.stdout);
    assert.equal(check.stdout.endsWith("Ready: yes, once these 2 files are moved aside; devos adopt asks first. Nothing was changed.\n"), true, check.stdout);
    // No: nothing changes, and the command to go on later is named.
    const no = t.run([t.folder, ...AGENT], "no\n");
    assert.equal(no.status, 0, no.stdout + no.stderr);
    assert.equal(no.stdout.includes("  .claude/settings.json → docs/before-adopt/claude/settings.json\n  docs/SCOPE.md → docs/before-adopt/SCOPE.md\n"), true, no.stdout);
    assert.equal(no.stdout.includes("Move them aside on devos/adopt? (yes/no) [yes]: "), true, no.stdout);
    assert.equal(no.stdout.includes(`devos: nothing in ${t.folder} changed. When you are ready, devos adopt --move-aside ${t.folder} moves them aside on devos/adopt for you; or move them yourself, commit, then run devos adopt ${t.folder}.\n`), true, no.stdout);
    unchanged(t, head);
    assert.equal(t.git(["branch", "--list", "devos/adopt"]).out, "");
    assert.equal(t.rounds().length, 0);
    // Yes: the first commit on devos/adopt moves them aside, DEV_OS's files take their places, the checkout stays.
    const yes = t.run([t.folder, ...AGENT], `yes\nyes\nyes\n${asked()}no\n`);
    assert.equal(yes.status, 0, yes.stdout + yes.stderr);
    assert.equal(yes.stdout.includes(`devos: moved aside on devos/adopt, in a commit of their own: ${plan}\n`), true, yes.stdout);
    assert.equal(yes.stdout.includes(`devos: DEV_OS is on the branch devos/adopt of ${t.folder}, in two commits (your files moved aside, then DEV_OS).`), true, yes.stdout);
    unchanged(t, head);
    assert.equal(t.git(["rev-list", "--count", "main..devos/adopt"]).out.trim(), "2");
    assert.equal(t.git(["log", "-1", "--format=%s", "devos/adopt~1"]).out.trim(), "DEV_OS adopt: 2 files with DEV_OS's names moved to docs/before-adopt/");
    // The first commit holds the two moves and nothing else (git lists renames in its own order).
    assert.deepEqual(t.git(["diff", "--name-status", "-M", "main", "devos/adopt~1"]).out.split("\n").filter(Boolean).sort(), ["R100\t.claude/settings.json\tdocs/before-adopt/claude/settings.json", "R100\tdocs/SCOPE.md\tdocs/before-adopt/SCOPE.md"]);
    assert.equal(t.git(["show", "devos/adopt:docs/before-adopt/SCOPE.md"]).out, "# Our scope\n");
    assert.equal(t.git(["show", "devos/adopt:docs/before-adopt/claude/settings.json"]).out, own[".claude/settings.json"]);
    assert.equal(t.git(["show", "devos/adopt:.claude/settings.json"]).out, readFileSync(path.join(root, "payload", "files", "dot-claude", "settings.json"), "utf8").replaceAll("\r\n", "\n"));
    const answers = JSON.parse(t.git(["show", "devos/adopt:devos/answers.json"]).out);
    assert.deepEqual(answers.adopted.aside, [{ from: ".claude/settings.json", to: "docs/before-adopt/claude/settings.json" }, { from: "docs/SCOPE.md", to: "docs/before-adopt/SCOPE.md" }]);
    // The documents round has the rule that carries the moved files over.
    const docs = t.rounds().filter((round) => round.stdin.startsWith("# DEV_OS adoption: the documents of a project that already exists\n"));
    assert.equal(docs.length >= 1 && docs[0].stdin.includes("10. **Files moved aside.**"), true);
  } finally {
    cleanup(t.staged.parent);
  }
  const linked = setUp();
  try {
    // A link the repository tracks at devos/, made through the index so it works where links cannot be made.
    const blob = spawnSync("git", ["hash-object", "-w", "--stdin"], { cwd: linked.folder, input: "../elsewhere", encoding: "utf8", env: linked.staged.env }).stdout.trim();
    for (const args of [["update-index", "--add", "--cacheinfo", `120000,${blob},devos`], ["commit", "-q", "-m", "a link"], ["checkout", "--", "devos"]]) assert.equal(linked.git(args).status, 0, args.join(" "));
    const result = linked.run([linked.folder, ...AGENT], "yes\nyes\n");
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: these are links in your repository where DEV_OS writes: devos. Replace each with the folder or file it points to: git rm devos, put the folder or file in its place, git add devos, git commit -m \"Replace links where DEV_OS writes\", then run devos adopt again.\n"), true, result.stdout);
    assert.equal(linked.rounds().length, 0);
  } finally {
    cleanup(linked.staged.parent);
  }
  const copy = setUp({ "scripts/devos/runner.mjs": "export {};\n", ".github/workflows/devos-cycle.yml": "name: devos-cycle\non: push\njobs: {}\n", "docs/method/PRECEDENTS.md": "# Precedents\n\n**Live maximum: PR-39.**\n" });
  try {
    // E38: an older copy is adopted between tasks only.
    const result = copy.run([copy.folder, ...AGENT], "yes\nyes\n", { STUB_TASK_PULLS: JSON.stringify([{ number: 61, headRefName: "task/T21" }]) });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: devtest/demo-app has a task under way (task/T21, pull request #61); merge or close it first (gh pr merge 61 --repo devtest/demo-app --squash, or gh pr close 61 --repo devtest/demo-app), then run devos adopt again\n"), true, result.stdout);
    assert.equal(copy.rounds().length, 0);
    assert.equal(copy.git(["branch", "--list", "devos/adopt"]).out, "");
  } finally {
    cleanup(copy.staged.parent);
  }
});

test("adopt-install.test.mjs (p) no now keeps the brief, and devos adopt --install uses it later", () => {
  const t = setUp();
  try {
    const head = t.git(["rev-parse", "HEAD"]).out;
    const later = t.run([t.folder, ...AGENT], "yes\nno\n");
    assert.equal(later.status, 0, later.stdout + later.stderr);
    assert.equal(later.stdout.includes(`devos: nothing in ${t.folder} changed; add DEV_OS from this brief with devos adopt --install ${t.folder}\n`), true, later.stdout);
    unchanged(t, head);
    assert.equal(t.git(["branch", "--list", "devos/adopt"]).out, "");
    const installed = t.run(["--install", t.folder, ...AGENT], `${asked()}no\n`);
    assert.equal(installed.status, 0, installed.stdout + installed.stderr);
    assert.equal(t.git(["rev-list", "--count", "main..devos/adopt"]).out.trim(), "1");
    unchanged(t, head);
    const again = t.run(["--install", t.folder, ...AGENT], "");
    assert.equal(again.status, 1);
    assert.equal(again.stdout.includes(`devos: ${t.folder} already has a branch devos/adopt; delete it (git branch -D devos/adopt) or finish it, then run devos adopt --install again\n`), true, again.stdout);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (q) --install needs a confirmed brief for this commit and a default branch named main", () => {
  const t = setUp();
  try {
    const none = t.run(["--install", t.folder, ...AGENT], "");
    assert.equal(none.status, 1);
    assert.equal(none.stdout.includes(`devos: there is no confirmed brief for devtest/demo-app at this commit; run devos adopt ${t.folder} first\n`), true, none.stdout);
    const master = t.run([t.folder, ...AGENT], "yes\nyes\n", { STUB_DEFAULT_BRANCH: "master" });
    assert.equal(master.status, 1, master.stdout + master.stderr);
    assert.equal(master.stdout.includes("devos: DEV_OS works on a default branch named main, and devtest/demo-app's is master; rename it on GitHub (Settings → General → Default branch, or gh api -X POST repos/devtest/demo-app/branches/master/rename -f new_name=main), pull, then run devos adopt --install again\n"), true, master.stdout);
    assert.equal(t.git(["branch", "--list", "devos/adopt"]).out, "");
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (r) only DEV_OS's documents may change, devos writes only plain files, and modules map to the catalogue", () => {
  const kept = new Set(["docs/notes.md", "docs/method/AUTOMATION.md", "CLAUDE.md"]);
  const changed = ["docs/PHASES.md", "docs/fences/T01.md", "docs/notes.md", "docs/method/AUTOMATION.md", "docs/app/route.ts", "app/x -> docs/route.md", "docs/café.md", "docs/LINK.md", "CLAUDE.md", ".cursor/cli.json", "devos/project.json"];
  assert.deepEqual(strayPaths(changed, kept, { isLink: (file) => file === "docs/LINK.md" }), ["docs/notes.md", "docs/method/AUTOMATION.md", "docs/app/route.ts", "app/x -> docs/route.md", "docs/LINK.md", "CLAUDE.md", ".cursor/cli.json"]);
  assert.deepEqual(strayPaths(changed, kept, { allow: ["CLAUDE.md", ".cursor/cli.json"] }).includes("CLAUDE.md"), false);
  const tree = mkdtempSync(path.join(tmpdir(), "devos-plain-"));
  try {
    mkdirSync(path.join(tree, ".claude", "settings.json"), { recursive: true });
    writeFileSync(path.join(tree, "docs.md"), "x\n");
    assert.equal(plainFile(tree, "docs.md"), path.join(tree, "docs.md"));
    assert.equal(plainFile(tree, "new/folder/file.md"), path.join(tree, "new", "folder", "file.md"));
    assert.throws(() => plainFile(tree, ".claude/settings.json"), /not a plain file/);
    assert.throws(() => plainFile(tree, "docs.md/inner.md"), /not a plain file/);
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
  const modules = adoptModules({ database: ["prisma", "supabase"], auth: ["auth.js"], payments: ["stripe"], observability: ["sentry", "structured-logs"] });
  assert.equal(modules.database, "supabase");
  assert.equal(modules.auth, "none");
  assert.equal(modules.payments, "stripe");
  assert.equal(modules.observability, "sentry");
  assert.equal(modules.email, "none");
});

test("adopt-install.test.mjs (s) with Cursor, its kit writes DEV_OS's CLAUDE.md beside the project's, and DEV_OS's permissions are committed", () => {
  const t = setUp({}, ["agent"]);
  try {
    const head = t.git(["rev-parse", "HEAD"]).out;
    const brief = t.run([t.folder, ...AGENT], "yes\nno\n");
    assert.equal(brief.status, 0, brief.stdout + brief.stderr);
    const result = t.run(["--install", t.folder, "--agent", "cursor:grok-4.7"], `${asked()}no\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    unchanged(t, head);
    const [round] = t.toolRounds();
    assert.equal(round.args.at(-1), "Read the file .devos/blueprint-input.md in this folder and do exactly what it says.");
    assert.equal(round.input.startsWith("# DEV_OS adoption: the documents of a project that already exists\n"), true, round.input.slice(0, 80));
    const kit = JSON.parse(round.cli).permissions;
    assert.equal(kit.allow.includes("Write(.devos/adopt/CLAUDE.md)"), true);
    assert.equal(kit.allow.includes("Write(CLAUDE.md)"), false);
    assert.equal(kit.deny.includes("Write(CLAUDE.md)"), true);
    // E65: no shell in an adoption (the blueprint kit's Shell(node), Shell(ls) and Shell(cat) go), and no secret file read.
    assert.deepEqual(kit.allow.filter((rule) => rule.startsWith("Shell(")), []);
    assert.equal(kit.deny[0], "Shell(*)");
    for (const rule of ["WebFetch(*)", "Mcp(*:*)", "Read(**/.env)", "Read(**/.env.*)", "Read(**/*.pem)", "Read(**/.npmrc)", "Read(**/*.tfvars)"]) assert.equal(kit.deny.includes(rule), true, rule);
    assert.equal(t.git(["show", "devos/adopt:.cursor/cli.json"]).out, readFileSync(path.join(root, "payload", "files", "dot-cursor", "cli.json"), "utf8").replaceAll("\r\n", "\n"));
    assert.equal(t.git(["show", "devos/adopt:CLAUDE.md"]).out, `# Our own notes\nUse pnpm.\n\n${AGENT_START}\n# CLAUDE.md\n\nStub reviewer rules.\n<!-- devos:end -->\n`);
    assert.deepEqual(JSON.parse(t.git(["show", "devos/adopt:devos/answers.json"]).out).blueprint_agent, { tool: "cursor", model: "grok-4.7" });
  } finally {
    cleanup(t.staged.parent);
  }
});

/** A bare repository that receives the pushes meant for GitHub, while the origin stays a GitHub address. */
function bareOrigin(t) {
  const bare = path.join(t.staged.parent, "origin.git").replaceAll("\\", "/");
  assert.equal(spawnSync("git", ["init", "-q", "--bare", bare], { env: t.staged.env, windowsHide: true }).status, 0);
  assert.equal(t.git(["config", `url.${bare}.pushInsteadOf`, "https://github.com/devtest/demo-app.git"]).status, 0);
  return (ref) => String(spawnSync("git", ["--git-dir", bare, "rev-parse", "--verify", "--quiet", ref], { encoding: "utf8", env: t.staged.env, windowsHide: true }).stdout ?? "").trim();
}

function ghLines(t) {
  const log = path.join(t.staged.parent, "gh.log");
  return existsSync(log) ? readFileSync(log, "utf8").split(/\r?\n/).filter(Boolean) : [];
}

test("adopt-install.test.mjs (t) yes to push opens the pull request with a summary of the brief and sets the repository up, and starts no cycle", () => {
  const t = setUp();
  try {
    const remote = bareOrigin(t);
    const head = t.git(["rev-parse", "HEAD"]).out;
    const result = t.run([t.folder, ...AGENT], `yes\nyes\n${asked("yes")}yes\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("On devtest/demo-app: GitHub Actions may create and approve pull requests. The cycle needs it, and it applies to every workflow of the repository, yours too. Your workflows' default permissions stay read.\nLabels: devos:request, devos:method. Variables: DEVOS_REPORTING.\nKeys already on devtest/demo-app, which the cycle will use: "), true, result.stdout);
    assert.equal(result.stdout.includes("devos: the pull request is https://github.com/devtest/demo-app/pull/7\n"), true, result.stdout);
    assert.equal(result.stdout.includes("devos: devtest/demo-app is ready for DEV_OS. Review the pull request and merge it: https://github.com/devtest/demo-app/pull/7\n"), true, result.stdout);
    assert.equal(remote("refs/heads/devos/adopt"), t.git(["rev-parse", "devos/adopt"]).out.trim());
    assert.equal(remote("refs/heads/main"), "");
    unchanged(t, head);
    const gh = ghLines(t);
    assert.equal(gh.filter((line) => line.startsWith("pr create --repo devtest/demo-app --base main --head devos/adopt --title DEV_OS adopt: Demo App --body-file ")).length, 1);
    assert.equal(gh.includes("api -X PUT repos/devtest/demo-app/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=true"), true, gh.join("\n"));
    for (const name of ["devos:request", "devos:method"]) assert.equal(gh.some((line) => line.startsWith(`label create ${name} `)), true, name);
    assert.equal(gh.includes("variable set DEVOS_REPORTING --body on --repo devtest/demo-app"), true);
    assert.equal(gh.includes("variable set DEVOS_STATE --body on --repo devtest/demo-app"), true);
    assert.equal(gh.includes("variable set DEVOS_PAUSED --body false --repo devtest/demo-app"), true);
    assert.equal(gh.some((line) => /^(repo edit|repo create|workflow run)/.test(line)), false, gh.join("\n"));
    const bodies = readFileSync(path.join(t.staged.parent, "gh.log.bodies"), "utf8").split(/\r?\n/).filter(Boolean);
    assert.equal(bodies.length, 1);
    const body = JSON.parse(bodies[0]);
    for (const part of ["## What it is\n\nStub line for What it is.\n", "## Stage\n\nStub line for Stage.\n", "## The open work\n\nStub line for What is open.\n", "## What DEV_OS adds\n\nStub line for What DEV_OS will add.\n", "`devos/baseline.json`: the guards' findings on the code as it is (i18n, literals)", "(`SETUP.md` has the steps)"]) {
      assert.equal(body.includes(part), true, part);
    }
    for (const left of ["Risks", "Personal data", "Questions for you", "How it is built"]) assert.equal(body.includes(`Stub line for ${left}`), false, left);
    assert.equal(JSON.parse(t.git(["show", "devos/adopt:devos/answers.json"]).out).registry_link, true);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (u) no to push keeps the branch for devos adopt --publish, which only does what is missing; a declined contract writes nothing", () => {
  const t = setUp();
  try {
    const remote = bareOrigin(t);
    const kept = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}no\n`);
    assert.equal(kept.status, 0, kept.stdout + kept.stderr);
    assert.equal(remote("refs/heads/devos/adopt"), "");
    const published = t.run(["--publish", t.folder], "yes\n");
    assert.equal(published.status, 0, published.stdout + published.stderr);
    assert.equal(remote("refs/heads/devos/adopt"), t.git(["rev-parse", "devos/adopt"]).out.trim());
    // A fork's pull request from its own devos/adopt is never taken for this repository's.
    const sha = t.git(["rev-parse", "devos/adopt"]).out.trim();
    const pulls = [
      { url: "https://github.com/devtest/demo-app/pull/9", headRefOid: sha, isCrossRepository: true },
      { url: "https://github.com/devtest/demo-app/pull/7", headRefOid: sha, isCrossRepository: false },
    ];
    const again = t.run(["--publish", t.folder], "yes\n", { STUB_PULLS: JSON.stringify({ "devos/adopt": JSON.stringify(pulls) }) });
    assert.equal(again.status, 0, again.stdout + again.stderr);
    assert.equal(again.stdout.includes("devos: the pull request is https://github.com/devtest/demo-app/pull/7\n"), true, again.stdout);
    assert.equal(ghLines(t).filter((line) => line.startsWith("pr create ")).length, 1);
    const fork = t.run(["--publish", t.folder], "yes\n", { STUB_PULLS: JSON.stringify({ "devos/adopt": JSON.stringify(pulls.slice(0, 1)) }) });
    assert.equal(fork.status, 0, fork.stdout + fork.stderr);
    assert.equal(ghLines(t).filter((line) => line.startsWith("pr create ")).length, 2);
    // Without the names of the variables already there, nothing is set over them.
    const blind = t.run(["--publish", t.folder], "yes\n", { STUB_VARIABLES: "not json" });
    assert.equal(blind.status, 1, blind.stdout + blind.stderr);
    assert.equal(blind.stdout.includes(`devos: GitHub did not list the keys and variables already on devtest/demo-app; check that your gh account administers it (devos doctor), then run devos adopt --publish ${t.folder}\n`), true, blind.stdout);
    assert.equal(t.git(["worktree", "list"]).out.trim().split("\n").length, 1);
  } finally {
    cleanup(t.staged.parent);
  }
  const d = setUp();
  try {
    const head = d.git(["rev-parse", "HEAD"]).out;
    const declined = d.run([d.folder, ...AGENT], "yes\nyes\nno\n");
    assert.equal(declined.status, 1, declined.stdout + declined.stderr);
    assert.equal(declined.stdout.includes("devos: contract declined — nothing was written or sent\n"), true, declined.stdout);
    assert.equal(d.git(["branch", "--list", "devos/adopt"]).out, "");
    assert.equal(d.rounds().length, 1);
    unchanged(d, head);
  } finally {
    cleanup(d.staged.parent);
  }
});

test("adopt-install.test.mjs (v) the description keeps no path of this computer and notifies no one, and an empty answer never pushes", () => {
  const home = path.join(tmpdir(), "someone");
  assert.equal(publicText(`Built in ${home}/.devos/adopt/x and ${home.replaceAll("\\", "/")}/y; ask @alice or @org/team, mail a@b.c`, [home]), "Built in ~/.devos/adopt/x and ~/y; ask @\u200balice or @\u200borg/team, mail a@\u200bb.c");
  assert.equal(publicText("built in c:\\users\\me\\app", ["C:\\Users\\Me"]), "built in ~\\app");
  assert.equal(publicText("see /etc/x", ["/"]), "see /etc/x");
  const md = "## What it is\n\nA shop by @bob.\n\n## Risks\n\nThe admin route has no auth.\n\n## Personal data\n\nEmails.\n";
  const body = adoptPullBody({ name: "Demo `App`" }, md, { items: [{ title: "Reviewer key", names: ["CLAUDE_CODE_OAUTH_TOKEN"] }], guards: ["i18n"] });
  assert.equal(body.startsWith("This pull request adds DEV_OS to `Demo 'App'`, "), true, body);
  assert.equal(body.includes("A shop by @\u200bbob."), true);
  assert.equal(body.includes("- Reviewer key: `CLAUDE_CODE_OAUTH_TOKEN`"), true);
  for (const left of ["admin route", "Emails.", "## Risks", "## Personal data"]) assert.equal(body.includes(left), false, left);
  const t = setUp();
  try {
    const remote = bareOrigin(t);
    const kept = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}\n`);
    assert.equal(kept.status, 0, kept.stdout + kept.stderr);
    assert.equal(kept.stdout.includes("Type yes to push and open the pull request, or anything else to keep the branch on this computer: devos: nothing was pushed;"), true, kept.stdout);
    assert.equal(remote("refs/heads/devos/adopt"), "");
    assert.equal(ghLines(t).some((line) => /^(pr create|label create|variable set|secret set|api -X)/.test(line)), false, ghLines(t).join("\n"));
  } finally {
    cleanup(t.staged.parent);
  }
});

// E37: a project that deploys itself, and a project in production.
const DEPLOYS = {
  "vercel.json": "{}\n",
  ".github/workflows/deploy.yml": "name: deploy\non: push\njobs:\n  ship:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx vercel deploy --prod\n",
  "prisma/schema.prisma": "model Order {\n  id Int @id\n}\n",
  "src/lib/pay.ts": "import Stripe from \"stripe\";\nexport const client = Stripe;\n",
};
const GATED = [".github/workflows/deploy.yml", "vercel.json", "prisma/**", "src/lib/pay.ts"];

test("adopt-install.test.mjs (w) a project in production keeps its own deploy, and a change to its deploy, schema, sign-in or payment files stops at the gate", () => {
  const t = setUp(DEPLOYS);
  try {
    const remote = bareOrigin(t);
    const head = t.git(["rev-parse", "HEAD"]).out;
    const result = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}\nyes\n`, { STUB_STAGE: "production", STUB_VARIABLES: "[]" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("Your project deploys itself (vercel; deploy.yml). Who deploys main once DEV_OS is added?\n"), true, result.stdout);
    assert.equal(result.stdout.includes("devos: your own deploy stays as it is; DEV_OS never deploys\n"), true, result.stdout);
    assert.equal(result.stdout.includes(`devos: in production, a task that changes one of these 4 paths stops at your gate (PR-72): ${GATED.join(", ")}\n`), true, result.stdout);
    unchanged(t, head);
    const answers = JSON.parse(t.git(["show", "devos/adopt:devos/answers.json"]).out);
    assert.deepEqual([answers.deploy, answers.adopted.stage], ["own", "production"]);
    const project = JSON.parse(t.git(["show", "devos/adopt:devos/project.json"]).out);
    assert.deepEqual(project.reviewer.human_gate_paths_extra, GATED);
    assert.deepEqual(project.reviewer.deep_paths_extra, GATED);
    const config = JSON.parse(t.git(["show", "devos/adopt:devos.config.json"]).out);
    assert.deepEqual(config.reviewer.human_gate_paths, GATED);
    assert.equal(GATED.every((entry) => config.reviewer.deep_paths.includes(entry)), true, config.reviewer.deep_paths.join(", "));
    // DEV_OS's deploy stays off: its variable is never set, and the pull request says so.
    assert.equal(remote("refs/heads/devos/adopt"), t.git(["rev-parse", "devos/adopt"]).out.trim());
    assert.equal(ghLines(t).some((line) => line.startsWith("variable set DEVOS_VERCEL")), false, ghLines(t).join("\n"));
    const body = JSON.parse(readFileSync(path.join(t.staged.parent, "gh.log.bodies"), "utf8").split(/\r?\n/).filter(Boolean)[0]);
    assert.equal(body.includes("- Your deploy stays as it is: DEV_OS never deploys.\n"), true, body);
    assert.equal(body.includes("- In production, a task that changes your deploy, schema, sign-in or payment files stops for your review and merge (4 paths, `reviewer.human_gate_paths_extra` in `devos/project.json`).\n"), true, body);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (x) a project in development may choose DEV_OS's deploy; its critical paths are reviewed deep, with no gate", () => {
  const t = setUp(DEPLOYS);
  try {
    const remote = bareOrigin(t);
    const result = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}2\nyes\n`, { STUB_VARIABLES: "[]" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: DEV_OS will deploy main to Vercel. Turn off Vercel's own Git deploys of main, or both will deploy it\n"), true, result.stdout);
    assert.equal(result.stdout.includes("devos: in production"), false, result.stdout);
    assert.equal(JSON.parse(t.git(["show", "devos/adopt:devos/answers.json"]).out).deploy, "vercel");
    const project = JSON.parse(t.git(["show", "devos/adopt:devos/project.json"]).out);
    assert.equal(Object.hasOwn(project.reviewer, "human_gate_paths_extra"), false);
    assert.deepEqual(project.reviewer.deep_paths_extra, GATED);
    assert.deepEqual(JSON.parse(t.git(["show", "devos/adopt:devos.config.json"]).out).reviewer.human_gate_paths, []);
    assert.equal(remote("refs/heads/devos/adopt"), t.git(["rev-parse", "devos/adopt"]).out.trim());
    assert.equal(ghLines(t).includes("variable set DEVOS_VERCEL --body true --repo devtest/demo-app"), true, ghLines(t).join("\n"));
    const body = JSON.parse(readFileSync(path.join(t.staged.parent, "gh.log.bodies"), "utf8").split(/\r?\n/).filter(Boolean)[0]);
    assert.equal(body.includes("- DEV_OS deploys `main` to Vercel at the gates you sign (`devos-deploy.yml`). Turn off Vercel's own Git deploys of `main` before you merge, or both deploy it.\n"), true, body);
    assert.equal(body.includes("In production"), false, body);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (y) who deploys: none without a deploy, the project's own for any host but Vercel, and only 1 or 2 for Vercel", async () => {
  const survey = (deploy, deployWorkflows = []) => ({ automation: { deploy, deploy_workflows: deployWorkflows } });
  const reader = (lines) => async () => (lines.length > 0 ? lines.shift() : null);
  const quiet = console.log;
  const said = [];
  console.log = (line) => said.push(String(line));
  const write = process.stdout.write;
  process.stdout.write = () => true;
  try {
    assert.equal(await askDeploy(reader([]), survey([])), "none");
    assert.equal(await askDeploy(reader([]), survey(["netlify"], ["ship.yml"])), "own");
    assert.equal(said.includes("Your project deploys itself (netlify; ship.yml). DEV_OS keeps that as it is and never deploys."), true, said.join("\n"));
    assert.equal(await askDeploy(reader(["1"]), survey(["vercel"])), "own");
    assert.equal(await askDeploy(reader(["", "2"]), survey(["vercel"])), "own");
    assert.equal(await askDeploy(reader(["3", " 2 "]), survey(["vercel"])), "vercel");
    assert.equal(await askDeploy(reader(["3", "x", "yes"]), survey(["vercel"])), null);
    assert.equal(said.at(-1), "devos: no valid answer for the deploy; nothing was written or sent");
    assert.equal(await askDeploy(reader([]), survey(["vercel", "docker"])), null);
    assert.equal(said.at(-1), "devos: input ended before DEV_OS was added; nothing was written or sent");
    assert.equal(await askDeploy(reader([]), { ...survey(["vercel"]), repository: { devos_variables: ["DEVOS_VERCEL"] } }), "vercel");
    assert.equal(said.at(-1).startsWith("devos: DEVOS_VERCEL is set on the repository, so DEV_OS deploys main to Vercel."), true);
  } finally {
    console.log = quiet;
    process.stdout.write = write;
  }
  const md = "## What it is\n\nA shop.\n";
  const plain = adoptPullBody({ name: "Shop" }, md, {});
  for (const line of ["DEV_OS never deploys", "DEV_OS deploys `main`", "In production"]) assert.equal(plain.includes(line), false, line);
  assert.equal(adoptPullBody({ name: "Shop" }, md, { deploy: "own", gated: 1 }).includes("stops for your review and merge (1 path, `reviewer.human_gate_paths_extra`"), true);
});

// E38: an older copy of DEV_OS: the engine installed by hand long ago, with no engine lock, no devos/project.json and
// method files of its time, a devos.config.json of its own, and the project's documents.
function olderCopy(t) {
  const step = (args) => assert.equal(t.git(args).status, 0, args.join(" "));
  step(["rm", "-q", ".github/workflows/ci.yml", ".gitignore"]);
  const installed = spawnSync(process.execPath, [bin, "install", t.folder, "--key", "SHOP"], { encoding: "utf8", windowsHide: true, env: t.staged.env });
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  const at = (file) => path.join(t.folder, ...file.split("/"));
  const write = (file, text) => {
    mkdirSync(path.dirname(at(file)), { recursive: true });
    writeFileSync(at(file), text);
  };
  const config = JSON.parse(readFileSync(at("devos.config.json"), "utf8"));
  config.max_attempts = 4;
  config.reviewer.deep_paths = [...config.reviewer.deep_paths, "src/legacy/**"];
  delete config.check_timeout_minutes;
  for (const file of ["devos/engine.lock.json", "devos/project.json", "devos/engine.defaults.json", "devos/answers.json"]) rmSync(at(file), { force: true });
  write("devos.config.json", `${JSON.stringify(config, null, 2)}\n`);
  // Method files of the copy's time, and some the engine no longer ships.
  write("scripts/devos/verdict.mjs", `${readFileSync(at("scripts/devos/verdict.mjs"), "utf8")}// the copy's time\n`);
  write(".github/workflows/ci.yml", "name: ci\non: push\njobs: {}\n");
  write("scripts/devos/old-rules.mjs", "export const rules = [];\n");
  write(".github/workflows/devos-old.yml", "name: devos-old\non: push\njobs: {}\n");
  write("devos/prompts/old.md", "# Old prompt\n");
  // The project's own: its precedents, its security rule, its documents.
  const precedents = readFileSync(at("docs/method/PRECEDENTS.md"), "utf8");
  const row = precedents.split("\n").find((line) => line.startsWith("| PR-01 |"));
  write("docs/method/PRECEDENTS.md", `${precedents.replace(row, "| PR-01 | **Environment profile.** The shop builds on Linux with pnpm. | the shop |")}| PR-900 | **The shop's own ruling.** | the shop |\n`);
  write(".cursor/rules/10-security-data.mdc", "---\nalwaysApply: true\n---\n- The shop keeps no card numbers.\n");
  for (const file of ["PHASES.md", "GLOSSARY.md"]) write(`docs/${file}`, readFileSync(path.join(root, "test", "fixtures", "docs", file), "utf8"));
  write("docs/fences/T01.md", readFileSync(path.join(root, "test", "fixtures", "fences", "T01.md"), "utf8"));
  write("docs/reviews/T01-a1.md", "VERDICT: PASS\n");
  write("docs/method/CARRY_FORWARDS.md", "# Carry-forwards\n");
  step(["add", "-A"]);
  step(["commit", "-q", "-m", "the copy of DEV_OS"]);
}

test("adopt-install.test.mjs (z) an older copy of DEV_OS: its method files become the engine's, its documents and CLAUDE.md stay, and its settings become devos/project.json", () => {
  const t = setUp();
  try {
    olderCopy(t);
    const remote = bareOrigin(t);
    const head = t.git(["rev-parse", "HEAD"]).out;
    const result = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}yes\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("DEV_OS: older copy"), true, result.stdout);
    assert.match(result.stdout, /devos: an older copy of DEV_OS: 3 of its method files are now the engine's, and 3 it no longer ships are removed \(\.github\/workflows\/devos-old\.yml, devos\/prompts\/old\.md, scripts\/devos\/old-rules\.mjs\)\. Its documents stay, and its precedents file is kept at docs\/method\/before-adopt\/PRECEDENTS\.md\.\n/);
    assert.match(result.stdout, /devos: your devos\.config\.json became devos\/project\.json, with the 3 settings that differ from DEV_OS's defaults \((?=[^)]*max_attempts)(?=[^)]*scenario)(?=[^)]*reviewer\.deep_paths_extra)[^)]+\); devos\.config\.json is generated from it now\n/);
    unchanged(t, head);
    // Only the brief ran: the copy's documents are its own.
    assert.equal(t.rounds().length, 1);
    const show = (file) => t.git(["show", `devos/adopt:${file}`]).out;
    const shipped = (file) => readFileSync(path.join(root, "payload", "files", ...file.replace(/^\.github\//, "dot-github/").split("/")), "utf8").replaceAll("\r\n", "\n");
    for (const file of ["scripts/devos/verdict.mjs", ".github/workflows/ci.yml"]) assert.equal(show(file), shipped(file), file);
    const files = t.git(["ls-tree", "-r", "--name-only", "devos/adopt"]).out.split("\n");
    for (const file of ["scripts/devos/old-rules.mjs", ".github/workflows/devos-old.yml", "devos/prompts/old.md", ".github/workflows/devos-ci.yml", "docs/fences/T02.md"]) assert.equal(files.includes(file), false, file);
    for (const file of ["docs/PHASES.md", "docs/GLOSSARY.md", "docs/fences/T01.md", "docs/reviews/T01-a1.md", "docs/method/CARRY_FORWARDS.md", ".cursor/rules/10-security-data.mdc", "CLAUDE.md"]) {
      assert.equal(show(file), t.git(["show", `HEAD:${file}`]).out, file);
    }
    // The engine's precedents with the copy's PR-01; the copy's own beside them.
    const precedents = show("docs/method/PRECEDENTS.md");
    assert.equal(precedents.includes("| PR-01 | **Environment profile.** The shop builds on Linux with pnpm. | the shop |\n"), true);
    // E79: a number the engine has not used (PR-99 is the engine's own since 1.13.11).
    assert.equal(precedents.includes("PR-900"), false);
    assert.equal(precedents.includes("| PR-72 |"), true);
    assert.equal(show("docs/method/before-adopt/PRECEDENTS.md"), t.git(["show", "HEAD:docs/method/PRECEDENTS.md"]).out);
    const project = JSON.parse(show("devos/project.json"));
    assert.equal(project.project, "SHOP");
    assert.equal(project.max_attempts, 4);
    assert.deepEqual(project.reviewer.deep_paths_extra, ["src/legacy/**"]);
    assert.equal(typeof project.agents.reviewer.model, "string");
    const config = JSON.parse(show("devos.config.json"));
    assert.equal(config.max_attempts, 4);
    assert.equal(typeof config.check_timeout_minutes, "number");
    assert.equal(config.reviewer.deep_paths.includes(".github/**") && config.reviewer.deep_paths.includes("src/legacy/**"), true);
    assert.equal(JSON.parse(show("devos/engine.lock.json")).files.some((entry) => entry.path === ".github/workflows/ci.yml" && !entry.at), true);
    const answers = JSON.parse(show("devos/answers.json"));
    assert.equal(answers.key, "SHOP");
    // Its own settings: max_attempts, its deep path, and the scenario its old install wrote.
    assert.deepEqual(answers.adopted.copy, {
      replaced: [".github/workflows/ci.yml", "docs/method/PRECEDENTS.md", "scripts/devos/verdict.mjs"],
      removed: [".github/workflows/devos-old.yml", "devos/prompts/old.md", "scripts/devos/old-rules.mjs"],
      settings: answers.adopted.copy.settings,
      left: [],
      setup: [],
    });
    assert.deepEqual([...answers.adopted.copy.settings].sort(), ["max_attempts", "reviewer.deep_paths_extra", "scenario"]);
    // The pull request says what changed, and that the cycle goes on with the next open task.
    assert.equal(remote("refs/heads/devos/adopt"), t.git(["rev-parse", "devos/adopt"]).out.trim());
    const body = JSON.parse(readFileSync(path.join(t.staged.parent, "gh.log.bodies"), "utf8").split(/\r?\n/).filter(Boolean)[0]);
    for (const line of [
      "- DEV_OS's engine files in place of the older copy's: 3 of its method files are now the engine's (the diff shows each), and these it no longer ships are removed: `.github/workflows/devos-old.yml`, `devos/prompts/old.md`, `scripts/devos/old-rules.mjs`. Your documents, fences, reviews and carry-forwards stay as they are.\n",
      `- \`devos/project.json\`: the 3 settings of your \`devos.config.json\` that differ from DEV_OS's defaults (${answers.adopted.copy.settings.map((name) => `\`${name}\``).join(", ")}). \`devos.config.json\` is generated from it now.\n`,
      "- Your precedents file is kept at `docs/method/before-adopt/PRECEDENTS.md` for reference. DEV_OS's rulings bind from now on, with your PR-01; carry over any ruling of your own you still need.\n",
      "Merge it between tasks: with no task branch open and no `devos-cycle` run going.",
      "- `CLAUDE.md` stays as it is.\n",
      "The cycle goes on with the next open task in `docs/PHASES.md`",
    ]) assert.equal(body.includes(line), true, line);
    assert.equal(body.includes("fence `T01`"), false, body);
    assert.equal(result.stdout.includes("devos: after the merge, the supervisor starts your next open task within half an hour"), true, result.stdout);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (aa) an older copy: a link where devos writes, or a setting that would take away a rule, stops it before the brief; DEV_OS's CI placed beside stays beside", () => {
  const linked = setUp();
  try {
    olderCopy(linked);
    // Links the repository tracks, made through the index: the generated config, and where the copy's precedents go.
    const blob = spawnSync("git", ["hash-object", "-w", "--stdin"], { cwd: linked.folder, input: "../../elsewhere", encoding: "utf8", env: linked.staged.env }).stdout.trim();
    // Its CLAUDE.md is a link too, which is fine: an older copy's CLAUDE.md is never written.
    for (const args of [["rm", "-q", "--cached", "devos.config.json", "CLAUDE.md"], ["update-index", "--add", "--cacheinfo", `120000,${blob},devos.config.json`], ["update-index", "--add", "--cacheinfo", `120000,${blob},docs/method/before-adopt/PRECEDENTS.md`], ["update-index", "--add", "--cacheinfo", `120000,${blob},CLAUDE.md`], ["commit", "-q", "-m", "links"], ["checkout", "--", "devos.config.json", "docs/method/before-adopt/PRECEDENTS.md", "CLAUDE.md"]]) {
      assert.equal(linked.git(args).status, 0, args.join(" "));
    }
    const result = linked.run([linked.folder, ...AGENT], "yes\nyes\n");
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: these are links in your repository where DEV_OS writes: devos.config.json, docs/method/before-adopt/PRECEDENTS.md. Replace each with the folder or file it points to: git rm devos.config.json docs/method/before-adopt/PRECEDENTS.md, put the folder or file in its place, git add devos.config.json docs/method/before-adopt/PRECEDENTS.md, git commit -m \"Replace links where DEV_OS writes\", then run devos adopt again.\n"), true, result.stdout);
    assert.equal(linked.rounds().length, 0);
  } finally {
    cleanup(linked.staged.parent);
  }
  const unsafe = setUp();
  try {
    olderCopy(unsafe);
    const file = path.join(unsafe.folder, "devos.config.json");
    const config = JSON.parse(readFileSync(file, "utf8"));
    config.required_checks = null;
    config.reviewer.human_gate_paths = "none";
    writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
    for (const args of [["add", "-A"], ["commit", "-q", "-m", "settings"]]) assert.equal(unsafe.git(args).status, 0, args.join(" "));
    const result = unsafe.run([unsafe.folder, ...AGENT], "yes\nyes\n");
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: these settings of your devos.config.json would take away a rule of DEV_OS's: reviewer.human_gate_paths (a string, where DEV_OS has a list), required_checks (null, where DEV_OS has a list); remove them from devos.config.json, commit (git commit -am \"Settings DEV_OS keeps\"), then run devos adopt again\n"), true, result.stdout);
    assert.equal(unsafe.rounds().length, 0);
  } finally {
    cleanup(unsafe.staged.parent);
  }
  const beside = setUp();
  try {
    olderCopy(beside);
    // The copy keeps a CI of its own, with DEV_OS's placed beside it; its surfaces are its own too.
    writeFileSync(path.join(beside.folder, ".github", "workflows", "devos-ci.yml"), readFileSync(path.join(beside.folder, ".github", "workflows", "ci.yml"), "utf8"));
    writeFileSync(path.join(beside.folder, ".github", "workflows", "ci.yml"), "name: ci (project)\non: push\njobs: {}\n");
    const file = path.join(beside.folder, "devos.config.json");
    const config = JSON.parse(readFileSync(file, "utf8"));
    // A wider reviewer surface of its own, which must not carry over.
    config.surfaces.reviewer.allow = [...config.surfaces.reviewer.allow, "**"];
    writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
    for (const args of [["add", "-A"], ["commit", "-q", "-m", "its own CI"]]) assert.equal(beside.git(args).status, 0, args.join(" "));
    const result = beside.run([beside.folder, ...AGENT], `yes\nyes\n${asked()}no\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: your devos.config.json surfaces is left out: the role surfaces are DEV_OS's\n"), true, result.stdout);
    const show = (name) => beside.git(["show", `devos/adopt:${name}`]).out;
    assert.equal(show(".github/workflows/ci.yml"), "name: ci (project)\non: push\njobs: {}\n");
    assert.equal(show(".github/workflows/devos-ci.yml"), readFileSync(path.join(root, "payload", "files", "dot-github", "workflows", "ci.yml"), "utf8").replaceAll("\r\n", "\n"));
    const defaults = JSON.parse(readFileSync(path.join(root, "payload", "files", "devos", "engine.defaults.json"), "utf8"));
    assert.deepEqual(JSON.parse(show("devos.config.json")).surfaces, defaults.surfaces);
    assert.equal(Object.hasOwn(JSON.parse(show("devos/project.json")), "surfaces"), false);
    assert.deepEqual(JSON.parse(show("devos/answers.json")).adopted.copy.left, ["surfaces"]);
    assert.equal(JSON.parse(show("devos/engine.lock.json")).files.find((entry) => entry.path === ".github/workflows/ci.yml").at, ".github/workflows/devos-ci.yml");
  } finally {
    cleanup(beside.staged.parent);
  }
  const besideOnly = setUp();
  try {
    olderCopy(besideOnly);
    // DEV_OS's older CI beside, and no ci.yml at all: the engine's takes the older one's place, and no second runs.
    for (const args of [["mv", ".github/workflows/ci.yml", ".github/workflows/devos-ci.yml"], ["commit", "-q", "-m", "its CI beside"]]) assert.equal(besideOnly.git(args).status, 0, args.join(" "));
    const result = besideOnly.run([besideOnly.folder, ...AGENT], `yes\nyes\n${asked()}no\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const files = besideOnly.git(["ls-tree", "-r", "--name-only", "devos/adopt", ".github/workflows"]).out.split("\n");
    assert.equal(files.includes(".github/workflows/ci.yml"), false, files.join("\n"));
    assert.equal(besideOnly.git(["show", "devos/adopt:.github/workflows/devos-ci.yml"]).out, readFileSync(path.join(root, "payload", "files", "dot-github", "workflows", "ci.yml"), "utf8").replaceAll("\r\n", "\n"));
  } finally {
    cleanup(besideOnly.staged.parent);
  }
});

test("adopt-install.test.mjs (ab) the page's line marker follows the brief question, the run ends with its code, and the folder is unchanged", () => {
  const t = setUp();
  try {
    const head = t.git(["rev-parse", "HEAD"]).out;
    // E88 (PR-111): with no --plan, what DEV_OS plans is asked first, request-only preselected (an empty line). E79
    // (PR-99): with no --agent, the tool and model, then the effort, are asked next, with nothing chosen.
    const result = t.run([t.folder], "\nclaude claude-opus-5-5\nhigh\n\n", { DEVOS_UI: "1" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const asks = result.stdout.split(/\r?\n/).filter((line) => line.startsWith("::devos-ask ")).map((line) => JSON.parse(line.slice("::devos-ask ".length)));
    assert.deepEqual(asks.slice(0, 3).map((ask) => [ask.form, ask.title, ask.step, Object.hasOwn(ask, "default")]), [
      ["choice", "What DEV_OS plans", "brief", true],
      ["choice", "Adoption agent — writes the brief and the documents on this computer", "brief", false],
      ["choice", "Effort of claude · claude-opus-5-5 for the adoption", "brief", false],
    ]);
    assert.deepEqual([asks[0].options, asks[0].default], [[PLAN_LABELS["request-only"], PLAN_LABELS.open], 1]);
    assert.deepEqual(asks[2].options, ["low", "medium", "high", "xhigh", "max"]);
    assert.deepEqual(t.rounds()[0].args.slice(0, 5), ["-p", "--model", "claude-opus-5-5", "--effort", "high"]);
    const prompt = result.stdout.indexOf("Type yes to keep this brief");
    // E71: the marker carries the brief's form and its step; the answer is still one line.
    const marker = "::devos-ask {\"form\":\"brief\",";
    const at = result.stdout.indexOf(marker, prompt);
    assert.equal(prompt >= 0 && at > prompt, true, result.stdout);
    assert.equal(result.stdout.slice(at, result.stdout.indexOf("\n", at)).endsWith(",\"kind\":\"line\",\"step\":\"brief\"}"), true, result.stdout);
    assert.equal(result.stdout.trimEnd().endsWith(`::devos-step {"step":"done","code":${result.status}}`), true, result.stdout);
    unchanged(t, head);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (ac) a production adoption reads the project's source folders and gates a sign-in or payment import (PR-73)", () => {
  const t = setUp();
  try {
    const result = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}no\n`, { STUB_STAGE: "production", STUB_VARIABLES: "[]" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: DEV_OS's code checks read these folders too: app (guards.source_roots_extra in devos/project.json)\n"), true, result.stdout);
    const project = JSON.parse(t.git(["show", "devos/adopt:devos/project.json"]).out);
    assert.deepEqual(project.guards.source_roots_extra, ["app"]);
    assert.deepEqual(project.reviewer.human_gate_imports_extra, GATE_IMPORTS);
    assert.deepEqual(JSON.parse(t.git(["show", "devos/adopt:devos.config.json"]).out).guards.source_roots, ["src", "app"]);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (ad) E65: a documents round that fails its checks is repaired in a second round, fenced as the first", () => {
  const t = setUp();
  try {
    const result = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}no\n`, { STUB_MODE: "bad-fence-then-good" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: the documents after round 1 fail their checks:\n"), true, result.stdout);
    const docs = t.rounds().filter((round) => round.stdin.startsWith("# DEV_OS adoption: the documents of a project that already exists\n") || round.stdin.startsWith("Your documents and fence T01 are written"));
    assert.equal(docs.length, 2);
    const fenced = (round) => round.args.slice(round.args.indexOf("--allowedTools"), round.args.indexOf("--allowedTools") + 9);
    assert.deepEqual(fenced(docs[1]), fenced(docs[0]));
    assert.equal(fenced(docs[0])[8].endsWith(path.join("demo-app.fence", "claude-settings.json")), true, fenced(docs[0])[8]);
    assert.deepEqual([docs[0].args.includes("--continue"), docs[1].args.at(-1)], [false, "--continue"]);
    assert.equal(JSON.parse(t.git(["show", "devos/adopt:devos.config.json"]).out).project, "DEMO-APP");
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (ae) E65: a project that tracks the chosen tool's own configuration stops the adoption before the tool runs", () => {
  const t = setUp({ ".gemini/settings.json": "{\"mcpServers\":{}}\n" }, ["gemini"]);
  try {
    const head = t.git(["rev-parse", "HEAD"]).out;
    const stop = "devos: the project tracks .gemini/settings.json, which Gemini CLI would load and run while it writes the adoption; adopt with --agent claude, or remove it from the project first\n";
    const brief = t.run([t.folder, "--plan", "request-only", "--agent", "gemini:gemini-2.5-pro"], "");
    assert.equal(brief.status, 1, brief.stdout + brief.stderr);
    assert.equal(brief.stdout.endsWith(stop), true, brief.stdout);
    // A brief written with Claude Code, then the documents asked of Gemini: stopped before the contract.
    assert.equal(t.run([t.folder, ...AGENT], "yes\nno\n").status, 0);
    const install = t.run(["--install", t.folder, "--agent", "gemini:gemini-2.5-pro"], asked());
    assert.equal(install.status, 1, install.stdout + install.stderr);
    assert.equal(install.stdout.endsWith(stop), true, install.stdout);
    assert.deepEqual(t.toolRounds(), []);
    unchanged(t, head);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (ae) E71: in page mode each question has its form and step, the Keys step has names only, and the run ends with the pull request", () => {
  const t = setUp();
  try {
    bareOrigin(t);
    // Keep the brief, add DEV_OS now, accept, no link, every agent and effort (E79: none has a default), skip every
    // key, then push.
    const result = t.run([t.folder, ...AGENT], `yes\nyes\naccept\nno\n${agentLines({ withBlueprint: false }).join("\n")}\n${"\n".repeat(5)}yes\n`, { DEVOS_UI: "1" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const marks = result.stdout.split(/\r?\n/).filter((line) => line.startsWith("::devos-ask ") || line.startsWith("::devos-step "))
      .map((line) => ({ tag: line.slice(0, line.indexOf(" ")), body: JSON.parse(line.slice(line.indexOf(" ") + 1)) }));
    const asks = marks.filter((mark) => mark.tag === "::devos-ask").map((mark) => mark.body);
    const lines = asks.filter((ask) => ask.kind === "line");
    assert.deepEqual(lines.map((ask) => `${ask.step}:${ask.form}`), ["brief:brief", "brief:confirm", "contract:contract", "link:confirm",
      "agents:choice", "agents:choice", "agents:choice", "agents:choice", "agents:choice", "agents:choices", "agents:choices", "agents:choice", "agents:choice", "agents:confirm",
      "publish:confirm"]);
    assert.equal(lines[0].brief.startsWith("# Adoption brief\n"), true, lines[0].brief);
    assert.deepEqual([lines[0].round, lines[0].changes], [1, true]);
    assert.equal(lines[2].version, "2");
    assert.deepEqual([lines[3].choose, lines[3].yes, lines[3].no], [true, "yes", "no"]);
    assert.equal(lines[3].text[0].startsWith("Link this project to the DEV_OS Control Tower?"), true);
    // The reviewer's list is the whole list the terminal prints, in its order.
    const printed = result.stdout.slice(result.stdout.indexOf("Reviewer — reviews every task on GitHub\n"));
    const printedLines = printed.split(/\r?\n/).slice(1);
    const numbered = printedLines.filter((line) => /^ {2}\d+\) /.test(line));
    const first = printedLines.findIndex((line) => !/^ {2}\d+\) /.test(line));
    assert.deepEqual(lines[4].options, numbered.slice(0, first).map((line) => line.replace(/^ {2}\d+\) /, "")));
    // E79 (PR-99): no agent, model, effort, policy or yes/no is chosen for the developer.
    for (const ask of lines.slice(4, 14)) {
      assert.equal(Object.hasOwn(ask, "default"), false, ask.title);
      if (ask.form === "choices" && !ask.empty) assert.deepEqual(ask.defaults, [], ask.title);
    }
    assert.equal(lines[13].choose, true);
    assert.equal(lines[14].text[0], "Ready to push devos/adopt to devtest/demo-app (private) and open its pull request into main.");
    // E72: the push also comes as names and counts for the page's card.
    const summary = lines[14].summary;
    assert.deepEqual(Object.keys(summary), ["slug", "visibility", "branch", "defaults", "labels", "variables", "present", "upload", "later"]);
    assert.deepEqual([summary.slug, summary.visibility, summary.branch, summary.upload], ["devtest/demo-app", "private", "devos/adopt", []]);
    // Keys: asked one by one with their step; the overview has names and where to get them, never a value.
    const keys = asks.filter((ask) => ask.kind === "key");
    assert.equal(keys.length > 0 && keys.every((ask) => ask.step === "keys" && !("value" in ask)), true, JSON.stringify(keys));
    const steps = marks.filter((mark) => mark.tag === "::devos-step" && mark.body.step === "adopt").map((mark) => mark.body);
    assert.deepEqual(steps.map((step) => step.at), ["brief", "write", "keys", "publish", "finish"]);
    const overview = steps[2];
    assert.equal(overview.keys.length >= keys.length, true);
    for (const key of overview.keys) assert.deepEqual(Object.keys(key), ["name", "where", "optional", "present"]);
    assert.deepEqual(keys.map((ask) => ask.name), overview.keys.filter((key) => !key.present).map((key) => key.name));
    assert.equal(Array.isArray(overview.host), true);
    const end = steps[4].result;
    assert.deepEqual([end.pushed, end.pr, end.slug], [true, "https://github.com/devtest/demo-app/pull/7", "devtest/demo-app"]);
    assert.deepEqual(end.later, keys.map((ask) => ask.name));
    assert.deepEqual(summary.later, end.later);
    if (end.ready) assert.deepEqual([end.first, end.start], ["T01", "gh workflow run devos-cycle.yml --repo devtest/demo-app"]);
    else assert.equal(Array.isArray(end.missing) && end.missing.length > 0, true, JSON.stringify(end));
    assert.equal(result.stdout.trimEnd().endsWith("::devos-step {\"step\":\"done\",\"code\":0}"), true);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (af) E73 (PR-97): an older copy keeps its own settings in docs/setup-items.json and the production address its deploy smoke-tested", () => {
  const t = setUp();
  try {
    olderCopy(t);
    const at = (file) => path.join(t.folder, ...file.split("/"));
    const write = (file, text) => {
      mkdirSync(path.dirname(at(file)), { recursive: true });
      writeFileSync(at(file), text);
    };
    // The copy's settings say nothing of its deploy: its own workflow smoke-tested production at a fixed address.
    const config = JSON.parse(readFileSync(at("devos.config.json"), "utf8"));
    delete config.deploy;
    write("devos.config.json", `${JSON.stringify(config, null, 2)}\n`);
    write(".github/workflows/devos-deploy.yml", "name: devos-deploy\non: workflow_dispatch\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n    steps:\n      - name: Smoke test\n        env:\n          URL: ${{ (inputs.target || 'production') == 'production' && (vars.SHOP_URL || 'https://shop.example.com') || steps.d.outputs.url }}\n        run: echo \"$URL\"\n");
    // Its devos/setup.json: DEV_OS's items of its time, one with a name of its own, two items of its own, and an
    // old method item whose name DEV_OS still lists.
    const engine = JSON.parse(readFileSync(path.join(root, "payload", "files", "devos", "setup.json"), "utf8"));
    const items = engine.items.map((item) => (item.id === "supabase-vercel" ? { ...item, names: [...item.names, "SUPABASE_SECRET_KEY"] } : item));
    items.push(
      { id: "shop-url", title: "The shop's address (OIDC audience)", kind: "vercel", names: ["SHOP_URL"], when: ["var:DEVOS_VERCEL"], blocks: "deploy", steps: ["Vercel → Production: SHOP_URL."] },
      { id: "shop-app-var", title: "The shop's GitHub App is installed", kind: "variable", names: ["SHOP_GITHUB_APP"], value: "true", when: ["always"], blocks: "none", level: "recommended", steps: ["Repository variable SHOP_GITHUB_APP = true."] },
      { id: "old-pat", title: "The old PAT item", kind: "secret", names: ["DEVOS_PAT"], when: ["method"], blocks: "none", steps: ["Old steps."] },
    );
    write("devos/setup.json", `${JSON.stringify({ $comment: "the copy's", items }, null, 2)}\n`);
    // Its docs/setup-items.json already has one item: that one stays as it is.
    write("docs/setup-items.json", `${JSON.stringify({ $comment: "the shop's own", items: [{ id: "shop-app-var", title: "Kept as the shop wrote it", kind: "variable", names: ["SHOP_GITHUB_APP"], value: "true", blocks: "none", steps: ["As written."] }] }, null, 2)}\n`);
    const step = (args) => assert.equal(t.git(args).status, 0, args.join(" "));
    step(["add", "-A"]);
    step(["commit", "-q", "-m", "the copy's own settings"]);
    const remote = bareOrigin(t);
    const head = t.git(["rev-parse", "HEAD"]).out;
    const result = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}yes\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    unchanged(t, head);
    assert.equal(result.stdout.includes("devos: 2 settings of your own from devos/setup.json are kept in docs/setup-items.json, which the setup check reads (supabase-vercel-own, shop-url)\n"), true, result.stdout);
    assert.equal(result.stdout.includes("devos: your devos-deploy.yml smoke-tested production at https://shop.example.com; DEV_OS's does the same from deploy.probe production and deploy.production_url_fallback in devos/project.json\n"), true, result.stdout);
    const show = (file) => t.git(["show", `devos/adopt:${file}`]).out;
    // DEV_OS's own devos/setup.json; the copy's own items after the shop's, each with only its own names.
    assert.equal(show("devos/setup.json"), readFileSync(path.join(root, "payload", "files", "devos", "setup.json"), "utf8").replaceAll("\r\n", "\n"));
    const own = JSON.parse(show("docs/setup-items.json"));
    assert.equal(own.$comment, "the shop's own");
    assert.deepEqual(own.items.map((item) => [item.id, item.names]), [["shop-app-var", ["SHOP_GITHUB_APP"]], ["supabase-vercel-own", ["SUPABASE_SECRET_KEY"]], ["shop-url", ["SHOP_URL"]]]);
    assert.equal(own.items[0].title, "Kept as the shop wrote it");
    assert.deepEqual(own.items[2], items.find((item) => item.id === "shop-url"));
    // The production address it smoke-tested, as DEV_OS's settings.
    const project = JSON.parse(show("devos/project.json"));
    assert.deepEqual(project.deploy, { probe: "production", production_url_fallback: "https://shop.example.com" });
    const generated = JSON.parse(show("devos.config.json"));
    assert.deepEqual([generated.deploy.probe, generated.deploy.production_url_fallback, generated.deploy.probe_paths], ["production", "https://shop.example.com", ["/"]]);
    const answers = JSON.parse(show("devos/answers.json"));
    assert.deepEqual(answers.adopted.copy.setup, ["supabase-vercel-own", "shop-url"]);
    assert.equal(answers.adopted.copy.settings.includes("deploy.probe") && answers.adopted.copy.settings.includes("deploy.production_url_fallback"), true);
    // The pull request names both.
    assert.equal(remote("refs/heads/devos/adopt"), t.git(["rev-parse", "devos/adopt"]).out.trim());
    const body = JSON.parse(readFileSync(path.join(t.staged.parent, "gh.log.bodies"), "utf8").split(/\r?\n/).filter(Boolean)[0]);
    assert.equal(body.includes("- `docs/setup-items.json`: the 2 settings of your own from your `devos/setup.json` (`supabase-vercel-own`, `shop-url`), which DEV_OS's does not list. The setup check reads them with DEV_OS's (PR-97).\n"), true, body);
    assert.equal(body.includes("`deploy.production_url_fallback`"), true, body);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (ag) --move-aside says yes without asking, --install later moves what was agreed, and the pull request lists each move", () => {
  const t = setUp({ ".cursor/rules/00-project.mdc": "---\nalwaysApply: true\n---\nOur rule.\n", "docs/DECISIONS.md": "# Our decisions\n", "docs/GLOSSARY.md": "# Our terms\n" });
  try {
    const head = t.git(["rev-parse", "HEAD"]).out;
    const brief = t.run([t.folder, "--move-aside", ...AGENT], "yes\nno\n");
    assert.equal(brief.status, 0, brief.stdout + brief.stderr);
    assert.equal(brief.stdout.includes("aside on devos/adopt? (yes/no)"), false, brief.stdout);
    assert.equal(brief.stdout.includes("devos: these 3 go aside on devos/adopt when DEV_OS is added, in a commit of their own; your checkout stays as it is\n"), true, brief.stdout);
    unchanged(t, head);
    const installed = t.run(["--install", t.folder, ...AGENT], `${asked()}no\n`);
    assert.equal(installed.status, 0, installed.stdout + installed.stderr);
    assert.equal(installed.stdout.includes("devos: moved aside on devos/adopt, in a commit of their own: .cursor/rules/00-project.mdc → docs/before-adopt/cursor-rules/00-project.mdc, docs/DECISIONS.md → docs/before-adopt/DECISIONS.md, docs/GLOSSARY.md → docs/before-adopt/GLOSSARY.md\n"), true, installed.stdout);
    assert.equal(t.git(["rev-list", "--count", "main..devos/adopt"]).out.trim(), "2");
    assert.equal(t.git(["show", "devos/adopt:docs/before-adopt/cursor-rules/00-project.mdc"]).out, "---\nalwaysApply: true\n---\nOur rule.\n");
    assert.equal(t.git(["show", "devos/adopt:docs/before-adopt/DECISIONS.md"]).out, "# Our decisions\n");
    assert.equal(t.git(["show", "devos/adopt:docs/before-adopt/GLOSSARY.md"]).out, "# Our terms\n");
    unchanged(t, head);
  } finally {
    cleanup(t.staged.parent);
  }
  // Without a yes, the stop names the command; the pull request lists each move and where the settings went.
  assert.equal(asideStop([{ from: "docs/DECISIONS.md", to: "docs/before-adopt/DECISIONS.md" }], "/work/shop"), "devos: this file of yours has a name of DEV_OS's: docs/DECISIONS.md. Run devos adopt --move-aside /work/shop to move it to docs/before-adopt/ on the branch devos/adopt (your checkout stays as it is), or move it yourself, commit, then run devos adopt /work/shop.");
  const body = adoptPullBody({ name: "Shop" }, "", { aside: [{ from: ".claude/settings.json", to: "docs/before-adopt/claude/settings.json" }, { from: "docs/GLOSSARY.md", to: "docs/before-adopt/GLOSSARY.md" }, { from: 3 }] });
  assert.equal(body.includes("- Your files with DEV_OS's names, moved aside in this branch's first commit so nothing is lost: `.claude/settings.json` → `docs/before-adopt/claude/settings.json`, `docs/GLOSSARY.md` → `docs/before-adopt/GLOSSARY.md`. DEV_OS's documents carry over what still holds from them. `docs/before-adopt/` stays for reference: delete it when you no longer need it.\n"), true, body);
  assert.equal(body.includes("- Your Claude Code settings are at `docs/before-adopt/claude/settings.json`. Copy what you still need into `.claude/settings.local.json`"), true, body);
  assert.equal(adoptPullBody({ name: "Shop" }, "", {}).includes("moved aside"), false);
});

test("adopt-install.test.mjs (ah) E80: files with DEV_OS's names that git ignores go aside after the same yes: a copy on devos/adopt, the originals kept outside the project, and the pull cannot overwrite them", () => {
  const ours = { "docs/DECISIONS.md": "# Our decisions\nUse the Coptic alphabet table.\n", "docs/GLOSSARY.md": "# Our terms\n" };
  const t = setUp({ ".gitignore": "node_modules\n.env\ndocs/DECISIONS.md\ndocs/GLOSSARY.md\n", ".cursor/rules/00-project.mdc": "---\nalwaysApply: true\n---\nOur rule.\n", ...ours });
  try {
    const head = t.git(["rev-parse", "HEAD"]).out;
    assert.equal(t.git(["ls-files", "docs/DECISIONS.md", "docs/GLOSSARY.md"]).out, "");
    const plan = ".cursor/rules/00-project.mdc → docs/before-adopt/cursor-rules/00-project.mdc, docs/DECISIONS.md → docs/before-adopt/DECISIONS.md (not in git: devos commits a copy, and keeps yours outside the project), docs/GLOSSARY.md → docs/before-adopt/GLOSSARY.md (not in git: devos commits a copy, and keeps yours outside the project)";
    // The survey lists all three as moves, and nothing stops the adoption.
    const check = t.run(["--check", t.folder]);
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.equal(check.stdout.includes(`Move aside: 3 files with DEV_OS's names, to docs/before-adopt/ on the adopt branch after your yes (${plan})\n`), true, check.stdout);
    assert.equal(check.stdout.endsWith("Ready: yes, once these 3 files are moved aside; devos adopt asks first. Nothing was changed.\n"), true, check.stdout);
    // An earlier adoption's kept file is never cleared by a new brief, and never overwritten.
    const base = path.join(t.staged.env.DEVOS_HOME, ".devos", "adopt", "devtest__demo-app", "before-adopt");
    mkdirSync(path.join(base, "docs"), { recursive: true });
    writeFileSync(path.join(base, "docs", "DECISIONS.md"), "# Kept before\n");
    // The same single yes, then the brief, the agents and no push.
    const yes = t.run([t.folder, ...AGENT], `yes\nyes\nyes\n${asked()}no\n`);
    assert.equal(yes.status, 0, yes.stdout + yes.stderr);
    assert.equal(yes.stdout.includes("The pull request lists each move, and your checkout stays as it is, except that the 2 files git does not track (docs/DECISIONS.md, docs/GLOSSARY.md) leave it once DEV_OS is committed on devos/adopt, for "), true, yes.stdout);
    assert.equal(yes.stdout.includes(`devos: moved aside on devos/adopt, in a commit of their own: ${plan}\n`), true, yes.stdout);
    // The first commit: the tracked rule renamed, and the two copies added with their very bytes.
    assert.deepEqual(t.git(["diff", "--name-status", "-M", "main", "devos/adopt~1"]).out.split("\n").filter(Boolean).sort(), [
      "A\tdocs/before-adopt/DECISIONS.md", "A\tdocs/before-adopt/GLOSSARY.md", "R100\t.cursor/rules/00-project.mdc\tdocs/before-adopt/cursor-rules/00-project.mdc",
    ]);
    for (const [file, text] of Object.entries(ours)) assert.equal(t.git(["show", `devos/adopt:docs/before-adopt/${path.basename(file)}`]).out, text, file);
    // DEV_OS's own glossary takes the name, committed although the project's .gitignore leaves it out.
    assert.equal(t.git(["ls-tree", "--name-only", "devos/adopt", "docs/GLOSSARY.md"]).out.trim(), "docs/GLOSSARY.md");
    const answers = JSON.parse(t.git(["show", "devos/adopt:devos/answers.json"]).out);
    assert.deepEqual(answers.adopted.aside, [
      { from: ".cursor/rules/00-project.mdc", to: "docs/before-adopt/cursor-rules/00-project.mdc" },
      { from: "docs/DECISIONS.md", to: "docs/before-adopt/DECISIONS.md", untracked: true },
      { from: "docs/GLOSSARY.md", to: "docs/before-adopt/GLOSSARY.md", untracked: true },
    ]);
    // Once DEV_OS is committed, the originals leave the checkout for the staging folder, byte for byte; the earlier
    // kept file stays, and the new one takes the next free name.
    assert.equal(keptAsideFolder("devtest/demo-app").endsWith(path.join(".devos", "adopt", "devtest__demo-app", "before-adopt")), true);
    assert.equal(yes.stdout.includes(`devos: your files that git did not track are out of ${t.folder} now, so the pull of DEV_OS's merge cannot overwrite them; they are kept in ${base}:\n  docs/DECISIONS.md → ${path.join(base, "docs", "DECISIONS.md")}.2\n  docs/GLOSSARY.md → ${path.join(base, "docs", "GLOSSARY.md")}\n`), true, yes.stdout);
    assert.equal(yes.stdout.includes("devos: your checkout is still on main, and only the files that git did not track left it.\n"), true, yes.stdout);
    for (const file of Object.keys(ours)) assert.equal(existsSync(path.join(t.folder, ...file.split("/"))), false, file);
    assert.equal(readFileSync(path.join(base, "docs", "DECISIONS.md"), "utf8"), "# Kept before\n");
    assert.equal(readFileSync(`${path.join(base, "docs", "DECISIONS.md")}.2`, "utf8"), ours["docs/DECISIONS.md"]);
    assert.equal(readFileSync(path.join(base, "docs", "GLOSSARY.md"), "utf8"), ours["docs/GLOSSARY.md"]);
    unchanged(t, head);
    // The merge, as a pull of it would bring it: DEV_OS's documents in place, and the project's own in before-adopt.
    assert.equal(t.git(["merge", "-q", "--ff-only", "devos/adopt"]).status, 0);
    assert.equal(readFileSync(path.join(t.folder, "docs", "before-adopt", "DECISIONS.md"), "utf8"), ours["docs/DECISIONS.md"]);
    assert.equal(readFileSync(path.join(t.folder, "docs", "before-adopt", "GLOSSARY.md"), "utf8"), ours["docs/GLOSSARY.md"]);
    assert.equal(readFileSync(path.join(t.folder, "docs", "GLOSSARY.md"), "utf8") === ours["docs/GLOSSARY.md"], false);
  } finally {
    cleanup(t.staged.parent);
  }
  // A file that changed after devos copied it stays where it is; the pull request names the files that were not in git.
  const dir = mkdtempSync(path.join(tmpdir(), "devos-keep-"));
  try {
    mkdirSync(path.join(dir, "project", "docs"), { recursive: true });
    writeFileSync(path.join(dir, "project", "docs", "GLOSSARY.md"), "# Changed\n");
    const kept = keepAside(path.join(dir, "project"), [{ from: "docs/GLOSSARY.md", sha256: "0".repeat(64) }], path.join(dir, "kept"));
    assert.deepEqual(kept, { kept: [], failed: [{ from: "docs/GLOSSARY.md", why: "it changed after devos copied it" }] });
    assert.equal(readFileSync(path.join(dir, "project", "docs", "GLOSSARY.md"), "utf8"), "# Changed\n");
    assert.equal(existsSync(path.join(dir, "kept")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const body = adoptPullBody({ name: "Shop" }, "", { aside: [{ from: "docs/DECISIONS.md", to: "docs/before-adopt/DECISIONS.md", untracked: true }] });
  assert.equal(body.includes("`docs/DECISIONS.md` → `docs/before-adopt/DECISIONS.md` (it was not in git: this is the copy from the computer that adopted the project)."), true, body);
  assert.equal(body.includes("- The files that were not in git left the adopting computer's checkout once this branch was committed, and are kept on that computer under `~/.devos/adopt/`, so pulling this merge cannot overwrite them.\n"), true, body);
  assert.equal(asideStop([{ from: "docs/DECISIONS.md", to: "docs/before-adopt/DECISIONS.md", untracked: true }], "/work/shop").includes("(your checkout stays as it is, except that what git does not track leaves it for a copy kept on this computer)"), true);
});

test("adopt-install.test.mjs (ai) E81: committed documents whose names differ from DEV_OS's only in letter case go aside under their own names, after the same yes", () => {
  const ours = { "docs/decisions.md": "# Our decisions\nADR-001: Arabic first.\n", "docs/glossary.md": "# Our terms\n" };
  const t = setUp({ ".cursor/rules/00-project.mdc": "---\nalwaysApply: true\n---\nOur rule.\n", ...ours });
  try {
    const head = t.git(["rev-parse", "HEAD"]).out;
    const note = (devos) => ` (its name differs from DEV_OS's ${devos} only in letter case, and Windows and macOS read the two as one file)`;
    const plan = `.cursor/rules/00-project.mdc → docs/before-adopt/cursor-rules/00-project.mdc, docs/decisions.md → docs/before-adopt/decisions.md${note("docs/DECISIONS.md")}, docs/glossary.md → docs/before-adopt/glossary.md${note("docs/GLOSSARY.md")}`;
    const check = t.run(["--check", t.folder]);
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.equal(check.stdout.includes(`Move aside: 3 files with DEV_OS's names, to docs/before-adopt/ on the adopt branch after your yes (${plan})\n`), true, check.stdout);
    const yes = t.run([t.folder, ...AGENT], `yes\nyes\nyes\n${asked()}no\n`);
    assert.equal(yes.status, 0, yes.stdout + yes.stderr);
    assert.equal(yes.stdout.includes(`devos: moved aside on devos/adopt, in a commit of their own: ${plan}\n`), true, yes.stdout);
    // All three are committed, so all three are renamed in the first commit, and nothing leaves the checkout.
    assert.deepEqual(t.git(["diff", "--name-status", "-M", "main", "devos/adopt~1"]).out.split("\n").filter(Boolean).sort(), [
      "R100\t.cursor/rules/00-project.mdc\tdocs/before-adopt/cursor-rules/00-project.mdc", "R100\tdocs/decisions.md\tdocs/before-adopt/decisions.md", "R100\tdocs/glossary.md\tdocs/before-adopt/glossary.md",
    ]);
    const answers = JSON.parse(t.git(["show", "devos/adopt:devos/answers.json"]).out);
    assert.deepEqual(answers.adopted.aside, [
      { from: ".cursor/rules/00-project.mdc", to: "docs/before-adopt/cursor-rules/00-project.mdc" },
      { from: "docs/decisions.md", to: "docs/before-adopt/decisions.md", case: "docs/DECISIONS.md" },
      { from: "docs/glossary.md", to: "docs/before-adopt/glossary.md", case: "docs/GLOSSARY.md" },
    ]);
    // The branch holds one name in each case pair: DEV_OS's glossary, and the project's beside it in before-adopt.
    const names = t.git(["ls-tree", "-r", "--name-only", "devos/adopt"]).out.split("\n").filter(Boolean);
    assert.deepEqual(names.filter((name) => name.toLowerCase() === "docs/glossary.md"), ["docs/GLOSSARY.md"]);
    assert.deepEqual(names.filter((name) => name.toLowerCase() === "docs/decisions.md"), []);
    assert.equal(yes.stdout.includes("that git did not track"), false, yes.stdout);
    unchanged(t, head);
    for (const [file, text] of Object.entries(ours)) assert.equal(readFileSync(path.join(t.folder, ...file.split("/")), "utf8"), text, file);
    assert.equal(t.git(["merge", "-q", "--ff-only", "devos/adopt"]).status, 0);
    for (const [file, text] of Object.entries(ours)) assert.equal(readFileSync(path.join(t.folder, "docs", "before-adopt", path.basename(file)), "utf8"), text, file);
    const body = adoptPullBody({ name: "Shop" }, "", { aside: answers.adopted.aside });
    assert.equal(body.includes("`docs/glossary.md` → `docs/before-adopt/glossary.md` (its name differed from DEV_OS's `docs/GLOSSARY.md` only in letter case)"), true, body);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (aj) E81: a guard that crashes on a document goes back to the tool, and the next round repairs it", () => {
  const t = setUp();
  try {
    const result = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}no\n`, { STUB_MODE: "bad-glossary-then-good" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: the documents after round 1 fail their checks:\n"), true, result.stdout);
    assert.match(result.stdout, /\nguard:naming guard crashed: docs\/GLOSSARY\.md §3 /);
    const docs = t.rounds().filter((round) => round.stdin.startsWith("# DEV_OS adoption: the documents of a project that already exists\n") || round.stdin.startsWith("Your documents and fence T01 are written"));
    assert.equal(docs.length, 2);
    assert.equal(docs[1].stdin.includes("guard:naming guard crashed: docs/GLOSSARY.md §3 "), true, docs[1].stdin);
    assert.equal(t.git(["rev-parse", "--verify", "--quiet", "devos/adopt"]).status, 0);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (ak) E81: after a stop the brief and the answers stay; a try again after a fix committed in the project asks two yes, and nothing twice", () => {
  const t = setUp();
  try {
    const kept = t.run([t.folder, ...AGENT], "yes\nno\n");
    assert.equal(kept.status, 0, kept.stdout + kept.stderr);
    const brief = path.join(t.staged.env.DEVOS_HOME, ".devos", "adopt", "devtest__demo-app", "brief");
    // The documents round fails: the branch goes, the brief and the answers stay, and the last line says how to go on.
    const stopped = t.run([t.folder, "--install", ...AGENT], asked(), { STUB_MODE: "fail" });
    assert.equal(stopped.status, 1, stopped.stdout + stopped.stderr);
    assert.equal(stopped.stdout.endsWith(`devos: your brief and your answers stay in ${brief}. Fix what is named above (commit it, if it is in your project), then try again from them: devos adopt --install ${t.folder}\n`), true, stopped.stdout);
    assert.equal(t.git(["rev-parse", "--verify", "--quiet", "devos/adopt"]).status === 0, false);
    const given = JSON.parse(readFileSync(path.join(brief, "given.json"), "utf8"));
    assert.deepEqual([given.schema, given.repository, given.link, given.deploy, given.agents.agents.reviewer.model], ["devos-adopt-given/1", "devtest/demo-app", false, "vercel", "claude-opus-5-5"]);
    // A fix committed in the project; the try again keeps the brief and the answers, each with a yes.
    writeFileSync(path.join(t.folder, "src", "lib", "fixed.ts"), "export const fixed = true;\n");
    assert.equal(t.git(["add", "-A"]).status, 0);
    assert.equal(t.git(["commit", "-q", "-m", "Fix what stopped the adoption"]).status, 0);
    const head = t.git(["rev-parse", "HEAD"]).out.trim();
    const again = t.run([t.folder, "--install", ...AGENT], "yes\nyes\nno\n");
    assert.equal(again.status, 0, again.stdout + again.stderr);
    assert.equal(again.stdout.includes("devos: devtest/demo-app has one new commit since the brief was kept (Fix what stopped the adoption). The brief describes the project as it was before it.\n"), true, again.stdout);
    assert.equal(again.stdout.includes("devos: your answers from the last try:\n  The contract (version 2): accepted\n  Control Tower link: no\n  Reviewer: claude · claude-opus-5-5, effort high (high on a gate)\n"), true, again.stdout);
    for (const asked2 of ["Type accept to continue", "Reviewer — reviews every task on GitHub", "Link this project to the DEV_OS Control Tower?"]) assert.equal(again.stdout.includes(asked2), false, asked2);
    assert.equal(t.git(["rev-parse", "devos/adopt~1"]).out.trim(), head);
    assert.equal(JSON.parse(readFileSync(path.join(brief, "confirmed.json"), "utf8")).head, head);
    assert.deepEqual(JSON.parse(t.git(["show", "devos/adopt:devos/project.json"]).out).agents.reviewer, given.agents.agents.reviewer);
  } finally {
    cleanup(t.staged.parent);
  }
});

/** E82: one commit on GitHub's main that this checkout lacks: made here, pushed to GitHub's stand-in, then dropped. */
function commitOnGitHub(t, message, files = {}) {
  const github = path.join(t.folder, ".git", "devos-github", "devtest", "demo-app.git");
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(t.folder, ...file.split("/")), text);
  assert.equal(t.git(["add", "-A"]).status, 0);
  assert.equal(t.git(["commit", "-q", "--allow-empty", "-m", message]).status, 0);
  assert.equal(t.git(["push", "-q", github, "main"]).status, 0);
  const sha = t.git(["rev-parse", "HEAD"]).out.trim();
  assert.equal(t.git(["reset", "-q", "--hard", "HEAD~1"]).status, 0);
  return sha;
}

test("adopt-install.test.mjs (al) E82: when GitHub's main moved since the brief, the push waits for a yes that merges it cleanly into devos/adopt, and DEV_OS's checks run again", () => {
  const t = setUp();
  try {
    const kept = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}no\n`);
    assert.equal(kept.status, 0, kept.stdout + kept.stderr);
    const head = t.git(["rev-parse", "HEAD"]).out;
    // Its new file has a finding of the kind the baseline holds (an address in the code, as src/lib/contact.ts has).
    const later = commitOnGitHub(t, "Ship a later change", { "src/lib/later.ts": "export const help = \"help@example.com\";\n" });
    const news = /devos: GitHub's main has one new commit since the brief \([0-9a-f]{7,} Ship a later change\)\. git merges it into devos\/adopt cleanly; then DEV_OS's checks run again, and the pull request opens without conflicts\.\n/;
    // No: nothing is pushed, and the branch stays as it was.
    const before = t.git(["rev-parse", "devos/adopt"]).out.trim();
    const declined = t.run(["--publish", t.folder], "no\n");
    assert.equal(declined.status, 0, declined.stdout + declined.stderr);
    assert.match(declined.stdout, news);
    assert.equal(declined.stdout.includes("devos: nothing was pushed; devos/adopt stays on this computer, without GitHub's new commits.\n"), true, declined.stdout);
    assert.equal(declined.stdout.includes("Type yes to push"), false, declined.stdout);
    assert.equal(t.git(["rev-parse", "devos/adopt"]).out.trim(), before);
    // Yes: merged, checked again, pushed; the pull request holds GitHub's main, so it opens without conflicts.
    const remote = bareOrigin(t);
    const merged = t.run(["--publish", t.folder], "yes\nyes\n");
    assert.equal(merged.status, 0, merged.stdout + merged.stderr);
    assert.match(merged.stdout, news);
    assert.match(merged.stdout, /\[yes\]: devos: GitHub's main is merged into devos\/adopt, and the baseline holds the findings on its new commits; DEV_OS's checks pass\.\n/);
    assert.equal(t.git(["log", "-1", "--format=%s", "devos/adopt"]).out.trim(), "DEV_OS adopt: the baseline, with GitHub's new commits");
    assert.equal(t.git(["log", "-1", "--format=%s", "devos/adopt~1"]).out.trim(), "Merge GitHub's main into devos/adopt");
    assert.equal(t.git(["show", "devos/adopt:devos/baseline.json"]).out.includes("src/lib/later.ts"), true);
    assert.equal(merged.stdout.includes("devos: the pull request is https://github.com/devtest/demo-app/pull/7\n"), true, merged.stdout);
    assert.equal(t.git(["merge-base", "--is-ancestor", later, "devos/adopt"]).status, 0);
    assert.equal(t.git(["merge-base", "--is-ancestor", before, "devos/adopt"]).status, 0);
    assert.equal(remote("refs/heads/devos/adopt"), t.git(["rev-parse", "devos/adopt"]).out.trim());
    unchanged(t, head);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (am) E82: a main behind GitHub's stops the adoption before anything runs; new commits on GitHub that conflict with devos/adopt stop the push, with the ways to go on", () => {
  const t = setUp();
  try {
    commitOnGitHub(t, "Merged on GitHub");
    const check = t.run(["--check", t.folder]);
    assert.match(check.stdout, /\nReady: no — its main is 1 commit behind GitHub's \([0-9a-f]{7,} Merged on GitHub\); run git pull, then devos adopt again\. Nothing was changed\.\n/, check.stdout);
    const runs = t.rounds().length;
    const stopped = t.run([t.folder, ...AGENT], "yes\n");
    assert.equal(stopped.status, 1, stopped.stdout + stopped.stderr);
    assert.equal(t.rounds().length, runs);
    assert.equal(t.git(["rev-parse", "--verify", "--quiet", "devos/adopt"]).status === 0, false);
    // Pulled: the adoption goes on.
    assert.equal(t.git(["merge", "-q", "--ff-only", "refs/remotes/origin/main"]).status, 0);
    const kept = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}no\n`);
    assert.equal(kept.status, 0, kept.stdout + kept.stderr);
    // GitHub's main changes .gitignore where DEV_OS added its lines: git cannot merge it cleanly.
    commitOnGitHub(t, "Ignore the build", { ".gitignore": "node_modules\n.env\n.next/\n" });
    const before = t.git(["rev-parse", "devos/adopt"]).out.trim();
    const conflicted = t.run(["--publish", t.folder], "");
    assert.equal(conflicted.status, 1, conflicted.stdout + conflicted.stderr);
    assert.match(conflicted.stdout, /devos: GitHub's main has one new commit since the brief \([0-9a-f]{7,} Ignore the build\), and git cannot merge it into devos\/adopt without conflicts in \.gitignore\. Nothing was pushed\.\n/, conflicted.stdout);
    assert.equal(conflicted.stdout.includes(`devos: to merge it by hand, in ${t.folder}: git switch devos/adopt, git merge origin/main, fix the conflicts, git commit, git switch main, then run devos adopt --publish ${t.folder}.\n`), true, conflicted.stdout);
    assert.equal(conflicted.stdout.includes("Type yes to push"), false, conflicted.stdout);
    assert.equal(t.git(["rev-parse", "devos/adopt"]).out.trim(), before);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (an) E88 (PR-111): what DEV_OS plans is asked before any AI tool runs, request-only preselected, kept with the brief and in devos/answers.json, and named in the pull request and at the end", () => {
  const t = setUp();
  try {
    const remote = bareOrigin(t);
    const head = t.git(["rev-parse", "HEAD"]).out;
    const tool = ["--agent", "claude:claude-opus-5-5", "--effort", "high"];
    // The input ends at the question: no tool ran, and nothing changed.
    const ended = t.run([t.folder, ...tool], "");
    assert.equal(ended.status, 1, ended.stdout + ended.stderr);
    assert.equal(ended.stdout.includes(`What DEV_OS plans\n  1) ${PLAN_LABELS["request-only"]}\n  2) ${PLAN_LABELS.open}\n[default: 1]\n`), true, ended.stdout);
    assert.equal(ended.stdout.endsWith(`devos: nothing in ${t.folder} changed\n`), true, ended.stdout);
    assert.deepEqual(t.rounds(), []);
    unchanged(t, head);
    // An empty answer is request-only: the brief keeps it, the documents follow it, and the pull request and the end
    // of the run say what comes after T01.
    const result = t.run([t.folder, ...tool], `\nyes\nyes\n${asked("yes")}yes\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const brief = path.join(t.staged.env.DEVOS_HOME, ".devos", "adopt", "devtest__demo-app", "brief");
    assert.equal(JSON.parse(readFileSync(path.join(brief, "confirmed.json"), "utf8")).plan, "request-only");
    assert.equal(JSON.parse(t.git(["show", "devos/adopt:devos/answers.json"]).out).adopted.plan, "request-only");
    assert.equal(result.stdout.includes("devos: the plan is only what you ask for: after T01, each task comes from your change request (the Dev OS change request form)\n"), true, result.stdout);
    assert.equal(remote("refs/heads/devos/adopt"), t.git(["rev-parse", "devos/adopt"]).out.trim());
    const body = JSON.parse(readFileSync(path.join(t.staged.parent, "gh.log.bodies"), "utf8").split(/\r?\n/).filter(Boolean)[0]);
    assert.equal(body.includes("- DEV_OS's documents in `docs/`: the scope with what exists as its baseline and the open work under `## Open, not planned`, the phases with `T01` only, and fence `T01`, which makes DEV_OS's checks run on the code as it is.\n"), true, body);
    assert.equal(body.includes("- The plan: only what you ask for. After `T01`, each task comes from your change request (the \"Dev OS change request\" form).\n"), true, body);
    assert.equal(body.includes("The supervisor starts `T01` within half an hour, or start it at once from the Actions tab (`devos-cycle`). After it, a change request (the \"Dev OS change request\" form) plans each next task.\n"), true, body);
    // Rule 4 of the adoption instructions reads the plan from devos/answers.json.
    const docs = t.rounds().find((round) => round.stdin.startsWith("# DEV_OS adoption: the documents of a project that already exists\n"));
    assert.equal(docs.stdin.includes("4. **`docs/PHASES.md` follows the plan the developer chose**, `adopted.plan` in `devos/answers.json`."), true, docs.stdin);
    assert.equal(docs.stdin.includes("- `request-only`: `docs/PHASES.md` has the row of `T01` only."), true, docs.stdin);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (ao) E88 (PR-111): a project in production plans only what you ask for, by the survey and again by the confirmed brief; --install asks the plan of a brief kept before E88", () => {
  const t = setUp(DEPLOYS);
  try {
    const tool = ["--agent", "claude:claude-opus-5-5", "--effort", "high"];
    const brief = path.join(t.staged.env.DEVOS_HOME, ".devos", "adopt", "devtest__demo-app", "brief");
    const confirmed = path.join(brief, "confirmed.json");
    // A brief kept before E88 has no plan: --install asks it, and keeps the answer with the brief.
    const before = t.run([t.folder, "--plan", "open", ...tool], "yes\nno\n");
    assert.equal(before.status, 0, before.stdout + before.stderr);
    const kept = JSON.parse(readFileSync(confirmed, "utf8"));
    assert.equal(kept.plan, "open");
    delete kept.plan;
    writeFileSync(confirmed, `${JSON.stringify(kept, null, 2)}\n`);
    const asks = t.run(["--install", t.folder, ...tool], `2\n${asked()}\nno\n`);
    assert.equal(asks.status, 0, asks.stdout + asks.stderr);
    assert.equal(asks.stdout.includes(`What DEV_OS plans\n  1) ${PLAN_LABELS["request-only"]}\n  2) ${PLAN_LABELS.open}\n[default: 1]\n`), true, asks.stdout);
    assert.equal(JSON.parse(t.git(["show", "devos/adopt:devos/answers.json"]).out).adopted.plan, "open");
    assert.equal(JSON.parse(readFileSync(confirmed, "utf8")).plan, "open");
    assert.equal(t.git(["branch", "-D", "devos/adopt"]).status, 0);
    // The brief says production: --plan open is kept with the brief, and --install plans request-only and says so.
    const open = t.run([t.folder, "--plan", "open", ...tool], "yes\nno\n", { STUB_STAGE: "production" });
    assert.equal(open.status, 0, open.stdout + open.stderr);
    assert.equal(open.stdout.includes("What DEV_OS plans"), false, open.stdout);
    assert.equal(JSON.parse(readFileSync(confirmed, "utf8")).plan, "open");
    const forced = t.run(["--install", t.folder, ...tool], `${asked()}\nno\n`, { STUB_STAGE: "production", STUB_VARIABLES: "[]" });
    assert.equal(forced.status, 0, forced.stdout + forced.stderr);
    assert.equal(forced.stdout.includes("devos: in production (the brief you confirmed), so DEV_OS plans only what you ask for: T01, which makes its checks run on the code as it is; after T01, each task comes from your change request (the Dev OS change request form); the open plan is not used\n"), true, forced.stdout);
    assert.equal(JSON.parse(t.git(["show", "devos/adopt:devos/answers.json"]).out).adopted.plan, "request-only");
    assert.equal(JSON.parse(readFileSync(confirmed, "utf8")).plan, "request-only");
    assert.equal(t.git(["branch", "-D", "devos/adopt"]).status, 0);
    // A tag makes the survey say production: no question, request-only, and the run says so before any tool runs.
    assert.equal(t.git(["tag", "v1.0.0"]).status, 0);
    const tagged = t.run([t.folder, "--plan", "open", ...tool], "\n");
    assert.equal(tagged.status, 0, tagged.stdout + tagged.stderr);
    assert.match(tagged.stdout, /\ndevos: in production \(the survey: deploys to [^)]*1 tag, latest v1\.0\.0[^)]*\), so DEV_OS plans only what you ask for: T01, which makes its checks run on the code as it is; after T01, each task comes from your change request \(the Dev OS change request form\); the open plan is not used\n/);
    assert.equal(tagged.stdout.includes("What DEV_OS plans"), false, tagged.stdout);
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (ap) E88 (PR-111): with request-only, a documents round that plans another task than T01 goes back to the tool, and the next round keeps T01 alone", () => {
  const t = setUp();
  try {
    const result = t.run([t.folder, ...AGENT], `yes\nyes\n${asked()}no\n`, { STUB_MODE: "two-then-one" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const line = "docs/PHASES.md plans T02, and the plan is request-only (adopted.plan in devos/answers.json): keep the row of T01 only, and list the open work in docs/SCOPE.md under ## Open, not planned, one line each";
    assert.equal(result.stdout.includes(`devos: the documents after round 1 fail their checks:\n${line}\n`), true, result.stdout);
    const docs = t.rounds().filter((round) => round.stdin.startsWith("Your documents and fence T01 are written"));
    assert.equal(docs.length, 1);
    assert.equal(docs[0].stdin.includes(line), true, docs[0].stdin);
    assert.equal(t.git(["show", "devos/adopt:docs/PHASES.md"]).out.includes("| T02 |"), false);
    // The check itself: T01 alone passes, and a tree without docs/PHASES.md has nothing to say.
    const tree = path.join(t.staged.parent, "plan-tree");
    mkdirSync(path.join(tree, "docs"), { recursive: true });
    assert.equal(requestOnlyRows(tree), "");
    writeFileSync(path.join(tree, "docs", "PHASES.md"), "| Task | Phase | Station | Name | Risk | Gate | Done | Verdict |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n| T01 | P1 | S1 | First | 1 | — | [ ] | — |\n");
    assert.equal(requestOnlyRows(tree), "");
    writeFileSync(path.join(tree, "docs", "PHASES.md"), "| Task | Phase | Station | Name | Risk | Gate | Done | Verdict |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n| T01 | P1 | S1 | First | 1 | — | [ ] | — |\n| T02 | P1 | S1 | Second | 1 | — | [ ] | — |\n| T03 | P2 | S1 | Third | 2 | — | [ ] | — |\n");
    assert.equal(requestOnlyRows(tree), line.replace("plans T02,", "plans T02, T03,"));
  } finally {
    cleanup(t.staged.parent);
  }
});

test("adopt-install.test.mjs (aq) E88 (PR-111): the pull request names the plan: request-only, as for production, or the open plan; a branch made before E88 reads as the open plan", () => {
  const md = "## What it is\n\nA shop.\n\n## Stage\n\nproduction.\n\n## What is open\n\nRefunds.\n\n## What DEV_OS will add\n\nIts files.\n";
  const production = adoptPullBody({ name: "Shop", stage: "production" }, md, { plan: "request-only" });
  assert.equal(production.includes("- The plan: only what you ask for, as for every project in production. After `T01`, each task comes from your change request (the \"Dev OS change request\" form).\n"), true, production);
  for (const plan of ["open", ""]) {
    const body = adoptPullBody({ name: "Shop", stage: "in-development" }, md, { plan });
    assert.equal(body.includes("- DEV_OS's documents in `docs/`: the scope with what exists as its baseline, the phases of the open work, and fence `T01`, which makes DEV_OS's checks run on the code as it is.\n"), true, body);
    assert.equal(body.includes("- The plan: the project's open work. After `T01`, the cycle builds the phases in `docs/PHASES.md`.\n"), true, body);
    assert.equal(body.includes("After it, the cycle goes on with the next open task in `docs/PHASES.md`.\n"), true, body);
  }
  // A copy and a handed-over project keep their own plans: no plan line.
  assert.equal(adoptPullBody({ name: "Shop" }, md, { plan: "request-only", handover: { engine: "1.0.0", accepted: [], resume: "T02" } }).includes("- The plan:"), false);
});

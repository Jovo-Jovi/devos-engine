import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanup, githubCopy, stage } from "./harness.mjs";
import { ADOPT_IGNORE, AREA_IMPORTS, GATE_IMPORTS, adoptBlocks, adoptStops, asidePath, caseClashes, documentCrashes, moveNote, chooseAgent, copyPrecedents, copyStops, criticalList, ownSettings, projectFromConfig, sourceRoots, surveyLines, surveyProject, uiReader } from "../lib/adopt.mjs";
import { merge } from "../payload/files/scripts/devos/config.mjs";
import { hubExec } from "../lib/hub.mjs";
import { confirm, multiSelect, select } from "../lib/menu.mjs";
import { agentListNote, MODEL_MARKS, modelOptions } from "../lib/init.mjs";
import { matchesAny } from "../payload/files/scripts/devos/lib.mjs";

// E33 (D-E13): devos adopt --check surveys an existing project and changes nothing. E34: devos adopt has the
// developer's AI tool write a brief of it, outside the project, for the developer to confirm or correct.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = path.join(root, "bin", "devos.mjs");
const IDENTITY = ["-c", "user.name=Devos Test", "-c", "user.email=devos@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false"];

function git(args, cwd) {
  const result = spawnSync("git", [...IDENTITY, ...args], { cwd, encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

function write(dir, files) {
  for (const [file, text] of Object.entries(files)) {
    const abs = path.join(dir, ...file.split("/"));
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
}

/** A git repository with `files` committed, then `extra` empty commits, `tags`, and an origin. */
function project(files, { dir, extra = 0, tags = [], origin = "https://github.com/devtest/demo-app.git" } = {}) {
  const folder = dir ?? mkdtempSync(path.join(tmpdir(), "devos-adopt-"));
  mkdirSync(folder, { recursive: true });
  write(folder, files);
  git(["init", "-q", "-b", "main"], folder);
  git(["add", "-A"], folder);
  git(["commit", "-q", "-m", "first"], folder);
  for (let i = 0; i < extra; i += 1) git(["commit", "-q", "--allow-empty", "-m", `change ${i + 1}`], folder);
  for (const tag of tags) git(["tag", tag], folder);
  if (origin) git(["remote", "add", "origin", origin], folder);
  // E82: a GitHub address fetches from GitHub's stand-in, current with main; no test reaches the network.
  const github = /^https:\/\/github\.com\/([^/]+\/[^/]+?)\.git$/.exec(origin ?? "");
  if (github) githubCopy(folder, github[1]);
  return folder;
}

/** git runs for real; gh answers like GitHub for a repository the account administers, and logs every call. */
function fakeGh({ permission = "ADMIN", view = true, variables = [], calls = [] } = {}) {
  return (cmd, args, cwd) => {
    if (cmd !== "gh") return hubExec(cmd, args, cwd);
    calls.push(args.slice(0, 2).join(" "));
    if (args[0] === "repo" && args[1] === "view") {
      if (!view) return { status: 1, stdout: "" };
      return { status: 0, stdout: JSON.stringify({ nameWithOwner: args[2], viewerPermission: permission, visibility: "PRIVATE", defaultBranchRef: { name: "main" } }) };
    }
    if (args[0] === "pr" && args[1] === "list") return { status: 0, stdout: JSON.stringify([{ number: 3 }, { number: 4 }]) };
    if (args[0] === "variable" && args[1] === "list") return { status: 0, stdout: JSON.stringify(variables) };
    return { status: 1, stdout: "" };
  };
}

const NEXT_APP = {
  "package.json": JSON.stringify({
    name: "demo-app",
    private: true,
    scripts: { build: "next build", lint: "next lint", test: "vitest run" },
    dependencies: { next: "15.0.0", react: "19.0.0", "@supabase/supabase-js": "2.0.0", stripe: "17.0.0", "@sentry/nextjs": "8.0.0" },
    devDependencies: { typescript: "5.6.0", vitest: "2.0.0", "@playwright/test": "1.48.0" },
  }, null, 2),
  "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
  "tsconfig.json": "{}\n",
  "app/page.tsx": "export default function Page() {\n  return null;\n}\n",
  "src/lib/pay.test.ts": "import { test } from \"vitest\";\ntest(\"pay\", () => {});\n",
  ".github/workflows/ci.yml": "name: ci\non: push\njobs: {}\n",
  ".github/workflows/deploy.yml": "name: deploy\non: push\njobs:\n  ship:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx vercel deploy --prod\n",
  ".gitignore": "node_modules\n.env\n",
  "CLAUDE.md": "# Our own notes\n",
};

test("adopt.test.mjs (a) a Next.js project that deploys and has a release is surveyed as production", () => {
  const calls = [];
  const folder = project(NEXT_APP, { tags: ["v1.0.0"] });
  try {
    const survey = surveyProject(folder, { exec: fakeGh({ calls }) });
    assert.equal(survey.schema, "devos-survey/1");
    assert.deepEqual(survey.stage, { value: "production", reasons: ["deploys to vercel", "1 tag, latest v1.0.0", "1 commit", "tests and CI"] });
    assert.equal(survey.stack.catalogue_stack, "next");
    assert.equal(survey.stack.package_manager, "pnpm");
    assert.equal(survey.stack.typescript, true);
    assert.deepEqual(survey.stack.test_runners, ["playwright", "vitest"]);
    assert.deepEqual(survey.modules, { database: ["supabase"], payments: ["stripe"], observability: ["sentry"] });
    assert.deepEqual(survey.automation, { workflows: ["ci.yml", "deploy.yml"], deploy: ["vercel"], deploy_workflows: ["deploy.yml"] });
    // E37: a test that names Stripe in its text imports nothing from it, so only the deploy workflow is critical.
    assert.deepEqual(survey.critical_paths, { deploy: [".github/workflows/deploy.yml"], schema: [], auth: [], payments: [] });
    assert.deepEqual(survey.collisions.engine.filter((entry) => [".github/workflows/ci.yml", ".gitignore"].includes(entry.path)), [
      { path: ".github/workflows/ci.yml", same: false },
      { path: ".gitignore", same: false },
    ]);
    assert.deepEqual(survey.collisions.documents, ["CLAUDE.md"]);
    assert.equal(survey.devos.kind, "none");
    assert.equal(survey.repository.slug, "devtest/demo-app");
    assert.equal(survey.repository.permission, "ADMIN");
    assert.equal(survey.repository.default_branch, "main");
    assert.equal(survey.repository.open_pull_requests, 2);
    assert.equal(survey.repository.contributors, 1);
    assert.deepEqual(survey.blockers, []);
    assert.equal(survey.ready, true);
    assert.deepEqual(calls, ["repo view", "variable list", "pr list"]);
    assert.equal(git(["status", "--porcelain"], folder), "");
  } finally {
    cleanup(folder);
  }
});

test("adopt.test.mjs (b) only an example environment file is read, and only its names", () => {
  const folder = project({
    "package.json": "{\"name\":\"demo\"}\n",
    ".gitignore": ".env\n",
    ".env.example": "API_KEY=example-value-xyz\nexport DB_URL=postgres://u:p@h/db\n# COMMENTED=1\n",
    ".env.local": "LOCAL_ONLY=secret-local-123\n",
  });
  try {
    writeFileSync(path.join(folder, ".env"), "SECRET=untracked-secret-456\n");
    const survey = surveyProject(folder, { exec: fakeGh() });
    assert.deepEqual(survey.env_names, ["API_KEY", "DB_URL"]);
    assert.deepEqual(survey.env_sources, [".env.example"]);
    assert.deepEqual(survey.secret_files, [".env.local"]);
    assert.equal(survey.notes.includes("it tracks .env.local, which may hold a secret: DEV_OS never reads or copies it"), true, survey.notes.join("\n"));
    const text = `${JSON.stringify(survey)}\n${surveyLines(survey).join("\n")}`;
    for (const value of ["example-value-xyz", "postgres://", "secret-local-123", "LOCAL_ONLY", "untracked-secret-456"]) {
      assert.equal(text.includes(value), false, value);
    }
    assert.equal(survey.ready, true);
  } finally {
    cleanup(folder);
  }
});

test("adopt.test.mjs (c) each thing that stops an adoption is named, and nothing is changed", () => {
  const folders = [];
  try {
    const dirty = project({ "package.json": "{}\n" });
    folders.push(dirty);
    writeFileSync(path.join(dirty, "package.json"), "{\"changed\":true}\n");
    const cases = [
      [dirty, {}, "it has uncommitted changes; commit or stash them first"],
      [project({ "a.txt": "a\n" }, { origin: "https://gitlab.com/devtest/demo-app.git" }), {}, "its origin is not a GitHub repository; adopt works on a project that is on GitHub"],
      [project({ "a.txt": "a\n" }), { permission: "WRITE" }, "your gh account must own or administer devtest/demo-app; it has write access"],
      [project({ "a.txt": "a\n" }), { view: false }, "gh could not read devtest/demo-app; sign in with gh auth login, or check the repository"],
      [project({ "devos/engine.lock.json": "{\"engine_version\":\"1.2.1\"}\n" }), {}, "it is already a DEV_OS project (engine 1.2.1); open it as a current project, or run devos upgrade in it"],
    ];
    for (const [folder, options, blocker] of cases) {
      if (!folders.includes(folder)) folders.push(folder);
      const head = git(["rev-parse", "HEAD"], folder);
      const status = git(["status", "--porcelain"], folder);
      const survey = surveyProject(folder, { exec: fakeGh(options) });
      assert.deepEqual(survey.blockers, [blocker]);
      assert.equal(survey.ready, false);
      assert.equal(surveyLines(survey).at(-1), `Ready: no — ${blocker}. Nothing was changed.`);
      assert.equal(git(["rev-parse", "HEAD"], folder), head);
      assert.equal(git(["status", "--porcelain"], folder), status);
    }
  } finally {
    for (const folder of folders) cleanup(folder);
  }
});

test("adopt.test.mjs (d) an older copy of DEV_OS is recognised, and its own workflows are not read as deploys", () => {
  const folder = project({
    "package.json": "{\"name\":\"tower\",\"dependencies\":{\"next\":\"15.0.0\"}}\n",
    "scripts/devos/runner.mjs": "export {};\n",
    ".github/workflows/devos-cycle.yml": "name: devos-cycle\non: push\njobs: {}\n# firebase deploy --only firestore:rules\n# npx vercel build\n",
    "docs/method/PRECEDENTS.md": "# Precedents\n\nIds are allocated from the live maximum. **Live maximum: PR-39.**\n",
    "docs/PHASES.md": "# Phases\n",
  });
  try {
    const survey = surveyProject(folder, { exec: fakeGh({ variables: [{ name: "DEVOS_VERCEL", value: "true" }, { name: "DEVOS_FIREBASE", value: "false" }] }) });
    assert.equal(survey.devos.kind, "copy");
    assert.equal(survey.devos.precedents_max, "PR-39");
    assert.deepEqual(survey.devos.markers, ["scripts/devos", ".github/workflows/devos-cycle.yml", "docs/method/PRECEDENTS.md"]);
    assert.deepEqual(survey.repository.devos_variables, ["DEVOS_VERCEL"]);
    assert.deepEqual(survey.automation.deploy, ["vercel"]);
    assert.deepEqual(survey.automation.deploy_workflows, []);
    assert.deepEqual(survey.collisions.documents, ["docs/PHASES.md"]);
    assert.deepEqual(survey.notes, ["it runs an older copy of DEV_OS (precedents up to PR-39, no engine lock): adopting it keeps its documents and settings"]);
    assert.equal(survey.ready, true);
  } finally {
    cleanup(folder);
  }
});

test("adopt.test.mjs (e) a small Python API with no tests or CI is a prototype", () => {
  const folder = project({
    "pyproject.toml": "[project]\nname = \"demo-api\"\ndependencies = [\"fastapi>=0.110\", \"uvicorn[standard]\"]\n",
    "app/main.py": "from fastapi import FastAPI\n\napp = FastAPI()\n",
  }, { extra: 2 });
  try {
    const survey = surveyProject(folder, { exec: fakeGh() });
    assert.equal(survey.stack.toolchain, "python");
    assert.deepEqual(survey.stack.frameworks, ["fastapi"]);
    assert.equal(survey.stack.catalogue_stack, "fastapi");
    assert.deepEqual(survey.modules, {});
    assert.deepEqual(survey.stage, { value: "prototype", reasons: ["3 commits", "no tests or CI"] });
    assert.deepEqual(survey.languages, [{ ext: "py", files: 1 }]);
    assert.equal(survey.size.code_lines, 3);
  } finally {
    cleanup(folder);
  }
});

test("adopt.test.mjs (f) devos adopt --check prints the survey, --json gives the same survey, and nothing changes", () => {
  const staged = stage();
  try {
    const folder = project(NEXT_APP, { dir: staged.project });
    const env = { ...staged.env, STUB_REPO: "full" };
    const runDevos = (args) => spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", windowsHide: true, timeout: 120000, env });
    const head = git(["rev-parse", "HEAD"], folder);
    const shown = runDevos(["adopt", "--check", folder]);
    assert.equal(shown.status, 0, shown.stdout + shown.stderr);
    const out = shown.stdout.trimEnd().split(/\r?\n/);
    assert.equal(out[0], "devos adopt --check · devtest/demo-app");
    assert.equal(out[1], "Stage: in-development — deploys to vercel; 1 commit; tests and CI");
    assert.equal(out[2], "Stack: Next.js (App Router, TypeScript) (next) · pnpm · TypeScript · tests: playwright, vitest");
    assert.equal(out[3], "Modules: database supabase · payments stripe · observability sentry");
    assert.equal(out[4], "Automation: 2 workflows (ci.yml, deploy.yml) · deploy: vercel");
    assert.equal(out[5], "DEV_OS: none");
    assert.match(out[6], /^Overlaps: \d+ engine files exist \(\d+ differs?\) · 1 project document exists \(CLAUDE\.md\)$/);
    assert.equal(out[7], "Environment names: 0");
    assert.match(out[8], /^Size: 9 files, \d+ lines of code · 1 commit from \d{4}-\d\d-\d\d to \d{4}-\d\d-\d\d · 1 contributor · open pull requests unknown$/);
    assert.equal(out[9], "Critical paths: 1 (deploy 1 · schema 0 · sign-in 0 · payments 0)");
    assert.equal(out.at(-1), "Ready: yes. Nothing was changed.");
    const json = runDevos(["adopt", "--check", folder, "--json"]);
    assert.equal(json.status, 0, json.stderr);
    const survey = JSON.parse(json.stdout);
    assert.equal(survey.schema, "devos-survey/1");
    assert.equal(survey.stage.value, "in-development");
    assert.equal(survey.ready, true);
    assert.equal(git(["rev-parse", "HEAD"], folder), head);
    assert.equal(git(["status", "--porcelain", "--ignored"], folder), "");
    const usage = runDevos(["adopt", "--nope"]);
    assert.equal(usage.status, 2);
    assert.equal(usage.stdout, "usage: devos adopt [folder] [--install | --publish] [--move-aside] [--plan request-only|open] [--agent <tool>:<model>] [--effort <level>] · devos adopt --check [folder] [--json]\n");
    const loose = runDevos(["adopt", "--check", staged.parent]);
    assert.equal(loose.status, 1);
    assert.equal(loose.stdout, `devos: ${staged.parent} is not a git repository; run devos adopt --check in the project's own clone\n`);
  } finally {
    cleanup(staged.parent);
  }
});

// ---------- E34: the brief ----------

// E79 (PR-99): the agent that writes the adoption, its model and its effort are the developer's.
// E88 (PR-111): the plan answered by --plan, so no run asks it; (ap) and (aq) ask it.
const AGENT = ["--plan", "request-only", "--agent", "claude:claude-opus-5-5", "--effort", "high"];

function adopt(staged, folder, input, extra = {}) {
  return spawnSync(process.execPath, [bin, "adopt", folder, ...AGENT], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 180000,
    input,
    env: { ...staged.env, STUB_REPO: "full", ...extra },
  });
}

function stagingOf(staged) {
  return path.join(staged.env.DEVOS_HOME, ".devos", "adopt", "devtest__demo-app");
}

/** The fake Claude Code's brief rounds: { args, stdin } each (its version and sign-in probes are not logged). */
function rounds(staged) {
  const log = path.join(staged.parent, "claude.log");
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

test("adopt.test.mjs (g) the AI tool writes the brief on a copy outside the project, without secret files, and yes keeps it", () => {
  const staged = stage();
  try {
    const folder = project({
      ...NEXT_APP,
      ".env.example": "TOKEN=\n",
      ".env.local": "TOKEN=tracked-secret-789\n",
      "certs/server.pem": "-----BEGIN PRIVATE KEY-----\n",
    }, { dir: staged.project });
    writeFileSync(path.join(folder, ".env"), "SECRET=untracked-secret-456\n");
    const head = git(["rev-parse", "HEAD"], folder);
    const result = adopt(staged, folder, "yes\n");
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const staging = stagingOf(staged);
    assert.equal(result.stdout.includes(`devos: brief kept in ${path.join(staging, "brief")}\n`), true, result.stdout);
    assert.equal(result.stdout.includes("Brief:\n# Adoption brief\n"), true, result.stdout);
    const confirmed = JSON.parse(readFileSync(path.join(staging, "brief", "confirmed.json"), "utf8"));
    assert.equal(confirmed.schema, "devos-brief-confirmed/1");
    assert.equal(confirmed.repository, "devtest/demo-app");
    assert.equal(confirmed.head, head.trim());
    assert.equal(result.stdout.includes("(2 held back: environment files, keys and credentials); your project is not touched\n"), true, result.stdout);
    assert.equal(existsSync(path.join(staging, "workspace", "app", "page.tsx")), true);
    assert.equal(existsSync(path.join(staging, "workspace", ".env.example")), true);
    assert.equal(existsSync(path.join(staging, "workspace", ".env.local")), false);
    assert.equal(existsSync(path.join(staging, "workspace", "certs", "server.pem")), false);
    assert.equal(existsSync(path.join(staging, "workspace", ".env")), false);
    assert.equal(existsSync(path.join(staging, "workspace", ".git")), false);
    const survey = JSON.parse(readFileSync(path.join(staging, "survey.json"), "utf8"));
    assert.equal(survey.schema, "devos-survey/1");
    assert.equal("folder" in survey, false);
    assert.equal(JSON.stringify(survey).includes("tracked-secret-789"), false);
    const done = rounds(staged);
    assert.equal(done.length, 1);
    assert.equal(done[0].stdin.startsWith("# DEV_OS adoption brief\n"), true);
    assert.match(done[0].stdin, /^- Stacks: .*`next`/m);
    const at = done[0].args.indexOf("--allowedTools");
    assert.deepEqual(done[0].args.slice(at, at + 4), ["--allowedTools", "Read,Glob,Grep,Write,Edit", "--disallowedTools", "Bash,PowerShell,WebFetch,WebSearch"]);
    // E65: the developer's own user settings and the adoption's only (no project hook, no project MCP server); reads
    // kept to the staging folder, and no secret file read. The settings are beside the staging folder, out of reach.
    assert.deepEqual(done[0].args.slice(at + 4), ["--setting-sources", "user", "--strict-mcp-config", "--settings", path.join(`${staging}.fence`, "claude-settings.json")]);
    assert.equal(existsSync(path.join(staging, "claude-settings.json")), false);
    const settings = JSON.parse(readFileSync(path.join(`${staging}.fence`, "claude-settings.json"), "utf8")).permissions;
    assert.equal(settings.blockReadsOutsideWorkingDirectories, true);
    for (const rule of ["Bash", "PowerShell", "WebFetch", "WebSearch", "Read(**/.env)", "Read(**/.env.*)", "Read(**/*.pem)", "Read(**/.npmrc)", "Read(**/*credentials*.json)"]) assert.equal(settings.deny.includes(rule), true, rule);
    assert.equal(done[0].args.includes("--continue"), false);
    assert.equal(git(["rev-parse", "HEAD"], folder), head);
    assert.equal(git(["status", "--porcelain"], folder), "");
  } finally {
    cleanup(staged.parent);
  }
});

test("adopt.test.mjs (h) a brief that fails its checks is repaired in the same session", () => {
  const staged = stage();
  try {
    const folder = project(NEXT_APP, { dir: staged.project });
    const result = adopt(staged, folder, "yes\n", { STUB_ADOPT: "bad-then-good" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: the brief after round 1 is not complete:\n- brief/brief.json schema must be \"devos-brief/1\"\n"), true, result.stdout);
    const done = rounds(staged);
    assert.equal(done.length, 2);
    assert.equal(done[1].args.includes("--continue"), true);
    assert.equal(done[1].stdin.startsWith("These checks of your brief failed:\n- brief/brief.json schema must be \"devos-brief/1\"\n"), true, done[1].stdin);
    assert.equal(existsSync(path.join(stagingOf(staged), "brief", "confirmed.json")), true);
  } finally {
    cleanup(staged.parent);
  }
});

test("adopt.test.mjs (i) the developer's correction goes to the tool, then yes keeps the brief", () => {
  const staged = stage();
  try {
    const folder = project(NEXT_APP, { dir: staged.project });
    const result = adopt(staged, folder, "Say the payments are live\nyes\n");
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const done = rounds(staged);
    assert.equal(done.length, 2);
    assert.equal(done[1].args.includes("--continue"), true);
    assert.equal(done[1].stdin.startsWith("The developer asks for these changes to the brief:\nSay the payments are live\n"), true, done[1].stdin);
    assert.equal(existsSync(path.join(stagingOf(staged), "brief", "confirmed.json")), true);
  } finally {
    cleanup(staged.parent);
  }
});

test("adopt.test.mjs (j) an empty answer stops, and the brief is not kept", () => {
  const staged = stage();
  try {
    const folder = project(NEXT_APP, { dir: staged.project });
    const result = adopt(staged, folder, "\n");
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes(`devos: stopped; nothing in ${folder} changed, and the brief is not kept\n`), true, result.stdout);
    assert.equal(existsSync(path.join(stagingOf(staged), "brief", "confirmed.json")), false);
    const ended = adopt(staged, folder, "");
    assert.equal(ended.status, 1);
    assert.equal(ended.stdout.includes("devos: input ended; the brief is not kept\n"), true, ended.stdout);
  } finally {
    cleanup(staged.parent);
  }
});

test("adopt.test.mjs (k) a project that is not ready, or no tool to use, stops before any tool runs", async () => {
  const staged = stage();
  try {
    const folder = project(NEXT_APP, { dir: staged.project });
    writeFileSync(path.join(folder, "package.json"), "{\"changed\":true}\n");
    const result = adopt(staged, folder, "yes\n");
    assert.equal(result.status, 1);
    assert.equal(result.stdout.trimEnd().endsWith("Ready: no — it has uncommitted changes; commit or stash them first. Nothing was changed."), true, result.stdout);
    assert.deepEqual(rounds(staged), []);
    assert.equal(existsSync(stagingOf(staged)), false);
    assert.deepEqual(await chooseAgent("vim", []), { error: "devos: --agent takes claude, cursor, codex or gemini, then :model; not vim" });
    assert.deepEqual(await chooseAgent("", []), { error: "devos: no signed-in AI tool on this computer; install and sign in to Claude Code, Cursor, Codex or Gemini, then run devos adopt again" });
    // E79 (PR-99): no model, effort or tool is DEV_OS's choice for the adoption.
    const signed = [{ toolId: "claude", status: "installed", signedIn: true, groups: [] }, { toolId: "gemini", status: "installed", signedIn: true, groups: [] }];
    assert.deepEqual(await chooseAgent("claude", signed), { error: "devos: name a model for claude: --agent claude:<model>; DEV_OS picks none for you (PR-99)" });
    assert.deepEqual(await chooseAgent("claude:claude-opus-5-5", signed), { error: "devos: choose the effort of claude · claude-opus-5-5: --effort low|medium|high|xhigh|max; DEV_OS picks none for you (PR-99)" });
    assert.deepEqual(await chooseAgent("claude:claude-opus-5-5", signed, { effort: "huge" }), { error: "devos: --effort for claude is low, medium, high, xhigh, max; not huge" });
    assert.deepEqual(await chooseAgent("claude:claude-opus-5-5", signed, { effort: "max" }), { tool: "claude", model: "claude-opus-5-5", effort: "max" });
    assert.deepEqual(await chooseAgent("gemini:gemini-2.5-pro", signed, { effort: "high" }), { error: "devos: gemini takes no effort; leave out --effort" });
    assert.deepEqual(await chooseAgent("gemini:gemini-2.5-pro", signed), { tool: "gemini", model: "gemini-2.5-pro", effort: "" });
    assert.deepEqual(await chooseAgent("", signed), { error: "devos: choose the agent that writes the adoption: --agent <tool>:<model>; DEV_OS picks none for you (PR-99)" });
  } finally {
    cleanup(staged.parent);
  }
});

test("adopt.test.mjs (l) a tool that changes the project is caught, and the brief is not kept", () => {
  const staged = stage();
  try {
    const folder = project(NEXT_APP, { dir: staged.project });
    const result = adopt(staged, folder, "yes\n", { STUB_ADOPT: "touch", STUB_TOUCH: folder });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes(`devos: ${folder} changed while the brief was written; the brief is not kept. Look at git status there.\n`), true, result.stdout);
    assert.equal(existsSync(path.join(stagingOf(staged), "brief", "confirmed.json")), false);
  } finally {
    cleanup(staged.parent);
  }
});

test("adopt.test.mjs (m) the survey names a project's critical paths: its deploy, schema, sign-in and payment files, never its documents", () => {
  const folder = project({
    "package.json": JSON.stringify({ name: "shop", dependencies: { next: "15.0.0", "next-auth": "5.0.0", stripe: "17.0.0", "@stripe/stripe-js": "4.0.0" } }, null, 2),
    "vercel.json": "{}\n",
    "Dockerfile": "FROM node:22\n",
    ".github/workflows/deploy.yml": "name: deploy\non: push\njobs:\n  ship:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx vercel deploy --prod\n",
    "prisma/schema.prisma": "model Order {\n  id Int @id\n}\n",
    "supabase/migrations/0001_init.sql": "create table orders (id int);\n",
    "src/db/schema.ts": "export const orders = {};\n",
    // A file that may hold a secret is never read, whatever it imports.
    ".env.mjs": "import Stripe from \"stripe\";\nexport default Stripe;\n",
    "src/server/passport.ts": "import { Strategy } from \"passport-local\";\nexport const strategy = Strategy;\n",
    "src/middleware.ts": "export function middleware() {}\n",
    "src/app/(auth)/login/page.tsx": "export default function Login() {\n  return null;\n}\n",
    "src/app/api/auth/[...nextauth]/route.ts": "import NextAuth from \"next-auth\";\nexport const GET = NextAuth({});\n",
    "src/server/session.ts": "import { getServerSession } from \"next-auth/next\";\nexport const session = getServerSession;\n",
    "src/billing/plans.ts": "export const plans = [];\n",
    "src/billing/invoice.ts": "import Stripe from \"stripe\";\nexport const make = Stripe;\n",
    "src/lib/pay.ts": "import Stripe from \"stripe\";\nexport const client = Stripe;\n",
    "src/lib/checkout-button.tsx": "export async function load() {\n  return import(\"@stripe/stripe-js\");\n}\n",
    "lib/legacy.js": "const stripe = require('stripe');\nmodule.exports = stripe;\n",
    "app/page.tsx": "// The Stripe docs say: use stripe.\nexport default function Page() {\n  return null;\n}\n",
    "docs/auth/notes.md": "# How sign-in works\n",
  });
  try {
    const survey = surveyProject(folder, { exec: fakeGh() });
    assert.deepEqual(survey.critical_paths, {
      deploy: [".github/workflows/deploy.yml", "Dockerfile", "vercel.json"],
      schema: ["prisma/**", "src/db/schema.ts", "supabase/migrations/**"],
      auth: ["src/app/(auth)/**", "src/app/api/auth/**", "src/middleware.ts", "src/server/passport.ts", "src/server/session.ts"],
      payments: ["lib/legacy.js", "src/billing/**", "src/lib/checkout-button.tsx", "src/lib/pay.ts"],
    });
    const list = criticalList(survey.critical_paths);
    assert.equal(list.length, 15);
    // The runner's own glob matcher (scripts/devos/lib.mjs) reads them as the files they name.
    for (const file of ["src/app/(auth)/login/page.tsx", "src/app/api/auth/[...nextauth]/route.ts", "src/billing/invoice.ts", "prisma/schema.prisma", "supabase/migrations/0001_init.sql", ".github/workflows/deploy.yml"]) {
      assert.equal(matchesAny(file, list), true, file);
    }
    for (const file of ["app/page.tsx", "docs/auth/notes.md", "src/lib/other.ts", ".env.mjs"]) assert.equal(matchesAny(file, list), false, file);
    assert.equal(surveyLines(survey).includes("Critical paths: 15 (deploy 3 · schema 3 · sign-in 5 · payments 4)"), true, surveyLines(survey).join("\n"));
  } finally {
    cleanup(folder);
  }
});

// E38: an older copy of DEV_OS.
test("adopt.test.mjs (n) an older copy's devos.config.json becomes the smallest devos/project.json that keeps its settings, and the engine's additions", () => {
  const defaults = JSON.parse(readFileSync(path.join(root, "payload", "files", "devos", "engine.defaults.json"), "utf8"));
  const config = JSON.parse(JSON.stringify(merge(defaults, { project: "SHOP" })));
  config.$comment = "the copy's own note";
  config.max_attempts = 4;
  config.legacy_option = { on: true };
  // The copy's deep paths: one of its own, and one the engine added since is missing.
  config.reviewer.deep_paths = [...config.reviewer.deep_paths.filter((entry) => entry !== ".github/**"), "src/legacy/**"];
  config.reviewer.modes.light.effort = "low";
  delete config.check_timeout_minutes;
  const project = projectFromConfig(config, defaults);
  assert.deepEqual(project, {
    project: "SHOP",
    max_attempts: 4,
    legacy_option: { on: true },
    reviewer: { deep_paths_extra: ["src/legacy/**"], modes: { light: { effort: "low" } } },
  });
  assert.deepEqual(ownSettings(project).sort(), ["legacy_option.on", "max_attempts", "reviewer.deep_paths_extra", "reviewer.modes.light.effort"]);
  const generated = merge(defaults, project);
  assert.equal(generated.max_attempts, 4);
  assert.deepEqual(generated.legacy_option, { on: true });
  assert.equal(generated.reviewer.modes.light.effort, "low");
  // Nothing the engine has is lost: its deep paths are all there, and its newer settings keep their defaults.
  assert.deepEqual(generated.reviewer.deep_paths, [...defaults.reviewer.deep_paths, "src/legacy/**"]);
  assert.equal(generated.check_timeout_minutes, defaults.check_timeout_minutes);
  assert.deepEqual(projectFromConfig(merge(defaults, {}), defaults), {});
  assert.deepEqual(projectFromConfig(null, defaults), {});
  // Nothing takes away a rule of DEV_OS's: a null or a change of kind is reported, and the surfaces stay the engine's.
  const report = { problems: [], left: [] };
  const risky = JSON.parse(`{"__proto__": {"polluted": true}, "required_checks": null, "required_checks_extra": ["x"], "reviewer": {"human_gate_paths": "none"}, "surfaces": {"reviewer": {"allow": ["**"]}}, "own_flag": null}`);
  assert.deepEqual(projectFromConfig(risky, defaults, report), {});
  // A list of its own the copy adds to DEV_OS's (`_extra`) is never in a generated config, so it is named, not kept.
  assert.deepEqual(report, { problems: ["required_checks (null, where DEV_OS has a list)", "reviewer.human_gate_paths (a string, where DEV_OS has a list)"], left: ["required_checks_extra", "surfaces"] });
  assert.equal({}.polluted, undefined);
});

test("adopt.test.mjs (o) the engine's precedents keep an older copy's own PR-01", () => {
  const engine = "# Precedents\n\n| PR | Ruling | Born from |\n|---|---|---|\n| PR-01 | **Environment profile.** The engine's. | Dev OS |\n| PR-02 | **Fetch, never paste.** | Dev OS |\n";
  const own = "# Precedents\n\n**Live maximum: PR-39.**\n\n| PR-01 | **Environment profile.** The shop runs on Linux, $1 and pnpm. | the shop |\n| PR-02 | Old wording. | — |\n";
  assert.equal(copyPrecedents(engine, own), engine.replace("| PR-01 | **Environment profile.** The engine's. | Dev OS |", "| PR-01 | **Environment profile.** The shop runs on Linux, $1 and pnpm. | the shop |"));
  assert.equal(copyPrecedents(engine, "# Precedents\n"), engine);
});

test("adopt.test.mjs (p) an older copy is adopted only between tasks: an open task branch, a running cycle, or no answer from GitHub stops it", () => {
  const folder = project({ "README.md": "# Shop\n" });
  try {
    const survey = { repository: { slug: "devtest/shop" }, devos: { kind: "copy", markers: ["scripts/devos", ".github/workflows/devos-cycle.yml"] } };
    const gh = (pulls, runs, calls = []) => (cmd, args) => {
      calls.push(args.slice(0, 2).join(" "));
      if (args[0] === "pr") return pulls === null ? { status: 1, stdout: "" } : { status: 0, stdout: JSON.stringify(pulls) };
      return runs === null ? { status: 1, stdout: "" } : { status: 0, stdout: JSON.stringify(runs) };
    };
    assert.deepEqual(copyStops(folder, survey, gh([{ number: 3, headRefName: "fix/readme" }], [{ status: "completed" }])), []);
    assert.deepEqual(copyStops(folder, survey, gh([{ number: 61, headRefName: "task/T21" }], [])), [
      "devos: devtest/shop has a task under way (task/T21, pull request #61); merge or close it first (gh pr merge 61 --repo devtest/shop --squash, or gh pr close 61 --repo devtest/shop), then run devos adopt again",
    ]);
    // Any run that has not completed counts, a status GitHub adds later included.
    for (const status of ["in_progress", "queued", "waiting", "action_required"]) {
      assert.deepEqual(copyStops(folder, survey, gh([], [{ status: "completed" }, { status }])), ["devos: a DEV_OS cycle is running on devtest/shop; wait until it ends (gh run list --repo devtest/shop --workflow devos-cycle.yml shows it), then run devos adopt again"], status);
    }
    for (const [pulls, runs] of [[null, []], [[], null]]) {
      assert.deepEqual(copyStops(folder, survey, gh(pulls, runs)), ["devos: could not ask GitHub whether a task or a DEV_OS cycle is under way on devtest/shop; check gh auth status, then run devos adopt again"]);
    }
    // A task branch is DEV_OS's task/, or the copy's own prefix; an odd prefix never hides a task/ one.
    const prefixed = project({ "README.md": "# Shop\n", "devos.config.json": JSON.stringify({ branch_prefix: "work/" }) });
    try {
      assert.deepEqual(copyStops(prefixed, survey, gh([{ number: 7, headRefName: "work/T02" }, { number: 8, headRefName: "task/T03" }, { number: 9, headRefName: "fix/x" }], [])), [
        "devos: devtest/shop has a task under way (work/T02, pull request #7; task/T03, pull request #8); merge or close it first (gh pr merge 7 --repo devtest/shop --squash, or gh pr close 7 --repo devtest/shop), then run devos adopt again",
      ]);
    } finally {
      cleanup(prefixed);
    }
    // Without the cycle's workflow there is no run to ask about.
    const calls = [];
    assert.deepEqual(copyStops(folder, { ...survey, devos: { kind: "copy", markers: ["scripts/devos"] } }, gh([], null, calls)), []);
    assert.deepEqual(calls, ["pr list"]);
  } finally {
    cleanup(folder);
  }
});

test("adopt.test.mjs (q) a project is an older copy only when it tracks both DEV_OS's cycle workflow and its scripts; some of its files alone stop the adoption", () => {
  const cycle = { ".github/workflows/devos-cycle.yml": "name: devos-cycle\non: push\njobs: {}\n" };
  const folders = [
    project({ "README.md": "# Shop\n", "scripts/devos/runner.mjs": "export {};\n", "docs/method/PRECEDENTS.md": "# Precedents\n" }),
    project({ "README.md": "# Shop\n", ...cycle, "devos.config.json": "{}\n" }),
    // The scripts are there but ignored: an untracked file never makes a copy.
    project({ "README.md": "# Shop\n", ...cycle, ".gitignore": "scripts/\n", "scripts/devos/runner.mjs": "export {};\n" }),
  ];
  try {
    for (const folder of folders) {
      const survey = surveyProject(folder, { exec: fakeGh() });
      assert.equal(survey.devos.kind, "partial", folder);
      const stops = adoptStops(folder, survey, root, fakeGh());
      assert.equal(stops.length, 1, stops.join("\n"));
      assert.match(stops[0], /^devos: devtest\/demo-app tracks some of DEV_OS's files \((.+)\) but not an older copy's cycle workflow and scripts\. Remove them \(git rm -r (\S.*), then git commit -m "Remove DEV_OS's partial files"\), or commit the copy's whole; then run devos adopt again$/);
      // E78: the command names exactly the files the stop names.
      const [, listed, removed] = /\((.+)\) but not.*git rm -r (.+), then git commit/.exec(stops[0]);
      assert.equal(removed, listed.split(", ").join(" "));
    }
    assert.equal(surveyLines(surveyProject(folders[1], { exec: fakeGh() })).includes("DEV_OS: some of its files (.github/workflows/devos-cycle.yml, devos.config.json)"), true);
  } finally {
    for (const folder of folders) cleanup(folder);
  }
});

test("adopt.test.mjs (r) uiReader is a no-op without DEVOS_UI, and with it the marker comes before each read", async () => {
  const previous = process.env.DEVOS_UI;
  delete process.env.DEVOS_UI;
  const plain = () => Promise.resolve("kept");
  plain.drain = () => 1;
  assert.equal(uiReader(plain), plain);
  assert.equal(plain.isTTY, undefined);
  assert.equal(plain.interactive, undefined);
  const chunks = [];
  const write = process.stdout.write;
  process.env.DEVOS_UI = "1";
  process.stdout.write = function writeCaptured(...args) {
    chunks.push(String(args[0]));
    return write.apply(process.stdout, args);
  };
  try {
    const source = () => {
      chunks.push("READ");
      return Promise.resolve("line");
    };
    source.drain = () => 2;
    const wrapped = uiReader(source);
    assert.equal(wrapped.raw, source);
    assert.equal(wrapped.drain, source.drain);
    assert.equal(wrapped.interactive, true);
    assert.equal(source.isTTY, false);
    assert.equal(await wrapped(), "line");
    assert.equal(await wrapped(), "line");
    const out = chunks.join("");
    const marker = "::devos-ask {\"kind\":\"line\"}";
    const first = out.indexOf(marker);
    const read1 = out.indexOf("READ");
    const second = out.indexOf(marker, first + marker.length);
    const read2 = out.indexOf("READ", read1 + 4);
    assert.equal(first >= 0 && first < read1 && read1 < second && second < read2, true, out);
  } finally {
    process.stdout.write = write;
    if (previous === undefined) delete process.env.DEVOS_UI;
    else process.env.DEVOS_UI = previous;
  }
});

test("adopt.test.mjs (s) source folders, the gate's import patterns, and the gitignore lines adopting merges (PR-73)", () => {
  assert.deepEqual(sourceRoots([
    "README.md",
    "src/lib/pay.ts",
    "lib/only.mjs",
    "styles/x.css",
    "components/a.tsx",
    "app/page.tsx",
    "pages/index.js",
    "hooks/use.ts",
    "utils/a.jsx",
    "features/b.js",
    "server/c.ts",
  ]), ["app", "pages", "components", "hooks", "utils", "features", "server", "styles"]);
  const specifiers = ["next-auth", "next-auth/react", "@clerk/nextjs", "better-auth", "stripe", "@stripe/stripe-js", "firebase/auth", "react-native-purchases", "react", "next", "firebase/app", "@supabase/supabase-js"];
  const area = (spec) => AREA_IMPORTS.some(([, re]) => re.test(spec));
  assert.equal(specifiers.filter(area).length, 8);
  assert.equal(specifiers.filter((spec) => !area(spec)).length, 4);
  for (const spec of specifiers) assert.equal(matchesAny(spec, GATE_IMPORTS), area(spec), spec);
  const head = readFileSync(path.join(root, "payload", "files", "dot-gitignore"), "utf8").split("# Node / Next.js")[0];
  const lines = head.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"));
  assert.deepEqual(ADOPT_IGNORE, lines);
});

test("adopt.test.mjs (s) E71: a menu question tells the page its form, and uiReader sends it once, with the step it belongs to", async () => {
  // The terminal's text is unchanged; the form is set on the reader just before each read.
  const seen = [];
  const reader = (answers) => {
    const read = async () => {
      seen.push(read.next ?? null);
      read.next = null;
      return answers.shift();
    };
    return read;
  };
  const out = { text: "", write(chunk) { this.text += chunk; } };
  const options = [{ value: "a", label: "Tool · a — on your account" }, { value: "b", label: "Tool · b" }];
  assert.equal(await select(reader(["2"]), out, { title: "Reviewer — reviews every task", options, defaultIndex: 0, note: "later" }), "b");
  assert.deepEqual(seen.pop(), { form: "choice", title: "Reviewer — reviews every task", options: ["Tool · a — on your account", "Tool · b"], default: 1, note: "later" });
  assert.equal(out.text, "Reviewer — reviews every task\n  1) Tool · a — on your account\n  2) Tool · b\n[default: 1]\nlater\n");
  assert.deepEqual(await multiSelect(reader([","]), { write() {} }, { title: "Strengths", options, defaultIndexes: [], emptyAllowed: true }), []);
  assert.deepEqual(seen.pop(), { form: "choices", title: "Strengths", options: ["Tool · a — on your account", "Tool · b"], defaults: [], empty: true });
  assert.deepEqual(await multiSelect(reader(["1, 2"]), { write() {} }, { title: "Pool", options, defaultIndexes: [1] }), ["a", "b"]);
  assert.deepEqual(seen.pop().defaults, [2]);
  assert.equal(await confirm(reader([""]), { write() {} }, "Save these?", true), true);
  assert.deepEqual(seen.pop(), { form: "confirm", title: "Save these?", yes: "yes", no: "no", yesLabel: "Yes", noLabel: "No", default: "yes" });
  // A plain reader ignores the form; the page's reader sends it with the question, once, and keeps the step.
  const previous = process.env.DEVOS_UI;
  const chunks = [];
  const write = process.stdout.write;
  process.env.DEVOS_UI = "1";
  process.stdout.write = function writeCaptured(...args) {
    chunks.push(String(args[0]));
    return true;
  };
  try {
    const wrapped = uiReader(async () => "1");
    wrapped.step = "agents";
    await select(wrapped, { write() {} }, { title: "Policy", options: [{ value: "x", label: "x" }] });
    await wrapped();
    wrapped.step = "publish";
    await wrapped();
  } finally {
    process.stdout.write = write;
    if (previous === undefined) delete process.env.DEVOS_UI;
    else process.env.DEVOS_UI = previous;
  }
  const marks = chunks.join("").split("\n").filter((line) => line.startsWith("::devos-ask "));
  assert.deepEqual(marks, [
    "::devos-ask {\"form\":\"choice\",\"title\":\"Policy\",\"options\":[\"x\"],\"default\":1,\"kind\":\"line\",\"step\":\"agents\"}",
    "::devos-ask {\"kind\":\"line\",\"step\":\"agents\"}",
    "::devos-ask {\"kind\":\"line\",\"step\":\"publish\"}",
  ]);
});

test("adopt.test.mjs (t) E73 (PR-97): which items of an older copy's devos/setup.json are its own, and the production address its deploy smoke-tested", async () => {
  const { copySmokeAddress, ownSetupItems } = await import("../lib/adopt.mjs");
  const engine = JSON.parse(readFileSync(path.join(root, "payload", "files", "devos", "setup.json"), "utf8")).items;
  const vercel = engine.find((item) => item.id === "supabase-vercel");
  const own = { id: "shop-url", title: "The shop's address", kind: "vercel", names: ["SHOP_URL"], when: ["var:DEVOS_VERCEL"], blocks: "deploy", steps: ["Vercel → Production: SHOP_URL."] };
  const found = ownSetupItems([...engine, { ...vercel, names: [...vercel.names, "SUPABASE_SECRET_KEY"] }, own, { id: "old-pat", kind: "secret", names: ["DEVOS_PAT"] }], engine);
  assert.deepEqual(found.problems, []);
  assert.deepEqual(found.items.map((item) => [item.id, item.names]), [["supabase-vercel-own", ["SUPABASE_SECRET_KEY"]], ["shop-url", ["SHOP_URL"]]]);
  // An id the project's docs/setup-items.json already has is left as that file has it.
  assert.deepEqual(ownSetupItems([own], engine, ["shop-url"]).items, []);
  // An entry without the form of an item is named, never left out quietly.
  assert.deepEqual(ownSetupItems([own, "text", { id: "no-names", kind: "secret", names: [] }, { id: "bad-kind", kind: "file", names: ["A"] }, { id: "low", kind: "secret", names: ["lower_case"] }], engine).problems, ["item 2", "no-names", "bad-kind", "low"]);
  // The production address: only an https:// host in the expression that picks the production target.
  assert.equal(copySmokeAddress("URL: ${{ (inputs.target || 'production') == 'production' && (vars.TOWER_URL || 'https://devos-control-tower.vercel.app') || steps.d.outputs.url }}"), "https://devos-control-tower.vercel.app");
  assert.equal(copySmokeAddress("URL: ${{ inputs.target == 'production' && 'https://shop.example.com/' || steps.d.outputs.url }}"), "https://shop.example.com");
  assert.equal(copySmokeAddress("URL: ${{ vars.SHOP_URL || 'https://shop.example.com' }}"), "");
  assert.equal(copySmokeAddress("URL: ${{ inputs.target == 'production' && 'http://shop.example.com' || '' }}"), "");
  assert.equal(copySmokeAddress(null), "");
  // DEV_OS's own deploy workflow names no fixed address.
  assert.equal(copySmokeAddress(readFileSync(path.join(root, "payload", "files", "dot-github", "workflows", "devos-deploy.yml"), "utf8")), "");
});

test("adopt.test.mjs (u) files with DEV_OS's names: where each goes, what the survey says (E80: an untracked file is a move too), and what still stops", () => {
  // E78: docs/X keeps its place under docs/before-adopt/; any other file keeps its folders, without leading dots.
  assert.equal(asidePath("docs/DECISIONS.md"), "docs/before-adopt/DECISIONS.md");
  assert.equal(asidePath("docs/method/CARRY_FORWARDS.md"), "docs/before-adopt/method/CARRY_FORWARDS.md");
  assert.equal(asidePath(".cursor/rules/00-project.mdc"), "docs/before-adopt/cursor-rules/00-project.mdc");
  assert.equal(asidePath(".github/workflows/devos-ci.yml"), "docs/before-adopt/github-workflows/devos-ci.yml");
  assert.equal(asidePath(".claude/settings.json"), "docs/before-adopt/claude/settings.json");
  assert.equal(asidePath("devos.config.json"), "docs/before-adopt/devos.config.json");
  const folder = project({ "README.md": "# Shop\n", ".gitignore": ".claude/\n", "docs/DECISIONS.md": "# Ours\n", "docs/GLOSSARY.md": "# Terms\n", "docs/before-adopt/GLOSSARY.md": "# Older terms\n" });
  try {
    // E80: ignored and never committed, it is a move too: devos commits a copy, and keeps the original outside.
    write(folder, { ".claude/settings.json": "{}\n" });
    const survey = surveyProject(folder, { exec: fakeGh() });
    assert.equal(survey.ready, true, survey.blockers.join("; "));
    const blocks = adoptBlocks(folder, survey, root, fakeGh());
    assert.deepEqual(blocks.moves, [
      { from: ".claude/settings.json", to: "docs/before-adopt/claude/settings.json", untracked: true },
      { from: "docs/DECISIONS.md", to: "docs/before-adopt/DECISIONS.md" },
    ]);
    assert.deepEqual(blocks.stops, [
      "devos: docs/GLOSSARY.md has a name of DEV_OS's, and docs/before-adopt/GLOSSARY.md, where devos would move it, is taken. Rename that one (git mv docs/before-adopt/GLOSSARY.md docs/before-adopt/GLOSSARY.md.old, then git commit -m \"Make room for devos adopt\"), then run devos adopt again.",
    ]);
    const lines = surveyLines(survey, blocks);
    assert.equal(lines.includes("Move aside: 2 files with DEV_OS's names, to docs/before-adopt/ on the adopt branch after your yes (.claude/settings.json → docs/before-adopt/claude/settings.json (not in git: devos commits a copy, and keeps yours outside the project), docs/DECISIONS.md → docs/before-adopt/DECISIONS.md)"), true, lines.join("\n"));
    assert.deepEqual(lines.slice(-2), ["Ready: no — one thing to fix first, below. Nothing was changed.", ...blocks.stops]);
    // E80: an untracked link, or a folder, at a name of DEV_OS's is not copied: it still stops, with what to do.
    if (process.platform !== "win32") {
      rmSync(path.join(folder, ".claude", "settings.json"));
      symlinkSync(path.join(folder, "README.md"), path.join(folder, ".claude", "settings.json"));
      const linked = adoptBlocks(folder, surveyProject(folder, { exec: fakeGh() }), root, fakeGh());
      assert.equal(linked.moves.some((move) => move.from === ".claude/settings.json"), false);
      assert.equal(linked.stops.at(-1), `devos: these have DEV_OS's names, are not in git, and are folders or links, not files: .claude/settings.json. Move them out of ${folder}, then run devos adopt again.`);
      rmSync(path.join(folder, ".claude", "settings.json"));
      write(folder, { ".claude/settings.json": "{}\n" });
    }
    // The moves alone: ready once they are made; adoptStops, the lines of a stop, adds the move's own line.
    assert.equal(surveyLines(survey, { stops: [], moves: blocks.moves }).at(-1), "Ready: yes, once these 2 files are moved aside; devos adopt asks first. Nothing was changed.");
    assert.equal(adoptStops(folder, survey, root, fakeGh()).at(-1), `devos: these files of yours have names of DEV_OS's: .claude/settings.json, docs/DECISIONS.md. Run devos adopt --move-aside ${folder} to move them to docs/before-adopt/ on the branch devos/adopt (your checkout stays as it is, except that what git does not track leaves it for a copy kept on this computer), or move them yourself, commit, then run devos adopt ${folder}.`);
    // Without blocks, the survey reads as before.
    assert.equal(surveyLines(survey).at(-1), "Ready: yes. Nothing was changed.");
  } finally {
    cleanup(folder);
  }
});

test("adopt.test.mjs (v) E81: names that differ from DEV_OS's only in letter case, found on every system; a guard that crashes on a document; and what each model's line says", () => {
  // From git's own list, so a system that tells the two names apart finds them too.
  const clash = caseClashes(["docs/decisions.md", "docs/glossary.md", "claude.md", "Scripts/devos/x.mjs", "src/app.ts"], ["docs/DECISIONS.md", "docs/GLOSSARY.md", "CLAUDE.md", "scripts/devos/lib.mjs", "docs/PHASES.md"], "/work/shop");
  assert.deepEqual(clash.moves, [{ from: "docs/decisions.md", devos: "docs/DECISIONS.md" }, { from: "docs/glossary.md", devos: "docs/GLOSSARY.md" }]);
  assert.deepEqual(clash.stops, [
    "devos: your folder Scripts/ and DEV_OS's scripts/ differ only in letter case, and Windows and macOS read them as one folder. In /work/shop, git mv Scripts scripts.devos-case, then git mv scripts.devos-case scripts, then git commit -m \"Rename Scripts to scripts\", and run devos adopt again.",
    "devos: your claude.md and DEV_OS's CLAUDE.md differ only in letter case, and DEV_OS adds its rules to that file. In /work/shop, git mv claude.md CLAUDE.md.devos-case, then git mv CLAUDE.md.devos-case CLAUDE.md, then git commit -m \"Rename claude.md to CLAUDE.md\", and run devos adopt again.",
  ]);
  const both = caseClashes(["docs/GLOSSARY.md", "docs/glossary.md"], ["docs/GLOSSARY.md"], "/work/shop");
  assert.deepEqual(both.moves, []);
  assert.deepEqual(both.stops, ["devos: git tracks docs/GLOSSARY.md and docs/glossary.md, names that differ only in letter case, and Windows and macOS read them as one file. Keep one: git rm --cached docs/glossary.md (or rename it), git commit -m \"Keep one docs/GLOSSARY.md\", then run devos adopt again."]);
  assert.equal(moveNote({ from: "docs/decisions.md", to: "docs/before-adopt/decisions.md", case: "docs/DECISIONS.md" }), " (its name differs from DEV_OS's docs/DECISIONS.md only in letter case, and Windows and macOS read the two as one file)");
  assert.equal(moveNote({ from: "docs/DECISIONS.md", to: "docs/before-adopt/DECISIONS.md", untracked: true }, "DEV_OS"), " (not in git: DEV_OS commits a copy, and keeps yours outside the project)");
  assert.equal(moveNote({ from: "docs/DECISIONS.md", to: "docs/before-adopt/DECISIONS.md" }), "");
  // A project with DEV_OS's documents in lower case: each goes aside under its own name, after the same yes.
  const folder = project({ "README.md": "# Shop\n", "docs/decisions.md": "# Ours\n", "docs/glossary.md": "# Terms\n" });
  try {
    const survey = surveyProject(folder, { exec: fakeGh() });
    assert.equal(survey.ready, true, survey.blockers.join("; "));
    const blocks = adoptBlocks(folder, survey, root, fakeGh());
    assert.deepEqual(blocks.moves, [
      { from: "docs/decisions.md", to: "docs/before-adopt/decisions.md", case: "docs/DECISIONS.md" },
      { from: "docs/glossary.md", to: "docs/before-adopt/glossary.md", case: "docs/GLOSSARY.md" },
    ]);
    assert.deepEqual(blocks.stops, []);
    assert.equal(surveyLines(survey, blocks).includes("Move aside: 2 files with DEV_OS's names, to docs/before-adopt/ on the adopt branch after your yes (docs/decisions.md → docs/before-adopt/decisions.md (its name differs from DEV_OS's docs/DECISIONS.md only in letter case, and Windows and macOS read the two as one file), docs/glossary.md → docs/before-adopt/glossary.md (its name differs from DEV_OS's docs/GLOSSARY.md only in letter case, and Windows and macOS read the two as one file))"), true);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  // A guard that cannot read one of DEV_OS's documents goes back to the tool; a finding in the project's code does not.
  const results = { naming: { status: "FAIL", findings: ["guard crashed: docs/GLOSSARY.md §3 has no fenced list of forbidden nouns"] }, secrets: { status: "FAIL", findings: ["src/a.ts:1 a key"] }, imports: { status: "FAIL", findings: ["guard crashed: cannot read src/x.ts"] } };
  assert.deepEqual(documentCrashes(JSON.stringify(results)), ["guard:naming guard crashed: docs/GLOSSARY.md §3 has no fenced list of forbidden nouns"]);
  assert.deepEqual(documentCrashes("not json"), []);
  // Each model's line says where its id comes from and whether an effort follows; the note names each tool's key.
  const detected = [{ toolId: "cursor", status: "installed", signedIn: true, groups: [{ models: [{ id: "grok-4.7-high", available: true, reported: true }] }] }];
  const labels = modelOptions(detected, false, true).map((option) => option.label);
  assert.equal(labels.includes(`Cursor CLI · grok-4.7-high — ${MODEL_MARKS.listed}`), true);
  assert.equal(labels.includes(`Claude Code · claude-opus-5-5 — ${MODEL_MARKS.effort}`), true);
  assert.equal(labels.includes("Gemini CLI · gemini-4-carbon"), true);
  assert.equal(agentListNote(), "Cursor CLI lists the models of your account (\"listed by your account\"); Claude Code, Codex CLI and Gemini CLI do not, so their lists are DEV_OS's. Claude Code and Codex CLI ask the effort after the model (\"effort asked next\"); Cursor CLI's model id carries its effort. On GitHub each tool runs with a key of its own: devos asks for the keys of the tools you choose (and of your modules, a database's among them) at the Keys step, before anything reaches GitHub.");
});

test("adopt.test.mjs (w) E82: the survey fetches GitHub's main first; a checkout behind it or apart from it stops, one ahead of it is a note, and a failed fetch stops", () => {
  const folder = project({ "README.md": "# Shop\n" });
  // The identity every commit here takes: GitHub's runner has no git user of its own.
  const run = (args) => spawnSync("git", [...IDENTITY, ...args], { cwd: folder, encoding: "utf8", windowsHide: true });
  const sha = /[0-9a-f]{7,}/.source;
  try {
    const base = `${path.join(folder, ".git", "devos-github").replaceAll("\\", "/")}/`;
    const bare = `${base}devtest/demo-app.git`;
    let survey = surveyProject(folder, { exec: fakeGh() });
    assert.deepEqual(survey.repository.upstream, { state: "current", behind: 0, ahead: 0, commits: [], error: "" });
    assert.equal(survey.ready, true, survey.blockers.join("; "));
    // GitHub's main moves on by two commits that this checkout lacks.
    for (const message of ["Ship pronunciation", "Fix the letter page"]) assert.equal(run(["commit", "-q", "--allow-empty", "-m", message]).status, 0);
    assert.equal(run(["push", "-q", bare, "main"]).status, 0);
    assert.equal(run(["reset", "-q", "--hard", "HEAD~2"]).status, 0);
    survey = surveyProject(folder, { exec: fakeGh() });
    assert.deepEqual([survey.repository.upstream.state, survey.repository.upstream.behind, survey.repository.upstream.ahead, survey.ready], ["behind", 2, 0, false]);
    assert.match(survey.blockers.join("\n"), new RegExp(`^its main is 2 commits behind GitHub's \\(${sha} Fix the letter page; ${sha} Ship pronunciation\\); run git pull, then devos adopt again$`, "m"));
    // devos adopt --publish takes GitHub's new commits into the branch, so there it is no stop.
    assert.equal(surveyProject(folder, { exec: fakeGh(), behindStops: false }).ready, true);
    // A commit of its own too: the two have diverged.
    assert.equal(run(["commit", "-q", "--allow-empty", "-m", "Only here"]).status, 0);
    survey = surveyProject(folder, { exec: fakeGh() });
    assert.equal(survey.repository.upstream.state, "diverged");
    assert.match(survey.blockers.join("\n"), new RegExp(`^its main and GitHub's have diverged: 1 commit only here, 2 commits only on GitHub \\(${sha} Fix the letter page; ${sha} Ship pronunciation\\); bring them together \\(git pull, then git push what is only here\\), then devos adopt again$`, "m"));
    // Ahead only: the pull request carries what GitHub lacks.
    assert.equal(run(["reset", "-q", "--hard", "refs/remotes/origin/main"]).status, 0);
    assert.equal(run(["commit", "-q", "--allow-empty", "-m", "Not pushed yet"]).status, 0);
    survey = surveyProject(folder, { exec: fakeGh() });
    assert.equal(survey.ready, true, survey.blockers.join("; "));
    assert.equal(survey.notes.includes("its main has 1 commit that GitHub does not have yet; the pull request carries it"), true, survey.notes.join("\n"));
    // A fetch that fails stops, with git's own reason.
    assert.equal(run(["config", "--unset-all", `url.${base}.insteadOf`]).status, 0);
    assert.equal(run(["config", `url.${base}nowhere/.insteadOf`, "https://github.com/"]).status, 0);
    survey = surveyProject(folder, { exec: fakeGh() });
    assert.equal(survey.repository.upstream.state, "failed");
    assert.match(survey.blockers[0], /^git could not fetch GitHub's main \(.+\); the adoption pushes to GitHub at its end, so fix this first$/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

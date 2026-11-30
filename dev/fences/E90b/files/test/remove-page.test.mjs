import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { removalPlan, removalPull, removeFromPage } from "../lib/remove-page.mjs";
import { startUiServer } from "../lib/ui-server.mjs";

// E90b: the project page's Remove DEV_OS runs devos remove (E90) in its two runs, each after the repository's name is
// typed, and only while the plan is the one the page showed. Each test file runs in its own process, so the fake gh is
// put on this process's PATH for (b).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = path.join(root, "bin", "devos.mjs");
const windows = process.platform === "win32";
const SLUG = "acme/demo";
const PULL = "https://github.com/acme/demo/pull/7";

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

const FILES = { phase: "files", engine: "1.0.0", lock: true, remove: ["devos/engine.lock.json"], cut: [], restore: [], edited: [], documents: { remove: false, paths: [] }, keep: [] };
const LEFT = { phase: "github", repository: SLUG, computer: { branches: [], folders: [] }, github: { branches: ["devos/remove"], ruleset: "", secrets: [], variables: [], labels: [], services: ["VERCEL_TOKEN"] } };

test("remove-page.test.mjs (a) the plan, the typed name and the merge are each checked before devos remove runs", () => {
  const parent = mkdtempSync(path.join(tmpdir(), "devos-remove-page-"));
  try {
    const folder = path.join(parent, "project");
    mkdirSync(folder);
    initRepo(folder);
    ok(["remote", "add", "origin", `https://github.com/${SLUG}.git`], folder);
    const runs = [];
    const node = (plan, after = { status: 0, stdout: "devos remove: 1 removed\n", stderr: "" }) => (args, cwd) => {
      runs.push([args.slice(1), cwd]);
      return args.includes("--plan") ? { status: 0, stdout: `${JSON.stringify(plan)}\n`, stderr: "" } : after;
    };
    const calls = [];
    const exec = (answers) => (cmd, args) => {
      calls.push(`${cmd} ${args.join(" ")}`);
      const key = Object.keys(answers).find((start) => `${cmd} ${args.join(" ")}`.startsWith(start));
      return key === undefined ? { status: 0, stdout: "", stderr: "" } : answers[key];
    };
    const none = { status: 1, stdout: "", stderr: "" };
    const noBranch = { "git rev-parse --verify --quiet refs/heads/devos/remove": none };

    // The plan, as devos remove --plan --json prints it; --with-documents when the page asks.
    assert.deepEqual(removalPlan(folder, {}, root, node(FILES), exec(noBranch)), { ok: true, repository: SLUG, plan: FILES, pending: false, pull: "", merged: false, notes: [] });
    removalPlan(folder, { documents: true }, root, node(FILES), exec(noBranch));
    assert.deepEqual(runs.map(([args]) => args), [["remove", folder, "--plan", "--json"], ["remove", folder, "--plan", "--json", "--with-documents"]]);
    assert.deepEqual(removalPlan(folder, {}, root, () => ({ status: 1, stdout: "", stderr: "devos: /x is not a git repository\n" }), exec(noBranch)),
      { ok: false, error: "devos: /x is not a git repository", output: ["devos: /x is not a git repository"] });
    // The removal's branch is here already: its pull request, open first, then merged.
    const pending = { "git rev-parse --verify --quiet refs/heads/devos/remove": { status: 0, stdout: "abc\n", stderr: "" } };
    assert.deepEqual(removalPlan(folder, {}, root, node(FILES), exec({ ...pending, [`gh pr list --repo ${SLUG} --head devos/remove --state open`]: { status: 0, stdout: `${PULL}\n`, stderr: "" } })),
      { ok: true, repository: SLUG, plan: FILES, pending: true, pull: PULL, merged: false, notes: [] });
    assert.deepEqual(removalPlan(folder, {}, root, node(FILES), exec({ ...pending, [`gh pr list --repo ${SLUG} --head devos/remove --state merged`]: { status: 0, stdout: `${PULL}\n`, stderr: "" } })),
      { ok: true, repository: SLUG, plan: FILES, pending: true, pull: PULL, merged: true, notes: [] });
    assert.equal(removalPlan(folder, {}, root, node(LEFT), exec(pending)).pending, false);
    const warned = () => ({ status: 0, stdout: `${JSON.stringify(LEFT)}\n`, stderr: "(node:7) ExperimentalWarning: x\ndevos: gh could not list the rulesets of acme/demo\n" });
    assert.deepEqual(removalPlan(folder, {}, root, warned, exec(noBranch)).notes, ["devos: gh could not list the rulesets of acme/demo"]);

    // devos remove --yes only after the repository's name, typed, and only for the plan the page showed.
    runs.length = 0;
    assert.deepEqual(removeFromPage(folder, { phase: "files", name: "acme/other" }, root, node(FILES), exec(noBranch)), { ok: false, error: `Type the repository's name, ${SLUG}, to say yes.` });
    assert.deepEqual(runs, []);
    assert.deepEqual(removeFromPage(folder, { phase: "github", name: SLUG }, root, node(FILES), exec(noBranch)), { ok: false, error: "What removing DEV_OS does has changed since the page read it. Read it again." });
    assert.deepEqual(removeFromPage(folder, { phase: "files", name: SLUG }, root, node(FILES), exec(pending)), { ok: false, error: "The pull request that removes DEV_OS is made already: merge it on GitHub, then bring this folder up to date." });
    assert.deepEqual(runs.map(([args]) => args.at(-1)), ["--json", "--json"]);
    runs.length = 0;
    const made = removeFromPage(folder, { phase: "files", name: " ACME/Demo ", documents: true }, root, node(FILES), exec({ ...noBranch, [`gh pr list --repo ${SLUG} --head devos/remove --state open`]: { status: 0, stdout: `${PULL}\n`, stderr: "" } }));
    assert.deepEqual(made, { ok: true, pull: PULL, message: "The pull request that removes DEV_OS is open on GitHub, and the cycle is paused. Merge it there, then bring this folder up to date here: the page then shows what DEV_OS left.", output: ["devos remove: 1 removed"] });
    assert.deepEqual(runs, [[["remove", folder, "--plan", "--json", "--with-documents"], folder], [["remove", folder, "--yes", "--with-documents"], folder]]);
    runs.length = 0;
    assert.deepEqual(removeFromPage(folder, { phase: "github", name: SLUG, documents: true }, root, node(LEFT), exec({})),
      { ok: true, pull: "", message: `What DEV_OS left on this computer and on ${SLUG} is deleted. The keys of your services stay (VERCEL_TOKEN): devos remove in a terminal asks about them.`, output: ["devos remove: 1 removed"] });
    assert.deepEqual(runs.at(-1)[0], ["remove", folder, "--yes"]);
    assert.deepEqual(removeFromPage(folder, { phase: "github", name: SLUG }, root, node(LEFT, { status: 1, stdout: "", stderr: "devos: could not delete the branch devos/remove on GitHub\n" }), exec({})),
      { ok: false, error: "devos: could not delete the branch devos/remove on GitHub", output: ["devos: could not delete the branch devos/remove on GitHub"] });

    // The folder is brought up to date only once the pull request is merged, fast-forward only, off the removal's branch.
    calls.length = 0;
    assert.deepEqual(removalPull(folder, exec({})), { ok: false, error: "The pull request that removes DEV_OS is not merged yet: merge it on GitHub first." });
    const merged = { [`gh pr list --repo ${SLUG} --head devos/remove --state merged`]: { status: 0, stdout: `${PULL}\n`, stderr: "" } };
    assert.deepEqual(removalPull(folder, exec({ ...merged, "git branch --show-current": { status: 0, stdout: "devos/remove\n", stderr: "" } })),
      { ok: false, error: "Switch this folder to its default branch first; it is on devos/remove." });
    calls.length = 0;
    assert.deepEqual(removalPull(folder, exec({ ...merged, "git branch --show-current": { status: 0, stdout: "main\n", stderr: "" } })),
      { ok: true, message: "This folder is up to date with GitHub, and DEV_OS's files are gone from it. Below is what DEV_OS left on this computer and on GitHub." });
    assert.deepEqual(calls, [`gh pr list --repo ${SLUG} --head devos/remove --state merged --json url --jq .[].url`, "git branch --show-current", "git pull --ff-only"]);
    assert.deepEqual(removalPull(folder, exec({ ...merged, "git branch --show-current": { status: 0, stdout: "main\n", stderr: "" }, "git pull": none })),
      { ok: false, error: "git pull --ff-only did not finish. The folder may have changes of its own: open it in a terminal and run git status." });
    ok(["remote", "remove", "origin"], folder);
    assert.deepEqual(removeFromPage(folder, { phase: "files", name: SLUG }, root, node(FILES), exec({})), { ok: false, error: "This project has no GitHub repository (git remote origin). Remove DEV_OS in a terminal: devos remove --local." });
  } finally {
    cleanup(parent);
  }
});

// A gh on PATH that answers from a state file and logs every call: list commands print the state as JSON, a delete
// takes the name out of it, pr create opens the pull request, and pr list answers it by its state.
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
  state.rulesets = state.rulesets.filter((row) => row.id !== id);
  writeFileSync(file, JSON.stringify(state));
} else if (args[0] === "api" && args[1].endsWith("/rulesets")) process.stdout.write(JSON.stringify(state.rulesets));
else if (args[0] === "pr" && args[1] === "create") {
  state.pulls.open = "${PULL}";
  writeFileSync(file, JSON.stringify(state));
  process.stdout.write("${PULL}\\n");
} else if (args[0] === "pr" && args[1] === "list" && state.pulls[args[args.indexOf("--state") + 1]]) process.stdout.write(state.pulls[args[args.indexOf("--state") + 1]] + "\\n");
`);
  if (windows) writeFileSync(path.join(dir, "gh.cmd"), "@echo off\r\nnode \"%~dp0gh.mjs\" %*\r\n");
  else {
    writeFileSync(path.join(dir, "gh"), "#!/bin/sh\nexec node \"$(dirname \"$0\")/gh.mjs\" \"$@\"\n");
    chmodSync(path.join(dir, "gh"), 0o755);
  }
}

test("remove-page.test.mjs (b) the server removes DEV_OS in its two runs, each after the typed name, and refuses a plan that changed", async () => {
  const parent = mkdtempSync(path.join(tmpdir(), "devos-remove-page-"));
  const project = path.join(parent, "project");
  const stubs = path.join(parent, "bin");
  const bare = path.join(parent, "origin.git");
  const log = path.join(parent, "gh-log.txt");
  const stateFile = path.join(parent, "gh-state.json");
  const names = ["PATH", "DEVOS_GH_LOG", "DEVOS_GH_STATE", "DEVOS_HOME", "GIT_TERMINAL_PROMPT"];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  mkdirSync(project);
  mkdirSync(stubs);
  writeGh(stubs);
  writeFileSync(log, "");
  writeFileSync(stateFile, JSON.stringify({
    secrets: ["CURSOR_API_KEY", "VERCEL_TOKEN"], variables: ["DEVOS_REPORTING", "APP_REGION"], labels: ["devos:intake", "bug"],
    rulesets: [{ id: 41, name: "devos-main" }], pulls: { open: "", merged: "" },
  }));
  Object.assign(process.env, { PATH: `${stubs}${path.delimiter}${process.env.PATH}`, DEVOS_GH_LOG: log, DEVOS_GH_STATE: stateFile, DEVOS_HOME: parent, GIT_TERMINAL_PROMPT: "0" });
  const state = () => JSON.parse(readFileSync(stateFile, "utf8"));
  const setPulls = (pulls) => writeFileSync(stateFile, JSON.stringify({ ...state(), pulls }));
  let server = null;
  try {
    // An installed, committed project whose GitHub-named origin git reaches in a local bare repository.
    initRepo(project);
    const installed = spawnSync(process.execPath, [bin, "install", project, "--key", "DEMO"], { encoding: "utf8", windowsHide: true });
    assert.equal(installed.status, 0, installed.stdout + installed.stderr);
    ok(["add", "-A"], project);
    ok(["commit", "-q", "-m", "install"], project);
    ok(["init", "-q", "--bare", "-b", "main", bare], parent);
    ok(["remote", "add", "origin", `https://github.com/${SLUG}.git`], project);
    ok(["config", `url.${pathToFileURL(bare).href}.insteadOf`, `https://github.com/${SLUG}.git`], project);
    ok(["push", "-q", "-u", "origin", "main"], project);
    server = await startUiServer({ folder: project, port: 0 });
    const address = `http://127.0.0.1:${server.port}`;
    const call = async (route, body) => {
      const response = await fetch(`${address}${route}`, { method: "POST", headers: { "X-DEVOS-Token": server.token, Origin: address, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };

    // The first run: the plan, then the pull request after the typed name.
    const first = await call("/api/remove/plan", {});
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual([first.body.repository, first.body.plan.phase, first.body.pending, first.body.plan.documents.remove], [SLUG, "files", false, false]);
    assert.equal(first.body.plan.remove.includes("devos/engine.lock.json"), true);
    assert.equal((await call("/api/remove/plan", { documents: true })).body.plan.documents.remove, true);
    assert.deepEqual(await call("/api/remove/plan", { documents: "yes" }), { status: 400, body: { ok: false, errors: ["documents must be true or false."] } });
    assert.deepEqual(await call("/api/remove", { phase: "files" }), { status: 400, body: { ok: false, errors: ["Read what removing DEV_OS does, then type the repository's name."] } });
    assert.deepEqual(await call("/api/remove", { phase: "files", name: "acme/other" }), { status: 400, body: { ok: false, errors: [`Type the repository's name, ${SLUG}, to say yes.`], output: [] } });
    assert.deepEqual(await call("/api/remove", { phase: "github", name: SLUG }), { status: 400, body: { ok: false, errors: ["What removing DEV_OS does has changed since the page read it. Read it again."], output: [] } });
    assert.equal(git(["rev-parse", "--verify", "--quiet", "refs/heads/devos/remove"], project).status, 1);
    const made = await call("/api/remove", { phase: "files", name: "ACME/demo" });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.deepEqual([made.body.pull, made.body.message], [PULL, "The pull request that removes DEV_OS is open on GitHub, and the cycle is paused. Merge it there, then bring this folder up to date here: the page then shows what DEV_OS left."]);
    assert.equal(ok(["ls-remote", "--heads", "origin", "devos/remove"], project).includes("refs/heads/devos/remove"), true);
    assert.equal(ok(["branch", "--show-current"], project).trim(), "main");
    assert.equal(readFileSync(log, "utf8").includes(`variable set DEVOS_PAUSED --body true --repo ${SLUG}`), true);

    // Until it is merged: the page shows the pull request, and neither run goes again.
    const open = await call("/api/remove/plan", {});
    assert.deepEqual([open.body.pending, open.body.pull, open.body.merged], [true, PULL, false]);
    assert.equal((await call("/api/remove", { phase: "files", name: SLUG })).body.errors[0], "The pull request that removes DEV_OS is made already: merge it on GitHub, then bring this folder up to date.");
    assert.deepEqual(await call("/api/remove/pull", {}), { status: 400, body: { ok: false, errors: ["The pull request that removes DEV_OS is not merged yet: merge it on GitHub first."], output: [] } });

    // Merged on GitHub: this folder comes up to date, and the second run is what DEV_OS left.
    ok(["push", "-q", "origin", "devos/remove:main"], project);
    setPulls({ open: "", merged: PULL });
    const pulled = await call("/api/remove/pull", {});
    assert.equal(pulled.status, 200, JSON.stringify(pulled.body));
    assert.equal(existsSync(path.join(project, "devos", "engine.lock.json")), false);
    const left = await call("/api/remove/plan", {});
    assert.equal(left.status, 200, JSON.stringify(left.body));
    assert.deepEqual([left.body.pending, left.body.notes], [false, []]);
    assert.deepEqual(left.body.plan, {
      phase: "github",
      repository: SLUG,
      computer: { branches: ["devos/remove"], folders: [] },
      github: { branches: ["devos/remove"], ruleset: "devos-main", secrets: ["CURSOR_API_KEY"], variables: ["DEVOS_REPORTING"], labels: ["devos:intake"], services: ["VERCEL_TOKEN"] },
    });
    assert.equal((await call("/api/remove", { phase: "files", name: SLUG })).body.errors[0], "What removing DEV_OS does has changed since the page read it. Read it again.");
    const cleared = await call("/api/remove", { phase: "github", name: SLUG });
    assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
    assert.equal(cleared.body.message, `What DEV_OS left on this computer and on ${SLUG} is deleted. The keys of your services stay (VERCEL_TOKEN): devos remove in a terminal asks about them.`);
    assert.equal(git(["rev-parse", "--verify", "--quiet", "refs/heads/devos/remove"], project).status, 1);
    assert.equal(ok(["ls-remote", "--heads", "origin", "devos/remove"], project), "");
    const { secrets, variables, labels, rulesets } = state();
    assert.deepEqual({ secrets, variables, labels, rulesets }, { secrets: ["VERCEL_TOKEN"], variables: ["APP_REGION"], labels: ["bug"], rulesets: [] });
    const after = await call("/api/remove/plan", {});
    assert.deepEqual(after.body.plan.github, { branches: [], ruleset: "", secrets: [], variables: [], labels: [], services: ["VERCEL_TOKEN"] });
    // What gh could not read is said apart (devos remove --plan --json writes it to stderr), and the plan still reads.
    writeFileSync(stateFile, JSON.stringify({ ...state(), rulesets: null }));
    const unread = await call("/api/remove/plan", {});
    assert.deepEqual([unread.status, unread.body.plan.phase, unread.body.notes], [200, "github", [`devos: gh could not list the rulesets of ${SLUG}; if Settings → Rules → Rulesets shows devos-main, delete it there`]]);
  } finally {
    if (server) await server.close();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    cleanup(parent);
  }
});

test("remove-page.test.mjs (c) the project's page has Remove DEV_OS: the plan, the typed name, then what DEV_OS left", () => {
  const js = readFileSync(path.join(root, "lib", "ui", "app.js"), "utf8");
  for (const text of [
    "data.repository ? removalSection(hub) : null,",
    "if (hub.removal?.after) {",
    "await api(\"/api/remove/plan\", { method: \"POST\", body });",
    "go.disabled = removal.busy || input.value.trim().toLowerCase() !== repository.toLowerCase();",
    "removalConfirm(hub, repository, \"Remove DEV_OS by pull request\", { phase: \"files\", documents: plan.documents.remove })",
    "removalAct(hub, \"/api/remove/pull\")",
    "removalConfirm(hub, repository, \"Clear DEV_OS from GitHub\", { phase: \"github\" })",
    "\"Remove the documents DEV_OS wrote for the project too, with docs/method/\"",
  ]) {
    assert.equal(js.includes(text), true, text);
  }
  const server = readFileSync(path.join(root, "lib", "ui-server.mjs"), "utf8");
  assert.equal(server.includes("const removeRoutes = [\"/api/remove/plan\", \"/api/remove\", \"/api/remove/pull\"];"), true);
});

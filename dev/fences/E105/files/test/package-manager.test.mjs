// E89 (PR-112): each project keeps its own package manager: npm, pnpm, yarn or bun, recorded once
// (stack.package_manager), installed at its pin, and used by every install and script DEV_OS runs.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { commands, detect, MANAGERS, packageManager, packageManagerField, resolve, setupPlan, yarnBerry } from "../payload/files/scripts/devos/package-manager.mjs";
import { cleanup } from "./harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const windows = process.platform === "win32";
const defaults = JSON.parse(readFileSync(path.join(root, "payload", "files", "devos", "engine.defaults.json"), "utf8"));
const cfg = (manager = "") => ({ tool_versions: defaults.tool_versions, stack: { ...defaults.stack, package_manager: manager } });

/** A folder with these files. */
function folder(files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "devos-pm-"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
  return dir;
}

/** An installed project (the engine's scripts), with its devos.config.json written from these settings. */
function staged(settings = {}, files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "devos-pm-staged-"));
  assert.equal(spawnSync(process.execPath, [path.join(root, "tools", "stage.mjs"), dir], { encoding: "utf8", windowsHide: true }).status, 0);
  assert.equal(spawnSync("git", ["init", "-q"], { cwd: dir, windowsHide: true }).status, 0);
  const project = JSON.parse(readFileSync(path.join(root, "payload", "templates", "devos", "project.json"), "utf8").replaceAll("__PROJECT_KEY__", "DEMO"));
  Object.assign(project, settings);
  writeFileSync(path.join(dir, "devos", "project.json"), `${JSON.stringify(project, null, 2)}\n`);
  const written = spawnSync(process.execPath, ["scripts/devos/config.mjs", "--write"], { cwd: dir, encoding: "utf8", windowsHide: true });
  assert.equal(written.status, 0, written.stderr || written.stdout);
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(dir, file), text);
  return dir;
}

const pm = (dir, args, env = {}) => spawnSync(process.execPath, ["scripts/devos/package-manager.mjs", ...args], { cwd: dir, encoding: "utf8", windowsHide: true, env: { ...process.env, DEVOS_PACKAGE_MANAGER: "", ...env } });

test("package-manager.test.mjs (a) the manager: DEVOS_PACKAGE_MANAGER, then stack.package_manager, then the lockfile, then packageManager, then npm", () => {
  const dirs = [];
  try {
    const at = (files) => {
      const dir = folder(files);
      dirs.push(dir);
      return dir;
    };
    assert.deepEqual(MANAGERS, ["npm", "pnpm", "yarn", "bun"]);
    for (const [file, name] of [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lock", "bun"], ["bun.lockb", "bun"], ["package-lock.json", "npm"]]) {
      assert.deepEqual(detect(at({ "package.json": "{}", [file]: "" })), { name, from: file }, file);
    }
    // The survey's order: pnpm's lockfile first.
    assert.equal(detect(at({ "package.json": "{}", "package-lock.json": "", "pnpm-lock.yaml": "" })).name, "pnpm");
    const field = at({ "package.json": JSON.stringify({ packageManager: "yarn@4.5.1+sha512.abc" }) });
    assert.deepEqual(packageManagerField(field), { name: "yarn", version: "4.5.1" });
    assert.deepEqual(detect(field), { name: "yarn", from: "package.json packageManager" });
    assert.equal(packageManagerField(at({ "package.json": JSON.stringify({ packageManager: "deno@2.0.0" }) })), null);
    const none = at({ "package.json": "{}" });
    assert.deepEqual(detect(none), { name: "npm", from: "no lockfile and no packageManager: npm ships with Node" });
    const locked = at({ "package.json": "{}", "package-lock.json": "" });
    assert.deepEqual(resolve({ root: locked, cfg: cfg("pnpm"), env: {} }), { name: "pnpm", from: "stack.package_manager" });
    assert.deepEqual(resolve({ root: locked, cfg: cfg("bun"), env: { DEVOS_PACKAGE_MANAGER: "yarn" } }), { name: "yarn", from: "DEVOS_PACKAGE_MANAGER" });
    assert.deepEqual(resolve({ root: locked, cfg: cfg("rush"), env: { DEVOS_PACKAGE_MANAGER: "pip" } }), { name: "npm", from: "package-lock.json" });
  } finally {
    for (const dir of dirs) cleanup(dir);
  }
});

test("package-manager.test.mjs (b) each manager's frozen install, run, exec and lockfile; Yarn 2+ by its packageManager or .yarnrc.yml", () => {
  const dirs = [folder({ "package.json": "{}" }), folder({ "package.json": JSON.stringify({ packageManager: "yarn@4.5.1" }) }), folder({ "package.json": "{}", ".yarnrc.yml": "nodeLinker: node-modules\n" }), folder({ "package.json": JSON.stringify({ packageManager: "yarn@1.22.19" }), ".yarnrc.yml": "" }), folder({ "package.json": "{}", "bun.lockb": "" })];
  const [plain, berry, rc, classic, binary] = dirs;
  try {
    const shape = (name, dir = plain) => {
      const c = commands(name, { root: dir });
      return [c.install.join(" "), c.run("test").join(" "), c.exec("next", ["start", "-p", "3000"]).join(" "), c.lockfile];
    };
    assert.deepEqual(shape("npm"), ["npm ci", "npm run test", "npm exec -- next start -p 3000", "package-lock.json"]);
    assert.deepEqual(shape("pnpm"), ["pnpm install --frozen-lockfile", "pnpm run test", "pnpm exec next start -p 3000", "pnpm-lock.yaml"]);
    assert.deepEqual(shape("yarn"), ["yarn install --frozen-lockfile", "yarn run test", "yarn run next start -p 3000", "yarn.lock"]);
    assert.deepEqual(shape("yarn", berry), ["yarn install --immutable", "yarn run test", "yarn run next start -p 3000", "yarn.lock"]);
    assert.deepEqual([yarnBerry(berry), yarnBerry(rc), yarnBerry(classic), yarnBerry(plain)], [true, true, false, false]);
    assert.deepEqual(shape("bun"), ["bun install --frozen-lockfile", "bun run test", "bun x next start -p 3000", "bun.lock"]);
    assert.equal(commands("bun", { root: binary }).lockfile, "bun.lockb");
    assert.throws(() => commands("pip"), /^Error: package-manager: pip is not npm, pnpm, yarn or bun$/);
    const found = packageManager({ root: plain, cfg: cfg("pnpm"), env: {} });
    assert.deepEqual([found.name, found.from, found.install.join(" ")], ["pnpm", "stack.package_manager", "pnpm install --frozen-lockfile"]);
  } finally {
    for (const dir of dirs) cleanup(dir);
  }
});

test("package-manager.test.mjs (c) the install at its pin (PR-93): the project's own exact packageManager, else tool_versions; Yarn 2+ through a pinned Corepack; npm is Node's own", () => {
  const dirs = [];
  try {
    const plan = (files, manager = "") => {
      const dir = folder({ "package.json": "{}", ...files });
      dirs.push(dir);
      return setupPlan({ root: dir, cfg: cfg(manager), env: {} });
    };
    assert.deepEqual(plan({ "package-lock.json": "" }), { name: "npm", version: "", from: "package-lock.json", steps: [] });
    assert.deepEqual(plan({ "pnpm-lock.yaml": "" }), { name: "pnpm", version: "10.34.10", from: "pnpm-lock.yaml", steps: [["npm", "install", "-g", "pnpm@10.34.10"]] });
    assert.deepEqual(plan({ "package.json": JSON.stringify({ packageManager: "pnpm@9.15.4+sha512.x" }), "pnpm-lock.yaml": "" }).steps, [["npm", "install", "-g", "pnpm@9.15.4"]]);
    // A packageManager that is not an exact version, or names another manager, takes the engine's pin.
    assert.deepEqual(plan({ "package.json": JSON.stringify({ packageManager: "pnpm@latest" }), "pnpm-lock.yaml": "" }).steps, [["npm", "install", "-g", "pnpm@10.34.10"]]);
    assert.deepEqual(plan({ "package.json": JSON.stringify({ packageManager: "yarn@4.5.1" }) }, "pnpm").steps, [["npm", "install", "-g", "pnpm@10.34.10"]]);
    assert.deepEqual(plan({ "yarn.lock": "" }).steps, [["npm", "install", "-g", "yarn@1.22.22"]]);
    assert.deepEqual(plan({ "package.json": JSON.stringify({ packageManager: "yarn@1.22.19" }), "yarn.lock": "" }).steps, [["npm", "install", "-g", "yarn@1.22.19"]]);
    assert.deepEqual(plan({ "package.json": JSON.stringify({ packageManager: "yarn@4.5.1" }), "yarn.lock": "" }), {
      name: "yarn", version: "4.5.1", from: "yarn.lock", steps: [["npm", "install", "-g", "corepack@0.37.0"], ["corepack", "enable", "yarn"], ["corepack", "install"]],
    });
    assert.deepEqual(plan({ "bun.lock": "" }).steps, [["npm", "install", "-g", "bun@1.4.5"]]);
    // A missing pin stops the install, as pins.mjs does.
    const dir = folder({ "package.json": "{}", "bun.lock": "" });
    dirs.push(dir);
    assert.throws(() => setupPlan({ root: dir, cfg: { tool_versions: {} }, env: {} }), /^Error: pins: tool_versions\.bun must be an exact version such as 1\.2\.3, not missing/);
  } finally {
    for (const dir of dirs) cleanup(dir);
  }
});

test("package-manager.test.mjs (d) the CLI in an installed project: name, command and lockfile from its files; setup installs the pin and writes DEVOS_PACKAGE_MANAGER for the later steps", { skip: windows && "a stand-in npm cannot run without a shell on Windows" }, () => {
  const dir = staged({}, { "package.json": JSON.stringify({ name: "demo", private: true }), "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" });
  const bin = mkdtempSync(path.join(tmpdir(), "devos-pm-bin-"));
  try {
    assert.equal(pm(dir, ["name"]).stdout, "pnpm\n");
    assert.equal(pm(dir, ["command", "install"]).stdout, "pnpm install --frozen-lockfile\n");
    assert.equal(pm(dir, ["command", "run", "typecheck"]).stdout, "pnpm run typecheck\n");
    assert.equal(pm(dir, ["command", "exec", "playwright", "install", "--with-deps", "chromium"]).stdout, "pnpm exec playwright install --with-deps chromium\n");
    assert.equal(pm(dir, ["lockfile"]).stdout, "pnpm-lock.yaml\n");
    // Main's choice, written by setup, holds whatever the branch's files say.
    assert.equal(pm(dir, ["command", "install"], { DEVOS_PACKAGE_MANAGER: "npm" }).stdout, "npm ci\n");
    const refused = pm(dir, ["command", "run"]);
    assert.equal(refused.status, 1);
    assert.equal(refused.stderr, "package-manager: command install | audit | run <script> | exec <bin> [args…]\n");
    // setup: a stand-in npm records what it was asked to install.
    const log = path.join(bin, "npm.log");
    writeFileSync(path.join(bin, "npm"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\n`);
    chmodSync(path.join(bin, "npm"), 0o755);
    const env = path.join(bin, "github.env");
    writeFileSync(env, "");
    const done = pm(dir, ["setup"], { PATH: `${bin}${path.delimiter}${process.env.PATH}`, GITHUB_ENV: env });
    assert.equal(done.status, 0, done.stdout + done.stderr);
    assert.equal(done.stdout, "$ npm install -g pnpm@10.34.10\npackage manager: pnpm 10.34.10 (pnpm-lock.yaml)\n");
    assert.equal(readFileSync(log, "utf8"), "install -g pnpm@10.34.10\n");
    assert.equal(readFileSync(env, "utf8"), "DEVOS_PACKAGE_MANAGER=pnpm\nCOREPACK_ENABLE_DOWNLOAD_PROMPT=0\n");
    // An npm project installs nothing: npm is Node's own.
    const npm = staged({}, { "package.json": "{}", "package-lock.json": "{}" });
    try {
      assert.equal(pm(npm, ["setup"], { PATH: `${bin}${path.delimiter}${process.env.PATH}`, GITHUB_ENV: env }).stdout, "package manager: npm (Node's own) (package-lock.json)\n");
      assert.equal(readFileSync(log, "utf8"), "install -g pnpm@10.34.10\n");
    } finally {
      cleanup(npm);
    }
  } finally {
    cleanup(dir);
    cleanup(bin);
  }
});

test("package-manager.test.mjs (e) the workflows' steps as written: setup from main, then the install, the checks and the browser with the same manager", { skip: windows && "the steps run in bash" }, () => {
  const workflows = path.join(root, "payload", "files", "dot-github", "workflows");
  const read = (file) => readFileSync(path.join(workflows, file), "utf8");
  const ci = read("ci.yml");
  const step = (text, name) => {
    const start = text.indexOf(`      - name: ${name}\n`);
    assert.ok(start >= 0, name);
    const end = text.indexOf("\n      - ", start + 1);
    const block = text.slice(start, end < 0 ? undefined : end);
    return block.slice(block.indexOf("run: |\n") + "run: |\n".length).split("\n").map((line) => line.replace(/^ {10}/, "")).join("\n");
  };
  const install = step(ci, "Install");
  const dir = staged({}, { "package.json": JSON.stringify({ name: "demo", private: true, scripts: { typecheck: "node -e \"process.exit(0)\"" } }), "package-lock.json": JSON.stringify({ name: "demo", lockfileVersion: 3, requires: true, packages: { "": { name: "demo" } } }) });
  try {
    const ran = spawnSync("bash", ["-c", install], { cwd: dir, encoding: "utf8", env: { ...process.env, DEVOS_PACKAGE_MANAGER: "", npm_config_audit: "false", npm_config_fund: "false" } });
    assert.equal(ran.status, 0, ran.stdout + ran.stderr);
    // npm ci with the project's own lockfile, not pnpm.
    assert.match(ran.stdout + ran.stderr, /up to date/);
    // The checks run the same manager's scripts.
    const checks = spawnSync(process.execPath, ["scripts/devos/run-checks.mjs"], { cwd: dir, encoding: "utf8", windowsHide: true, timeout: 120000 });
    assert.equal(checks.status, 0, checks.stdout + checks.stderr);
    const report = JSON.parse(readFileSync(path.join(dir, ".devos", "ci-results.json"), "utf8"));
    assert.deepEqual(report.results.find((item) => item.name === "typecheck").command, "npm run typecheck");
  } finally {
    cleanup(dir);
  }
  for (const [file, setups, installs, browsers] of [["ci.yml", 1, 1, 0], ["devos-work.yml", 1, 2, 2], ["devos-deploy.yml", 1, 1, 0]]) {
    const text = read(file);
    const count = (needle) => text.split(needle).length - 1;
    assert.deepEqual([
      count("node scripts/devos/package-manager.mjs setup"),
      count('read -ra install <<< "$(node scripts/devos/package-manager.mjs command install)"'),
      count('read -ra browser <<< "$(node scripts/devos/package-manager.mjs command exec playwright install --with-deps chromium)"'),
      /\bpnpm\b/.test(text),
    ], [setups, installs, browsers, false], file);
  }
  // In the work job the setup runs from main's checkout, before the task branch is checked out.
  const work = read("devos-work.yml");
  assert.ok(work.indexOf("node scripts/devos/package-manager.mjs setup") < work.indexOf("- name: Check out the task branch"));
});

test("package-manager.test.mjs (f) devos init records pnpm, adopt the project's own, and upgrade an older project's once, in its pull request", () => {
  const init = readFileSync(path.join(root, "lib", "init.mjs"), "utf8");
  assert.equal(init.includes('...(stackEntry.toolchain === "node" ? { package_manager: "pnpm" } : {}),'), true);
  const catalogue = JSON.parse(readFileSync(path.join(root, "lib", "data", "catalogue.json"), "utf8"));
  assert.equal(catalogue.stacks.filter((stack) => stack.toolchain === "node").every((stack) => stack.commands.install === "pnpm install --frozen-lockfile"), true);
  // The defaults leave it out, so a stack of another toolchain never carries it.
  assert.equal(Object.hasOwn(defaults.stack, "package_manager"), false);
  assert.match(defaults.stack.$comment, /PR-112: node runs package\.json scripts with package_manager/);
  const blueprint = readFileSync(path.join(root, "lib", "data", "adopt-blueprint.md"), "utf8");
  assert.equal(blueprint.includes("own package manager, `stack.package_manager`, which devos writes: never change it, and never add another\n     manager's lockfile."), true);
});

test("package-manager.test.mjs (g) Cursor's hook refuses a dependency added with any manager but the project's; the kits allow each manager's scripts", () => {
  const dir = staged({ stack: { ...defaults.stack, package_manager: "npm" } }, { "package.json": "{}" });
  try {
    const hook = (command) => JSON.parse(spawnSync(process.execPath, [".cursor/hooks/shell-policy.mjs"], { cwd: dir, input: JSON.stringify({ command }), encoding: "utf8", windowsHide: true, env: { ...process.env, DEVOS_PACKAGE_MANAGER: "" } }).stdout);
    assert.equal(hook("npm install left-pad").permission, "allow");
    assert.equal(hook("npm install -g vercel").permission, "allow");
    for (const command of ["pnpm add left-pad", "yarn add left-pad", "bun add left-pad", "pnpm install"]) {
      const answer = hook(command);
      assert.equal(answer.permission, "deny", command);
      assert.match(answer.user_message, /^Dev OS policy: This project uses npm, not (pnpm|yarn|bun) \(stack\.package_manager\); add dependencies with npm\.$/, command);
    }
    assert.equal(hook("pnpm add -g left-pad").permission, "allow");
  } finally {
    cleanup(dir);
  }
  const files = path.join(root, "payload", "files");
  const settings = JSON.parse(readFileSync(path.join(files, "dot-claude", "settings.json"), "utf8")).permissions.allow;
  for (const rule of ["Bash(pnpm run *)", "Bash(npm run *)", "Bash(npm test *)", "Bash(npm exec -- vitest *)", "Bash(yarn run *)", "Bash(bun run *)", "Bash(node scripts/devos/run-checks.mjs)"]) assert.equal(settings.includes(rule), true, rule);
  for (const kit of ["dot-cursor/cli.json", "devos/roles/cursor-reviewer/cli.json", "devos/roles/cursor-planner/cli.json"]) {
    const allow = JSON.parse(readFileSync(path.join(files, ...kit.split("/")), "utf8")).permissions.allow;
    assert.deepEqual(["Shell(pnpm)", "Shell(npm)", "Shell(yarn)", "Shell(bun)"].map((rule) => allow.includes(rule)), [true, true, true, true], kit);
  }
  const rule = readFileSync(path.join(files, "dot-cursor", "rules", "40-environment.mdc"), "utf8");
  assert.equal(/pnpm 10|pnpm for JavaScript|Never `npm install`/.test(rule), false);
});

#!/usr/bin/env node
// PR-112: the project's own package manager, npm, pnpm, yarn or bun, for every install and every script DEV_OS runs.
// Its name is `stack.package_manager` in devos.config.json (from devos/project.json, which devos init, devos adopt and
// devos upgrade write). A project without it is read from its lockfile, then package.json `packageManager`, then npm,
// which ships with Node. DEVOS_PACKAGE_MANAGER, which a workflow's setup step writes from main's checkout, comes
// first: the trusted jobs install and run what main names, never what a branch names.
// Versions (PR-93): the project's `packageManager` field when it names an exact version of the same manager, else the
// engine's pin in tool_versions (pins.mjs); npm is Node's own. Yarn 2 and later install through Corepack, pinned too.
// Usage: node scripts/devos/package-manager.mjs name                        → npm | pnpm | yarn | bun
//        node scripts/devos/package-manager.mjs setup                       → installs it at its pin (a workflow step)
//        node scripts/devos/package-manager.mjs command install             → the frozen install, as one line
//        node scripts/devos/package-manager.mjs command run <script>        → the script's run
//        node scripts/devos/package-manager.mjs command exec <bin> [args…]  → a binary of the project's own
//        node scripts/devos/package-manager.mjs command audit               → its audit, as JSON (PR-113)
//        node scripts/devos/package-manager.mjs lockfile                    → the lockfile it installs from
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./lib.mjs";
import { pin } from "./pins.mjs";

export const MANAGERS = ["npm", "pnpm", "yarn", "bun"];
// The lockfiles in the order adopt's survey reads them (lib/adopt.mjs stackFacts).
export const LOCKFILES = [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lock", "bun"], ["bun.lockb", "bun"], ["package-lock.json", "npm"]];
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;

function readConfig(root) {
  try {
    return JSON.parse(readFileSync(path.join(root, "devos.config.json"), "utf8"));
  } catch {
    return {};
  }
}

/** package.json `packageManager` as { name, version } ("pnpm@10.1.0+sha512.…" → pnpm, 10.1.0), or null. */
export function packageManagerField(root = ROOT) {
  let value;
  try {
    value = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"))?.packageManager;
  } catch {
    return null;
  }
  const match = /^([a-z]+)@([^+\s]+)/.exec(typeof value === "string" ? value.trim() : "");
  if (!match || !MANAGERS.includes(match[1])) return null;
  return { name: match[1], version: match[2] };
}

/** The manager a tree's files name, without its settings: { name, from }; npm when nothing names one. */
export function detect(root = ROOT) {
  for (const [file, name] of LOCKFILES) if (existsSync(path.join(root, file))) return { name, from: file };
  const field = packageManagerField(root);
  if (field) return { name: field.name, from: "package.json packageManager" };
  return { name: "npm", from: "no lockfile and no packageManager: npm ships with Node" };
}

/** The project's manager: { name, from }. DEVOS_PACKAGE_MANAGER, then stack.package_manager, then its files. */
export function resolve({ root = ROOT, cfg = readConfig(root), env = process.env } = {}) {
  if (MANAGERS.includes(env.DEVOS_PACKAGE_MANAGER)) return { name: env.DEVOS_PACKAGE_MANAGER, from: "DEVOS_PACKAGE_MANAGER" };
  const recorded = cfg?.stack?.package_manager;
  if (MANAGERS.includes(recorded)) return { name: recorded, from: "stack.package_manager" };
  return detect(root);
}

/** Whether a yarn project is on Yarn 2 or later: its packageManager names 2+, or it has a .yarnrc.yml. */
export function yarnBerry(root = ROOT) {
  const field = packageManagerField(root);
  if (field?.name === "yarn" && EXACT.test(field.version)) return Number(field.version.split(".")[0]) >= 2;
  return existsSync(path.join(root, ".yarnrc.yml"));
}

/**
 * The commands of `name`: install (frozen), run(script), exec(bin, args) and audit (its JSON, PR-113) as argument
 * lists, and its lockfile. Yarn 2+ audits the transitive dependencies of every workspace, as the others do.
 */
export function commands(name, { root = ROOT } = {}) {
  const berry = name === "yarn" && yarnBerry(root);
  const table = {
    npm: { install: ["npm", "ci"], audit: ["npm", "audit", "--json"], run: (s) => ["npm", "run", s], exec: (b, a) => ["npm", "exec", "--", b, ...a], lockfile: "package-lock.json" },
    pnpm: { install: ["pnpm", "install", "--frozen-lockfile"], audit: ["pnpm", "audit", "--audit-level", "high", "--json"], run: (s) => ["pnpm", "run", s], exec: (b, a) => ["pnpm", "exec", b, ...a], lockfile: "pnpm-lock.yaml" },
    yarn: { install: ["yarn", "install", berry ? "--immutable" : "--frozen-lockfile"], audit: berry ? ["yarn", "npm", "audit", "--all", "--recursive", "--json"] : ["yarn", "audit", "--json"], run: (s) => ["yarn", "run", s], exec: (b, a) => ["yarn", "run", b, ...a], lockfile: "yarn.lock" },
    bun: { install: ["bun", "install", "--frozen-lockfile"], audit: ["bun", "audit", "--json"], run: (s) => ["bun", "run", s], exec: (b, a) => ["bun", "x", b, ...a], lockfile: existsSync(path.join(root, "bun.lockb")) && !existsSync(path.join(root, "bun.lock")) ? "bun.lockb" : "bun.lock" },
  };
  const entry = table[name];
  if (!entry) throw new Error(`package-manager: ${name} is not npm, pnpm, yarn or bun`);
  return { name, berry, ...entry, exec: (bin, args = []) => entry.exec(bin, args) };
}

/** The project's manager with its commands, for the scripts that run checks and start the app. */
export function packageManager(options = {}) {
  const found = resolve(options);
  return { ...commands(found.name, options), from: found.from };
}

/**
 * What installs the manager at its pin (PR-93): { name, version, from, steps }, each step an argument list. npm is
 * Node's own; yarn 2+ comes through Corepack at the packageManager version; otherwise the field's exact version of the
 * same manager, else tool_versions.
 */
export function setupPlan({ root = ROOT, cfg = readConfig(root), env = process.env } = {}) {
  const found = resolve({ root, cfg, env });
  if (found.name === "npm") return { name: "npm", version: "", from: found.from, steps: [] };
  const field = packageManagerField(root);
  const own = field?.name === found.name && EXACT.test(field.version) ? field.version : "";
  if (found.name === "yarn" && yarnBerry(root)) {
    // Corepack reads packageManager; without one, a checked-in .yarnrc.yml yarnPath is run by Yarn 1 itself.
    if (own) return { name: "yarn", version: own, from: found.from, steps: [["npm", "install", "-g", pin(cfg, "corepack")], ["corepack", "enable", "yarn"], ["corepack", "install"]] };
  }
  const spec = own ? `${found.name}@${own}` : pin(cfg, found.name);
  return { name: found.name, version: spec.slice(spec.lastIndexOf("@") + 1), from: found.from, steps: [["npm", "install", "-g", spec]] };
}

function main(argv) {
  const [verb, ...rest] = argv;
  try {
    if (verb === "name") return console.log(resolve().name);
    if (verb === "lockfile") return console.log(packageManager().lockfile);
    if (verb === "command") {
      const pm = packageManager();
      const [what, first, ...more] = rest;
      const line = what === "install" ? pm.install : what === "audit" ? pm.audit : what === "run" && first ? pm.run(first) : what === "exec" && first ? pm.exec(first, more) : null;
      if (!line) throw new Error("package-manager: command install | audit | run <script> | exec <bin> [args…]");
      return console.log(line.join(" "));
    }
    if (verb === "setup") {
      const plan = setupPlan();
      const env = { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" };
      for (const step of plan.steps) {
        console.log(`$ ${step.join(" ")}`);
        const done = spawnSync(step[0], step.slice(1), { cwd: ROOT, stdio: "inherit", env, shell: process.platform === "win32" });
        if (done.status !== 0) throw new Error(`package-manager: ${step.join(" ")} failed`);
      }
      // The later steps run what main named, whatever the branch's files say.
      if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `DEVOS_PACKAGE_MANAGER=${plan.name}\nCOREPACK_ENABLE_DOWNLOAD_PROMPT=0\n`);
      return console.log(`package manager: ${plan.name}${plan.version ? ` ${plan.version}` : " (Node's own)"} (${plan.from})`);
    }
    throw new Error("package-manager: name | setup | command install | command audit | command run <script> | command exec <bin> [args…] | lockfile");
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

// Run as a script, by any path to it, a linked folder's included.
const self = (() => {
  try {
    return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();
if (self) main(process.argv.slice(2));

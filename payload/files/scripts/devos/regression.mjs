#!/usr/bin/env node
// The regression proof (PR-118): a product bug fix proves itself. Its fence's `- Regression:` line names the command
// that runs only the new test and the test files (fence-check.mjs regressionLine). The command must pass on the
// fixed tree and fail on the base with only the named test files, and the dependency manifests and lockfiles the
// fix changed, written in. That is the required check `regression` in .devos/ci-results.json, so a red proof
// overrides PASS (PR-08). `- Regression: none — <reason>` records the reason for the reviewer and adds no check.
// The proof never changes this tree. Both runs happen in temporary git worktrees outside the repository folder, each
// with this tree's installed dependency folders linked in (node_modules, .venv), and both are removed on every exit.
// A snapshot of this tree before and after (HEAD, its tree, the index, `git status`, and every tracked or untracked
// file's type, mode and SHA-256, .devos/ aside) must be equal: any difference turns the check red, naming the paths.
// It runs after every other step of the work job that runs the project's code, so nothing later reads a build it made.
// Usage: node scripts/devos/regression.mjs --task Tnn [--base <ref>]
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { LOCKFILES, headOf, regressionLine } from "./fence-check.mjs";
import { P, ROOT, config } from "./lib.mjs";

const posix = process.platform !== "win32";
const MAX_OUTPUT = 200_000;
// The manifests whose lockfiles LOCKFILES names, and the lockfiles: the base run uses the fixed tree's.
export const DEPENDENCY_FILES = new Set([...Object.keys(LOCKFILES), ...Object.values(LOCKFILES)]);
// The installed dependency folders linked into each worktree (never copied, never written by the proof).
export const DEPENDENCY_DIRS = new Set(["node_modules", ".venv", "venv"]);
const PREFIX = "devos-regression-";

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const git = (root, args, opts = {}) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024, ...opts });
const gitZ = (root, args) => git(root, args).split("\0").filter(Boolean);

/**
 * The tree as git sees it, read only (`--no-optional-locks`: `git status` writes no index): HEAD, its tree, the
 * index, the status, and every tracked or untracked file's type, mode and hash. `.devos/` is the runner's, not the tree's.
 */
export function snapshot(root) {
  const files = {};
  const listed = new Set([...gitZ(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])]);
  for (const rel of [...listed].sort()) {
    if (rel === ".devos" || rel.startsWith(".devos/")) continue;
    const abs = path.join(root, rel);
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      files[rel] = "missing";
      continue;
    }
    if (st.isSymbolicLink()) files[rel] = `link ${sha256(readlinkSync(abs))}`;
    else if (st.isFile()) files[rel] = `${posix ? (st.mode & 0o777).toString(8) : "file"} ${st.size} ${sha256(readFileSync(abs))}`;
    else files[rel] = st.isDirectory() ? "dir" : "other";
  }
  return {
    head: git(root, ["rev-parse", "HEAD"]).trim(),
    tree: git(root, ["rev-parse", "HEAD^{tree}"]).trim(),
    index: sha256(git(root, ["ls-files", "-z", "--stage"])),
    status: sha256(git(root, ["--no-optional-locks", "status", "--porcelain=v2", "-z", "--untracked-files=all"])),
    files,
  };
}

/** What differs between two snapshots: [] when the tree is exactly as it was. */
export function compareSnapshots(before, after) {
  const out = [];
  for (const key of ["head", "tree", "index", "status"]) if (before[key] !== after[key]) out.push(key === "status" ? "git status" : key === "index" ? "the index" : key === "tree" ? "HEAD's tree" : "HEAD");
  const paths = new Set([...Object.keys(before.files), ...Object.keys(after.files)]);
  for (const rel of [...paths].sort()) {
    if (!(rel in after.files)) out.push(`${rel} (gone)`);
    else if (!(rel in before.files)) out.push(`${rel} (new)`);
    else if (before.files[rel] !== after.files[rel]) out.push(`${rel} (changed)`);
  }
  return out;
}

// The only two worktrees this script makes; nothing else is ever removed.
export const WORKTREE_NAMES = new Set([`${PREFIX}head`, `${PREFIX}base`]);

/**
 * Removes the worktrees this script made, from this run or one that was killed, and prunes git's records of them:
 * only a linked worktree (never the main one, never `root`) named exactly devos-regression-head or -base.
 */
export function removeWorktrees(root) {
  let listed = [];
  try {
    listed = git(root, ["worktree", "list", "--porcelain"]).split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9)).slice(1);
  } catch { /* no worktrees to list */ }
  const self = path.resolve(root);
  for (const dir of listed) {
    if (!WORKTREE_NAMES.has(path.basename(dir)) || path.resolve(dir) === self || self.startsWith(`${path.resolve(dir)}${path.sep}`)) continue;
    try { git(root, ["worktree", "remove", "--force", "--force", dir]); } catch { /* removed below */ }
    rmSync(dir, { recursive: true, force: true });
  }
  try { git(root, ["worktree", "prune"]); } catch { /* nothing to prune */ }
  return git(root, ["worktree", "list", "--porcelain"]).split("\n").filter((l) => l.startsWith("worktree ")).length;
}

/** This tree's installed dependency folders (ignored, by name): the relative paths to link into a worktree. */
export function dependencyDirs(root) {
  return gitZ(root, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"])
    .map((rel) => rel.replace(/\/$/, ""))
    .filter((rel) => DEPENDENCY_DIRS.has(path.posix.basename(rel)) && !rel.split("/").slice(0, -1).some((part) => DEPENDENCY_DIRS.has(part)));
}

/** Writes `rel` from commit `rev` into `dir` byte for byte, with its executable bit, or as the symlink it is. */
function writeFromCommit(root, rev, rel, dir) {
  const entry = git(root, ["ls-tree", "-z", rev, "--", rel]).split("\0")[0] ?? "";
  const mode = entry.split(" ")[0];
  if (!mode) return false;
  const target = path.join(dir, rel);
  mkdirSync(path.dirname(target), { recursive: true });
  rmSync(target, { force: true, recursive: true });
  const blob = execFileSync("git", ["cat-file", "blob", `${rev}:${rel}`], { cwd: root, maxBuffer: 256 * 1024 * 1024 });
  if (mode === "120000") symlinkSync(blob.toString("utf8"), target);
  else {
    writeFileSync(target, blob);
    if (posix) chmodSync(target, mode === "100755" ? 0o755 : 0o644);
  }
  return true;
}

/** Runs `command` in `cwd` within `minutes`, ending it and everything it started at the limit: { exit, timedOut, out }. */
export function runCommand(command, cwd, minutes, onChild = () => {}) {
  return new Promise((resolve) => {
    let out = "";
    let timedOut = false;
    let hard = null;
    // The command runs as in the work job: never as a child of a test runner (NODE_TEST_CONTEXT would make
    // `node --test` run nothing).
    const env = { ...process.env, CI: "true", FORCE_COLOR: "0" };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(command, { cwd, shell: posix ? "/bin/bash" : true, detached: posix, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env });
    onChild(child);
    const take = (chunk) => { if (out.length < MAX_OUTPUT) out += chunk; };
    child.stdout.setEncoding("utf8").on("data", take);
    child.stderr.setEncoding("utf8").on("data", take);
    const kill = (signal) => { try { posix ? process.kill(-child.pid, signal) : child.kill(signal); } catch { /* already gone */ } };
    const timer = setTimeout(() => {
      timedOut = true;
      kill("SIGTERM");
      hard = setTimeout(() => kill("SIGKILL"), 5000);
    }, Math.max(1, minutes * 60000));
    child.on("error", (error) => { out += `\n${error.message}`; });
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(hard);
      kill("SIGKILL"); // what it left running in its group
      onChild(null);
      resolve({ exit: timedOut ? null : code, timedOut, out });
    });
  });
}

const tail = (text, n = 30) => String(text ?? "").trimEnd().split(/\r?\n/).slice(-n).join("\n");

/**
 * The proof. `line` is regressionLine's result; `base` the ref the task started from. It returns
 * { status: "pass" | "fail" | "na", reason, base_sha, head_sha, head, base, changed, files } and leaves `root` as it was.
 */
export async function prove({ root, line, base, minutes, tmp = process.env.RUNNER_TEMP || tmpdir(), onChild }) {
  if (!line.found || line.none) return { status: "na", reason: line.none ? `none — ${line.reason}` : "no - Regression: line" };
  if (line.errors.length) return { status: "fail", reason: `the - Regression: line ${line.errors.join("; ")}` };
  removeWorktrees(root);
  const before = snapshot(root);
  const result = { status: "fail", reason: "", head_sha: before.head, base_sha: "", head: null, base: null, changed: [], files: Object.keys(before.files).length };
  const headDir = path.join(tmp, `${PREFIX}head`);
  const baseDir = path.join(tmp, `${PREFIX}base`);
  const inside = (dir) => path.resolve(dir) === path.resolve(root) || path.resolve(dir).startsWith(`${path.resolve(root)}${path.sep}`);
  if (inside(headDir) || inside(baseDir)) return { ...result, reason: `the temporary folder ${tmp} is inside the repository; the proof uses one outside it` };
  try {
    try {
      result.base_sha = git(root, ["merge-base", "HEAD", base]).trim();
    } catch {
      result.reason = `cannot find where the task started: no merge base of HEAD and ${base}`;
      return result;
    }
    for (const test of line.tests) {
      if (!git(root, ["ls-tree", "--name-only", "HEAD", "--", test]).trim()) {
        result.reason = `the named test ${test} is not in the fixed tree`;
        return result;
      }
    }
    const deps = dependencyDirs(root);
    const changed = gitZ(root, ["diff", "--name-only", "--no-renames", "-z", result.base_sha, "HEAD"]);
    const carried = changed.filter((rel) => DEPENDENCY_FILES.has(path.posix.basename(rel)));
    for (const [dir, rev] of [[headDir, "HEAD"], [baseDir, result.base_sha]]) {
      rmSync(dir, { recursive: true, force: true });
      git(root, ["worktree", "add", "--detach", "--quiet", dir, rev]);
      for (const rel of deps) {
        const target = path.join(dir, rel);
        if (existsSync(target)) continue;
        mkdirSync(path.dirname(target), { recursive: true });
        symlinkSync(path.join(root, rel), target, "junction");
      }
    }
    for (const rel of [...line.tests, ...carried]) {
      if (!writeFromCommit(root, "HEAD", rel, baseDir)) rmSync(path.join(baseDir, rel), { force: true });
    }
    result.head = await runCommand(line.command, headDir, minutes, onChild);
    if (result.head.timedOut) result.reason = `the fixed tree's run timed out after ${minutes} minutes`;
    else if (result.head.exit !== 0) result.reason = "the fix does not pass: the named test fails on the fixed tree";
    else {
      result.base = await runCommand(line.command, baseDir, minutes, onChild);
      if (result.base.timedOut) result.reason = `the base run timed out after ${minutes} minutes`;
      else if (result.base.exit === 0) result.reason = "does not reproduce: the named test passes on the base too";
      else {
        result.status = "pass";
        result.reason = "the named test fails on the base and passes on the fixed tree";
      }
    }
    return result;
  } finally {
    const left = removeWorktrees(root);
    for (const dir of [headDir, baseDir]) rmSync(dir, { recursive: true, force: true });
    result.changed = compareSnapshots(before, snapshot(root));
    if (left !== 1) result.changed.push(`${left - 1} temporary worktree(s) left`);
    if (result.changed.length > 0) {
      result.status = "fail";
      result.reason = `the working tree changed during the proof: ${result.changed.slice(0, 20).join(", ")}`;
    }
  }
}

/** ci-results.json with the regression check in place of an earlier one. */
export function withRegression(ci, task, result) {
  const failed = result.status !== "pass";
  const check = {
    name: "regression",
    required: true,
    command: `node scripts/devos/regression.mjs --task ${task}`,
    status: failed ? "fail" : "pass",
    exit: failed ? 1 : 0,
    seconds: 0,
    tail: result.reason,
  };
  const results = [...(ci.results ?? []).filter((r) => r.name !== "regression"), check];
  const failedRequired = [...(ci.failed_required ?? []).filter((name) => name !== "regression"), ...(failed ? ["regression"] : [])];
  return { ...ci, results, failed_required: failedRequired, all_required_passed: failedRequired.length === 0 };
}

/** The reviewer's report (.devos/regression.md). */
export function reportText(line, result) {
  const run = (label, r) => (r === null || r === undefined ? [`- ${label}: not run`] : [`- ${label}: ${r.timedOut ? "timed out" : `exit ${r.exit}`}. Its last lines:`, "", "~~~text", tail(r.out) || "(no output)", "~~~", ""]);
  if (result.status === "na") return `# Regression proof\n\n- ${result.reason === "no - Regression: line" ? "No `- Regression:` line: not a bug fix's fence." : `\`- Regression: ${result.reason}\`: judge the reason (PR-118).`}\n`;
  return [
    "# Regression proof",
    "",
    `- **${result.status === "pass" ? "PASS" : "FAIL"}**: ${result.reason}.`,
    `- Command: \`${line.command}\` · tests ${line.tests.map((t) => `\`${t}\``).join(", ")}`,
    `- Base \`${result.base_sha || "?"}\` (where the task started) · fixed \`${result.head_sha || "?"}\``,
    ...run("On the fixed tree", result.head),
    ...run("On the base, with only the named tests and the changed dependency files added", result.base),
    result.changed?.length ? `- **This tree changed during the proof:** ${result.changed.join(", ")}` : `- This tree is unchanged: HEAD, its tree, the index, \`git status\` and ${result.files ?? 0} files' hashes compared before and after; no temporary worktree left.`,
    "",
  ].join("\n");
}

async function main() {
  const arg = (name, fallback = "") => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback; };
  const task = arg("task", process.env.TASK ?? "");
  if (!/^T\d{2}$/.test(task)) {
    console.error("usage: node scripts/devos/regression.mjs --task Tnn [--base <ref>]");
    process.exit(2);
  }
  const cfg = config();
  const fence = P(`docs/fences/${task}.md`);
  // The fence's head only, as fence-check.mjs and publish read it: a `- Regression:` bullet in its prompt is not it.
  const line = regressionLine(headOf(existsSync(fence) ? readFileSync(fence, "utf8") : ""));
  const base = arg("base", `origin/${process.env.DEVOS_BASE || cfg.base_branch || "main"}`);
  const minutes = Number(cfg.check_timeout_minutes) > 0 ? Math.min(Number(cfg.check_timeout_minutes), 24 * 60) : 30;
  for (const f of [".devos/regression.json", ".devos/regression.md"]) rmSync(P(f), { force: true });
  let child = null;
  const stop = (signal) => {
    try { if (child?.pid) posix ? process.kill(-child.pid, "SIGKILL") : child.kill("SIGKILL"); } catch { /* gone */ }
    try { removeWorktrees(ROOT); } catch { /* best effort */ }
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const result = await prove({ root: ROOT, line, base, minutes, onChild: (c) => { child = c; } });
  mkdirSync(P(".devos/logs"), { recursive: true });
  writeFileSync(P(".devos/regression.md"), reportText(line, result));
  if (result.status === "na") {
    console.log(`regression: N/A (${result.reason})`);
    return;
  }
  writeFileSync(P(".devos/regression.json"), `${JSON.stringify({ task, command: line.command, tests: line.tests, ...result, head: result.head && { exit: result.head.exit, timedOut: result.head.timedOut }, base: result.base && { exit: result.base.exit, timedOut: result.base.timedOut } }, null, 2)}\n`);
  for (const [name, r] of [["head", result.head], ["base", result.base]]) if (r) writeFileSync(P(`.devos/logs/regression-${name}.log`), r.out);
  console.log(`regression: ${result.status === "pass" ? "PASS" : "FAIL"} — ${result.reason}`);
  if (result.status !== "pass") console.log(`::error title=Dev OS regression proof::${result.reason}`);
  const ciFile = P(".devos/ci-results.json");
  if (!existsSync(ciFile)) {
    console.log("regression: no .devos/ci-results.json; nothing recorded");
    return;
  }
  writeFileSync(ciFile, JSON.stringify(withRegression(JSON.parse(readFileSync(ciFile, "utf8")), task, result), null, 2));
}

if (process.argv[1]?.endsWith("regression.mjs")) {
  main().catch((error) => {
    console.error(error);
    try { removeWorktrees(ROOT); } catch { /* best effort */ }
    process.exit(1);
  });
}

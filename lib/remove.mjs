// devos remove (E57, E90): takes DEV_OS out of a project and leaves the project alone, in two runs.
//
// 1. While DEV_OS is in the project (its engine lock, or without one its devos/ folder or devos.config.json), it
//    commits on a new branch `devos/remove`, opens a pull request (`--local`: one commit, nothing pushed) and pauses
//    the cycle (DEVOS_PAUSED true) so it starts no new task:
//    - every file the lock lists that is unchanged goes; without a lock, every file at the engine's own paths, each
//      listed first, since no hash tells an edited one. Another DEV_OS file you edited is kept and listed;
//    - `devos/` goes whole, with devos.config.json and the templates DEV_OS wrote (its two Cursor rules);
//    - DEV_OS's section is cut out of CLAUDE.md, AGENTS.md, GEMINI.md and SETUP.md (`devos:start` … `devos:end`), and
//      its block out of .gitignore and .gitattributes (`# DEV_OS (added by devos adopt)`). A file left empty goes, and
//      so does one of these with no section that a DEV_OS commit added, or a .gitattributes DEV_OS wrote unchanged; the
//      project's own, with no section or block, are not touched;
//    - each file the adoption set aside in docs/before-adopt/ goes back to the path git recorded for it, when no file
//      that stays holds that path (in any letter case);
//    - the documents DEV_OS wrote for the project (its brief, scope, decisions, fences, reviews) and docs/method/,
//      which they cite, are kept and listed: `--with-documents` removes them too.
// 2. When DEV_OS is gone from the files (after that merge, or after an adoption that was never merged), it lists what
//    is left: on this computer DEV_OS's `devos/*` and `task/*` branches, `.devos/` and its copy of the project for
//    adoption, deleted after a yes; on GitHub those branches, the ruleset devos-main (it requires devos/verdict on main,
//    which nothing reports any more), DEV_OS's secrets, `DEVOS_*` variables and `devos:` labels, deleted only after a
//    typed yes. The keys of the project's services are asked apart, and a secret DEV_OS does not know is never touched.
//    The two settings DEV_OS changed and cannot set back are named with the command that changes each.
// `--plan --json` prints what the run would do and changes nothing. `--yes` answers its questions yes, the services'
// keys left (the project page's button, E90b, lib/remove-page.mjs).
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AGENT_END, ASIDE, PLACED_BESIDE, PROJECT_DOCUMENTS, stagingFolder } from "./adopt.mjs";
import { LOCK, engineRoot, hashFile, readManifest, safeRelative } from "./engine.mjs";
import { templateWrites } from "./install.mjs";
import { lineReader } from "./menu.mjs";
import { slugFromRemote } from "./models.mjs";
import { MAIN_RULESET } from "./setup.mjs";
import { run } from "./which.mjs";

export const REMOVE_BRANCH = "devos/remove";
const CONFIG = "devos.config.json";
const USAGE = "devos remove [folder] [--local] [--with-documents] [--plan --json] [--yes]";
const METHOD = "docs/method/";
// The registry link's two switches, named when they are listed.
const LINK = ["DEVOS_REPORTING", "DEVOS_STATE"];
// The documents DEV_OS writes for a project, and the method they cite: kept unless --with-documents.
const DOCUMENT_FILES = new Set([
  ...PROJECT_DOCUMENTS.filter((name) => name.startsWith("docs/") && name.endsWith(".md")),
  "docs/OPEN_QUESTIONS.md",
  "docs/design/REFERENCES.md",
  "docs/design/UI_ACCEPTANCE.md",
]);
const DOCUMENT_FOLDERS = ["docs/fences/", "docs/reviews/", "docs/requests/", METHOD];
// The files DEV_OS writes its rules into, between devos:start and devos:end.
const AGENT_FILES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md", "SETUP.md"];
// The files DEV_OS adds its lines to, under BLOCK.
const BLOCK_FILES = [".gitignore", ".gitattributes"];
const BLOCK = "# DEV_OS (added by devos adopt)";
const SECTION_START = "<!-- devos:start";
// The branches DEV_OS makes: the adoption's, the tasks', the units', the upgrades' and this removal's.
const BRANCH_RE = /^(devos|task)\//;

function comparePath(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function git(args, cwd, timeout = 30000, input = undefined) {
  const result = run("git", args, { cwd, timeout, input });
  if (!result) return { status: 1, stdout: "", stderr: "devos: git is not installed\n" };
  return { status: result.status, stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? "") };
}

function hostGh(args, cwd) {
  const result = run("gh", args, { cwd, timeout: 120000 });
  if (!result) return null;
  return { status: result.status, stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? "") };
}

function parseArgs(args) {
  const parsed = { folder: undefined, local: false, documents: false, plan: false, json: false, yes: false };
  for (const arg of args) {
    if (arg === "--local") parsed.local = true;
    else if (arg === "--with-documents") parsed.documents = true;
    else if (arg === "--plan") parsed.plan = true;
    else if (arg === "--json") parsed.json = true;
    else if (arg === "--yes") parsed.yes = true;
    else if (arg.startsWith("--") || parsed.folder !== undefined) return null;
    else parsed.folder = arg;
  }
  if (parsed.json !== parsed.plan || (parsed.plan && parsed.yes)) return null;
  return parsed;
}

/** A document DEV_OS wrote for the project, or a file of docs/method/ that they cite. */
export function isDocument(file) {
  return DOCUMENT_FILES.has(file) || DOCUMENT_FOLDERS.some((folder) => file.startsWith(folder));
}

/** The templates `devos install` writes (devos/project.json, devos/prices.json and two Cursor rules). */
function templatePaths(root) {
  try {
    return new Set(templateWrites(root, "DEVOS").map((item) => item.path));
  } catch {
    return new Set();
  }
}

/** A file only DEV_OS reads: it goes even when changed. */
function devosOnly(file, templates) {
  return file.startsWith("devos/") || file === CONFIG || file === ".cursor/mcp.example.json" || templates.has(file);
}

/**
 * What happens to each file of the engine lock. `current` maps a lock path to the hash of the file where the project
 * keeps it (its `at`), or null when it is missing. Outcomes: remove (DEV_OS's, unchanged, or a file only DEV_OS
 * reads), edited (kept and listed), document (kept unless `documents`), block (DEV_OS's lines are cut, decided on the
 * text), gone (already deleted).
 */
export function planRemove(files, current, { documents = false, templates = new Set() } = {}) {
  const plan = [];
  for (const entry of files ?? []) {
    const at = typeof entry.at === "string" ? entry.at : entry.path;
    const have = current.get(entry.path) ?? null;
    let item;
    if (have === null) item = { outcome: "gone" };
    else if (isDocument(entry.path) || isDocument(at)) item = { outcome: documents ? "remove" : "document" };
    else if (entry.path === ".gitattributes" && have === entry.sha256) item = { outcome: "remove" };
    else if (BLOCK_FILES.includes(entry.path)) item = { outcome: "block" };
    else if (have === entry.sha256 || devosOnly(at, templates)) item = { outcome: "remove" };
    else item = { outcome: "edited" };
    plan.push({ path: entry.path, at, ...item });
  }
  return plan.sort((a, b) => comparePath(a.path, b.path));
}

/**
 * The text without DEV_OS's section (`<!-- devos:start …` to `<!-- devos:end -->`), as `devos adopt` added it after
 * the project's own: "" when nothing else is left, null when there is no section.
 */
export function cutSection(text) {
  const start = text.indexOf(SECTION_START);
  const end = start < 0 ? -1 : text.indexOf(AGENT_END, start);
  if (start < 0 || end < 0) return null;
  const before = text.slice(0, start).replace(/\s+$/, "");
  const after = text.slice(end + AGENT_END.length).replace(/^\r?\n/, "");
  const rest = before === "" ? after : after.trim() === "" ? `${before}\n` : `${before}\n\n${after}`;
  return rest.trim() === "" ? "" : rest;
}

/**
 * The text without DEV_OS's block (its comment line and the lines up to the next blank one), and the blank line
 * before it: "" when nothing else is left, null when there is no block.
 */
export function cutBlock(text) {
  const lines = text.split("\n");
  const plain = (line) => line.replace(/\r$/, "");
  const at = lines.findIndex((line) => plain(line) === BLOCK);
  if (at < 0) return null;
  let end = at + 1;
  while (end < lines.length && plain(lines[end]).trim() !== "") end += 1;
  const from = at > 0 && plain(lines[at - 1]).trim() === "" ? at - 1 : at;
  const rest = [...lines.slice(0, from), ...lines.slice(end)].join("\n");
  return rest.trim() === "" ? "" : rest;
}

/** Folders left empty by a removal, from `dir` up to the project's own folder. */
function pruneEmpty(folder, dir) {
  let at = dir;
  while (path.relative(folder, at) !== "" && !path.relative(folder, at).startsWith("..")) {
    if (!existsSync(at) || readdirSync(at).length > 0) return;
    rmdirSync(at);
    at = path.dirname(at);
  }
}

function folderCounts(paths) {
  const counts = new Map();
  for (const filePath of paths) {
    const top = filePath.includes("/") ? `${filePath.split("/")[0]}/` : filePath;
    counts.set(top, (counts.get(top) ?? 0) + 1);
  }
  return [...counts.entries()].sort(([a], [b]) => comparePath(a, b)).map(([top, count]) => `${top} (${count})`).join(", ");
}

/** Whether git records that a DEV_OS commit (bootstrap, adopt, upgrade) added the file. */
function addedByDevos(folder, file) {
  const log = git(["log", "--diff-filter=A", "--format=%s", "--", file], folder).stdout.split(/\r?\n/).filter(Boolean);
  return log.length > 0 && log.at(-1).startsWith("DEV_OS ");
}

/**
 * Where git recorded the adoption moved each file of docs/before-adopt/ from, read from the renames of
 * `git show -z --format= --name-status -M --diff-filter=R` (newest commit first): aside path → the path it had.
 */
export function asideMoves(logOutput) {
  const tokens = String(logOutput ?? "").split("\0").map((token) => token.replace(/^\n+/, ""));
  const moves = new Map();
  for (let i = 0; i + 2 < tokens.length; i += 1) {
    if (!/^R\d*$/.test(tokens[i])) continue;
    const [from, to] = [tokens[i + 1], tokens[i + 2]];
    if (to.startsWith(`${ASIDE}/`) && !from.startsWith(`${ASIDE}/`) && !moves.has(to)) moves.set(to, from);
    i += 2;
  }
  return moves;
}

/**
 * The whole plan for the project's tracked files: { version, lock, items }. Each item has a path and an outcome:
 * remove, cut (with its new text), restore (from the aside path), edited, document (kept), keep (with a reason) or
 * gone.
 */
export function wholePlan(folder, { documents = false, root = engineRoot() } = {}) {
  const tracked = git(["ls-files", "-z"], folder).stdout.split("\0").filter(Boolean);
  const has = new Set(tracked);
  const templates = templatePaths(root);
  const lockFile = path.join(folder, ...LOCK.split("/"));
  const lock = existsSync(lockFile) ? JSON.parse(readFileSync(lockFile, "utf8")) : null;
  const items = new Map();
  const put = (item) => items.set(item.path, item);
  if (lock) {
    const files = Array.isArray(lock.files) ? lock.files : [];
    const current = new Map();
    for (const entry of files) {
      safeRelative(entry.path);
      const at = typeof entry.at === "string" ? entry.at : entry.path;
      safeRelative(at);
      // Only a file git tracks is removed, so a failed run can put every one back.
      current.set(entry.path, has.has(at) ? hashFile(path.join(folder, ...at.split("/"))) : null);
    }
    for (const item of planRemove(files, current, { documents, templates })) put({ ...item, path: item.at });
  } else {
    // No lock: every file at the engine's own paths is DEV_OS's, and no hash tells an edited one.
    const paths = [...readManifest(root).files.map((entry) => entry.path), ...Object.values(PLACED_BESIDE)];
    for (const file of paths.filter((name) => has.has(name))) {
      put({ path: file, outcome: isDocument(file) ? (documents ? "remove" : "document") : BLOCK_FILES.includes(file) ? "block" : "remove" });
    }
  }
  for (const file of tracked) {
    if (items.has(file)) continue;
    if (devosOnly(file, templates)) put({ path: file, outcome: "remove" });
    else if (isDocument(file)) put({ path: file, outcome: documents ? "remove" : "document" });
  }
  // DEV_OS's section and block.
  for (const file of AGENT_FILES.filter((name) => has.has(name) && !items.has(name))) {
    const cut = cutSection(readFileSync(path.join(folder, file), "utf8"));
    if (cut === "") put({ path: file, outcome: "remove" });
    else if (cut !== null) put({ path: file, outcome: "cut", text: cut });
    else if (addedByDevos(folder, file)) put({ path: file, outcome: "remove" });
  }
  for (const file of BLOCK_FILES.filter((name) => has.has(name))) {
    const item = items.get(file);
    if (item && item.outcome !== "block") continue;
    const cut = cutBlock(readFileSync(path.join(folder, file), "utf8"));
    if (cut === "") put({ path: file, outcome: "remove" });
    else if (cut !== null) put({ path: file, outcome: "cut", text: cut });
    else if (item) put({ path: file, outcome: "keep", reason: "the project still uses it" });
  }
  // The files the adoption set aside go back where they were, when that path is free.
  // A rename is seen only with both its paths, so each commit that touched the aside folder is read whole.
  const commits = git(["log", "--format=%H", "--", `${ASIDE}/`], folder).stdout.split(/\r?\n/).filter(Boolean);
  const moves = asideMoves(commits.map((sha) => git(["show", "-z", "--format=", "--name-status", "-M", "--diff-filter=R", sha], folder).stdout).join("\0"));
  const restores = [];
  for (const file of tracked.filter((name) => name.startsWith(`${ASIDE}/`) && !items.has(name))) {
    const from = moves.get(file);
    if (!from) {
      put({ path: file, outcome: "keep", reason: "devos adopt copied it there: put it back by hand" });
      continue;
    }
    const lower = from.toLowerCase();
    const taken = tracked.find((other) => other.toLowerCase() === lower && items.get(other)?.outcome !== "remove")
      ?? restores.find((item) => item.path.toLowerCase() === lower)?.path;
    if (taken) put({ path: file, outcome: "keep", reason: `it was ${from}, and ${taken} stays there${isDocument(taken) ? " (devos remove --with-documents frees it)" : ""}` });
    else restores.push({ path: from, from: file, outcome: "restore" });
  }
  const sorted = [...items.values(), ...restores].filter((item) => item.outcome !== "block").sort((a, b) => comparePath(a.path, b.path));
  return { version: lock ? String(lock.engine_version ?? "unknown") : null, lock: Boolean(lock), items: sorted };
}

function planJson(plan, documents) {
  const of = (outcome) => plan.items.filter((item) => item.outcome === outcome);
  return {
    phase: "files",
    engine: plan.version,
    lock: plan.lock,
    remove: of("remove").filter((item) => !isDocument(item.path)).map((item) => item.path),
    cut: of("cut").map((item) => item.path),
    restore: of("restore").map((item) => ({ path: item.path, from: item.from })),
    edited: of("edited").map((item) => item.path),
    documents: { remove: documents, paths: (documents ? of("remove").filter((item) => isDocument(item.path)) : of("document")).map((item) => item.path) },
    keep: of("keep").map((item) => ({ path: item.path, reason: item.reason })),
  };
}

function prBody(title, plan, documents) {
  const list = (lines) => (lines.length === 0 ? "- none" : lines.map((line) => `- ${line}`).join("\n"));
  const of = (outcome) => plan.items.filter((item) => item.outcome === outcome);
  return [
    title,
    "",
    "removed (DEV_OS wrote them):",
    list(of("remove").filter((item) => !isDocument(item.path)).map((item) => item.path)),
    "",
    "DEV_OS's part cut out:",
    list(of("cut").map((item) => item.path)),
    "",
    "put back where they were before the adoption:",
    list(of("restore").map((item) => `${item.path} (from ${item.from})`)),
    "",
    "kept, edited in this project:",
    list(of("edited").map((item) => item.path)),
    "",
    documents ? "removed too (--with-documents), the documents DEV_OS wrote for the project and docs/method/:" : "kept, the documents DEV_OS wrote for the project and docs/method/ that they cite:",
    list((documents ? of("remove").filter((item) => isDocument(item.path)) : of("document")).map((item) => item.path)),
    "",
    "kept on purpose:",
    list(of("keep").map((item) => `${item.path} — ${item.reason}`)),
    "",
    "After you merge, run `devos remove` again in the project folder: it lists what DEV_OS left on GitHub (its `devos/*` and `task/*` branches, the ruleset devos-main, its secrets, `DEVOS_*` variables and `devos:` labels) and deletes them only after you type yes.",
    "",
  ].join("\n");
}

async function ask(read, prompt, yes = false) {
  process.stdout.write(prompt);
  if (yes) {
    process.stdout.write("yes (--yes)\n");
    return "yes";
  }
  const line = await read();
  return line === null ? null : String(line).trim().toLowerCase();
}

// The repository the developer named for origin (its configured URL, before any insteadOf rewrite); the page's
// button (E90b) names the same one.
export function slugOf(folder) {
  const remote = git(["config", "--get", "remote.origin.url"], folder);
  return remote.status === 0 ? slugFromRemote(remote.stdout) : "";
}

async function removeFiles(folder, options, read, gh) {
  let plan;
  try {
    plan = wholePlan(folder, { documents: options.documents });
  } catch (error) {
    console.log(`devos: ${LOCK} could not be read (${error instanceof Error ? error.message : String(error)}); nothing was changed`);
    return 1;
  }
  if (options.plan) {
    process.stdout.write(`${JSON.stringify(planJson(plan, options.documents), null, 2)}\n`);
    return 0;
  }
  const status = git(["status", "--porcelain"], folder);
  if (status.status !== 0) {
    process.stderr.write(status.stderr);
    return 1;
  }
  if (status.stdout.trim() !== "") {
    console.log("devos: the working tree is not clean; commit or stash first");
    return 1;
  }
  const base = git(["branch", "--show-current"], folder).stdout.trim();
  if (!base) {
    console.log("devos: check out a branch first");
    return 1;
  }
  if (git(["rev-parse", "--verify", "--quiet", `refs/heads/${REMOVE_BRANCH}`], folder).status === 0) {
    console.log(`devos: branch ${REMOVE_BRANCH} already exists. If its pull request is merged, pull, delete the branch (git branch -D ${REMOVE_BRANCH}) and run devos remove again; if not, merge or delete it first`);
    return 1;
  }
  const of = (outcome) => plan.items.filter((item) => item.outcome === outcome);
  const removing = of("remove");
  const engineFiles = removing.filter((item) => !isDocument(item.path));
  const documentsGone = removing.filter((item) => isDocument(item.path));
  const slug = options.local ? "" : slugOf(folder);

  console.log(plan.lock ? `devos remove: DEV_OS ${plan.version} in ${folder}` : `devos remove: DEV_OS's files in ${folder}, without an engine lock`);
  if (plan.lock) console.log(`- removes ${engineFiles.length} files DEV_OS wrote${engineFiles.length > 0 ? `: ${folderCounts(engineFiles.map((item) => item.path))}` : ""}`);
  else {
    console.log(`- removes ${engineFiles.length} files at DEV_OS's own paths (no lock tells one you edited, so here is each):`);
    for (const item of engineFiles) console.log(`  ${item.path}`);
  }
  if (of("cut").length > 0) console.log(`- cuts DEV_OS's part out of ${of("cut").map((item) => item.path).join(", ")}`);
  if (of("restore").length > 0) console.log(`- puts back ${of("restore").length} of your files from ${ASIDE}/: ${of("restore").map((item) => item.path).join(", ")}`);
  console.log(`- keeps ${of("edited").length} DEV_OS ${of("edited").length === 1 ? "file" : "files"} you edited${of("edited").length > 0 ? `: ${of("edited").map((item) => item.path).join(", ")}` : ""}`);
  if (options.documents) console.log(`- removes ${documentsGone.length} documents DEV_OS wrote for the project, with ${METHOD} (--with-documents)`);
  else if (of("document").length > 0) console.log(`- keeps ${of("document").length} documents DEV_OS wrote for the project, with ${METHOD} that they cite: ${folderCounts(of("document").map((item) => item.path))}; devos remove --with-documents removes them too`);
  for (const item of of("keep")) console.log(`- keeps ${item.path}: ${item.reason}`);
  console.log(options.local
    ? `It commits this on a new branch ${REMOVE_BRANCH} (--local: nothing is pushed).`
    : `It commits this on a new branch ${REMOVE_BRANCH}, opens a pull request${slug ? ` on ${slug}, and pauses the cycle (DEVOS_PAUSED true) so it starts no new task` : ""}.`);
  const go = await ask(read, "Go on? (yes/no) [no]: ", options.yes);
  if (go !== "yes") {
    console.log("devos remove: nothing was changed");
    return go === null ? 1 : 0;
  }

  const created = git(["switch", "-c", REMOVE_BRANCH], folder);
  if (created.status !== 0) {
    process.stderr.write(created.stderr);
    return 1;
  }
  const abs = (rel) => path.join(folder, ...rel.split("/"));
  const rollback = () => {
    git(["reset", "-q", "--hard"], folder);
    // A file put back where git had none is new: it goes too, since the tree was clean before.
    for (const item of of("restore")) {
      if (git(["cat-file", "-e", `HEAD:${item.path}`], folder).status !== 0) rmSync(abs(item.path), { force: true });
    }
    git(["switch", base], folder);
    git(["branch", "-D", REMOVE_BRANCH], folder);
    console.log("devos: remove failed; rolled back, nothing changed");
  };
  // git's index is changed path by path, never with `git add -A`: on a disk that ignores letter case
  // (core.ignorecase), a file put back as docs/decisions.md would otherwise be recorded under the name of the
  // docs/DECISIONS.md removed beside it. Each removal leaves the index before any file is put back.
  const index = (args, items) => {
    if (items.length === 0) return;
    const done = git(["--literal-pathspecs", ...args, "--pathspec-from-file=-", "--pathspec-file-nul"], folder, 120000, `${items.join("\0")}\0`);
    if (done.status !== 0) throw new Error(`git ${args[0]}: ${done.stderr.trim()}`);
  };
  try {
    index(["rm", "-q"], removing.map((item) => item.path));
    for (const item of removing) pruneEmpty(folder, path.dirname(abs(item.path)));
    for (const item of of("cut")) writeFileSync(abs(item.path), item.text);
    index(["add"], of("cut").map((item) => item.path));
    index(["rm", "-q", "--cached"], of("restore").map((item) => item.from));
    for (const item of of("restore")) {
      mkdirSync(path.dirname(abs(item.path)), { recursive: true });
      renameSync(abs(item.from), abs(item.path));
      pruneEmpty(folder, path.dirname(abs(item.from)));
    }
    index(["add"], of("restore").map((item) => item.path));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    rollback();
    return 1;
  }
  const title = plan.lock ? `Remove DEV_OS (engine ${plan.version})` : "Remove DEV_OS (no engine lock)";
  const committed = git(["commit", "-q", "-m", plan.lock ? `DEV_OS remove (engine ${plan.version})` : "DEV_OS remove (no engine lock)"], folder);
  if (committed.status !== 0) {
    process.stderr.write(committed.stderr);
    rollback();
    return 1;
  }

  const back = () => {
    const switched = git(["switch", base], folder);
    if (switched.status !== 0) process.stderr.write(switched.stderr);
    return switched.status === 0;
  };
  let paused = false;
  if (!options.local) {
    const gitDir = git(["rev-parse", "--absolute-git-dir"], folder).stdout.trim();
    const bodyPath = path.join(gitDir, "devos-remove-body.md");
    writeFileSync(bodyPath, prBody(title, plan, options.documents));
    const pushed = git(["push", "-u", "origin", REMOVE_BRANCH], folder, 120000);
    const pull = pushed.status === 0
      ? gh(["pr", "create", "--base", base, "--head", REMOVE_BRANCH, "--title", "Remove DEV_OS", "--body-file", bodyPath], folder)
      : pushed;
    if (!pull || pull.status !== 0) {
      process.stderr.write(pull?.stderr ?? "devos: gh is not installed\n");
      back();
      console.log(`devos: branch ${REMOVE_BRANCH} is committed; push it and open the pull request by hand, or delete it to retry`);
      return 1;
    }
    if (slug) {
      const pause = gh(["variable", "set", "DEVOS_PAUSED", "--body", "true", "--repo", slug], folder);
      paused = Boolean(pause && pause.status === 0);
      if (!paused) console.log(`devos: gh could not set DEVOS_PAUSED on ${slug}; the cycle may start a task before you merge`);
    }
  }
  if (!back()) return 1;
  console.log(`devos remove: ${removing.length} removed, ${of("cut").length} cut, ${of("restore").length} put back, ${of("edited").length} kept (edited), ${of("document").length} documents kept`);
  console.log(options.local
    ? `devos: branch ${REMOVE_BRANCH} committed locally (--local). Merge it, then run devos remove again to clear what is left.`
    : `devos: pull request opened${paused ? "; the cycle is paused" : ""}. After you merge it, run devos remove again: it deletes what DEV_OS left on GitHub after you type yes.`);
  return 0;
}

function setupFiles(folder) {
  const files = [path.join(engineRoot(), "payload", "files", "devos", "setup.json"), path.join(folder, "devos", "setup.json")];
  const items = [];
  for (const file of files) {
    try {
      items.push(...(JSON.parse(readFileSync(file, "utf8")).items ?? []));
    } catch {
      /* a project without its own setup.json uses the engine's */
    }
  }
  return items;
}

/**
 * DEV_OS's settings among a repository's: its secrets (the agents' keys and its own), the keys of the project's
 * services it set up (asked apart), every `DEVOS_` variable and every `devos:` label. A secret it does not know is
 * the project's.
 */
export function settingGroups(items, listed) {
  const own = new Set();
  const services = new Set();
  for (const item of items ?? []) {
    if (item?.kind !== "secret" || !Array.isArray(item.names)) continue;
    const service = (item.when ?? []).some((when) => /^(module|var|chosen):/.test(String(when)));
    for (const name of item.names) (service ? services : own).add(name);
  }
  const sorted = (names) => [...new Set(names)].sort(comparePath);
  return {
    secrets: sorted(listed.secrets.filter((name) => !services.has(name) && (own.has(name) || name.startsWith("DEVOS_")))),
    services: sorted(listed.secrets.filter((name) => services.has(name))),
    variables: sorted(listed.variables.filter((name) => name.startsWith("DEVOS_"))),
    labels: sorted(listed.labels.filter((name) => name.startsWith("devos:"))),
  };
}

function listNames(gh, folder, args) {
  const listed = gh(args, folder);
  if (!listed || listed.status !== 0) return null;
  try {
    const rows = JSON.parse(listed.stdout);
    return Array.isArray(rows) ? rows.map((row) => row?.name).filter((name) => typeof name === "string") : null;
  } catch {
    return null;
  }
}

/** The id of the repository's ruleset devos-main: "" when it has none, null when gh could not list them. */
function rulesetId(gh, folder, slug) {
  const listed = gh(["api", `repos/${slug}/rulesets`], folder);
  if (!listed || listed.status !== 0) return null;
  try {
    const rows = JSON.parse(listed.stdout);
    if (!Array.isArray(rows)) return null;
    const found = rows.find((row) => row?.name === MAIN_RULESET);
    return found && found.id !== undefined ? String(found.id) : "";
  } catch {
    return null;
  }
}

/** The worktrees git keeps on `branch`. */
function worktreesOn(folder, branch) {
  const listed = git(["worktree", "list", "--porcelain"], folder).stdout.split(/\r?\n\r?\n/);
  return listed
    .filter((block) => block.split(/\r?\n/).includes(`branch refs/heads/${branch}`))
    .map((block) => block.split(/\r?\n/).find((line) => line.startsWith("worktree "))?.slice("worktree ".length))
    .filter(Boolean);
}

async function removeLeftovers(folder, options, read, gh) {
  const current = git(["branch", "--show-current"], folder).stdout.trim();
  const localBranches = git(["for-each-ref", "--format=%(refname:short)", "refs/heads/devos/", "refs/heads/task/"], folder).stdout
    .split(/\r?\n/).filter((name) => name && name !== current && BRANCH_RE.test(name)).sort(comparePath);
  const slug = options.local ? "" : slugOf(folder);
  const runsFolder = path.join(folder, ".devos");
  const folders = [runsFolder, ...(slug ? [stagingFolder(slug)] : [])].filter((dir) => existsSync(dir));
  let remoteBranches = [];
  let groups = null;
  let ruleset = "";
  // E90b: with --plan --json, stdout is the plan alone; what gh could not read goes to stderr.
  const note = (text) => (options.plan ? process.stderr.write(`${text}\n`) : console.log(text));
  if (slug) {
    const heads = git(["ls-remote", "--heads", "origin"], folder, 120000);
    if (heads.status === 0) {
      remoteBranches = heads.stdout.split(/\r?\n/).map((line) => line.split("\t")[1] ?? "").filter((ref) => ref.startsWith("refs/heads/"))
        .map((ref) => ref.slice("refs/heads/".length)).filter((name) => BRANCH_RE.test(name)).sort(comparePath);
    }
    const secrets = listNames(gh, folder, ["secret", "list", "--repo", slug, "--json", "name"]);
    const variables = listNames(gh, folder, ["variable", "list", "--repo", slug, "--json", "name"]);
    const labels = listNames(gh, folder, ["label", "list", "--repo", slug, "--json", "name", "--limit", "500"]);
    if (secrets && variables && labels) {
      groups = settingGroups(setupFiles(folder), { secrets, variables, labels });
      ruleset = rulesetId(gh, folder, slug);
      if (ruleset === null) {
        note(`devos: gh could not list the rulesets of ${slug}; if Settings → Rules → Rulesets shows ${MAIN_RULESET}, delete it there`);
        ruleset = "";
      }
    } else note(`devos: gh could not list the settings of ${slug} (is gh installed and signed in?); nothing on GitHub is changed`);
  }
  const services = groups?.services ?? [];
  const onGitHub = Boolean(groups && (remoteBranches.length + groups.secrets.length + groups.variables.length + groups.labels.length > 0 || ruleset));
  if (options.plan) {
    const value = {
      phase: "github",
      repository: slug,
      computer: { branches: localBranches, folders },
      github: groups ? { branches: remoteBranches, ruleset: ruleset ? MAIN_RULESET : "", secrets: groups.secrets, variables: groups.variables, labels: groups.labels, services } : null,
    };
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
    return 0;
  }

  console.log(`devos remove: DEV_OS is not installed in ${folder} (no ${LOCK})`);
  if (localBranches.length === 0 && folders.length === 0 && !onGitHub && services.length === 0) {
    console.log(`devos remove: nothing of DEV_OS is left${slug && groups ? ` here or on ${slug}` : " here"}`);
    return 0;
  }
  let failed = 0;
  const step = (label, result) => {
    if (result && result.status === 0) console.log(`deleted ${label}`);
    else {
      failed += 1;
      console.log(`devos: could not delete ${label}${result?.stderr ? `: ${result.stderr.trim()}` : ""}`);
    }
  };
  if (localBranches.length > 0 || folders.length > 0) {
    console.log("On this computer, DEV_OS left:");
    for (const name of localBranches) console.log(`- the branch ${name} (${git(["log", "-1", "--format=%h %s", `refs/heads/${name}`, "--"], folder).stdout.trim()})`);
    for (const dir of folders) console.log(dir === runsFolder ? "- .devos/ in the project folder (its runs' files)" : `- ${dir} (DEV_OS's copy of the project for adoption)`);
    const yes = await ask(read, "Delete them on this computer? (yes/no) [no]: ", options.yes);
    if (yes === "yes") {
      for (const name of localBranches) {
        for (const tree of worktreesOn(folder, name)) git(["worktree", "remove", "--force", "--force", tree], folder);
        git(["worktree", "prune"], folder);
        step(`the branch ${name} on this computer`, git(["branch", "-D", name], folder));
      }
      for (const dir of folders) {
        try {
          rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
          console.log(`deleted ${dir === runsFolder ? ".devos/" : dir}`);
        } catch (error) {
          failed += 1;
          console.log(`devos: could not delete ${dir}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } else console.log("kept them on this computer");
  }
  if (onGitHub) {
    console.log(`On GitHub (${slug}), DEV_OS left:`);
    if (remoteBranches.length > 0) console.log(`- branches: ${remoteBranches.join(", ")} (their pull requests close with them)`);
    if (ruleset) console.log(`- the ruleset ${MAIN_RULESET}: it requires the devos/verdict check on every pull request into main, which nothing reports any more`);
    if (groups.secrets.length > 0) console.log(`- secrets: ${groups.secrets.join(", ")}`);
    if (groups.variables.length > 0) {
      const link = groups.variables.filter((name) => LINK.includes(name));
      console.log(`- variables: ${groups.variables.join(", ")}${link.length > 0 ? ` (${link.join(" and ")}: the Control Tower link; deleting them ends it)` : ""}`);
    }
    if (groups.labels.length > 0) console.log(`- labels: ${groups.labels.join(", ")} (removed from issues and pull requests too)`);
    const yes = await ask(read, "Type yes to delete them on GitHub (anything else keeps them): ", options.yes);
    if (yes === "yes") {
      for (const name of remoteBranches) step(`the branch ${name} on GitHub`, git(["push", "origin", "--delete", name], folder, 120000));
      if (ruleset) step(`the ruleset ${MAIN_RULESET}`, gh(["api", "-X", "DELETE", `repos/${slug}/rulesets/${ruleset}`], folder));
      for (const name of groups.secrets) step(`secret ${name}`, gh(["secret", "delete", name, "--repo", slug], folder));
      for (const name of groups.variables) step(`variable ${name}`, gh(["variable", "delete", name, "--repo", slug], folder));
      for (const name of groups.labels) step(`label ${name}`, gh(["label", "delete", name, "--repo", slug, "--yes"], folder));
    } else console.log(`kept DEV_OS's settings on ${slug}`);
  }
  if (slug && groups) {
    console.log(`devos: two settings DEV_OS may have changed stay as they are, since it does not know what they were before: GitHub Actions may approve pull requests, and the wiki and projects may be off. To change them: gh api -X PUT repos/${slug}/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false; gh repo edit ${slug} --enable-wiki --enable-projects`);
  }
  if (services.length > 0 && options.yes) console.log(`kept the keys of your services on ${slug} (${services.join(", ")}): --yes never deletes them`);
  else if (services.length > 0) {
    console.log(`Keys of your services that DEV_OS set up on ${slug}: ${services.join(", ")}. Your product may still use them.`);
    const yes = await ask(read, "Type yes to delete these too (anything else keeps them): ");
    if (yes === "yes") {
      for (const name of services) step(`secret ${name}`, gh(["secret", "delete", name, "--repo", slug], folder));
    } else console.log("kept your services' keys");
  }
  return failed > 0 ? 1 : 0;
}

/** Whether DEV_OS's files are still in the project: its lock, or a tracked devos/ or devos.config.json. */
function installed(folder) {
  if (existsSync(path.join(folder, ...LOCK.split("/")))) return true;
  return git(["ls-files", "-z", "--", "devos", CONFIG], folder).stdout.split("\0").some(Boolean);
}

export async function removeCommand(args, { read = null, gh = hostGh } = {}) {
  const parsed = parseArgs(args);
  if (!parsed) {
    console.log(USAGE);
    return 2;
  }
  const folder = path.resolve(parsed.folder ?? process.cwd());
  if (!existsSync(folder) || git(["rev-parse", "--git-dir"], folder).status !== 0) {
    console.log(`devos: ${folder} is not a git repository`);
    return 1;
  }
  const input = read ?? lineReader(process.stdin);
  if (installed(folder)) return removeFiles(folder, parsed, input, gh);
  return removeLeftovers(folder, parsed, input, gh);
}

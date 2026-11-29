// E33 (D-E13): adopting an existing project starts with a survey. `devos adopt --check [folder]` reads the project's
// own clone and its GitHub repository and changes nothing: it writes no file, makes no branch, and sends nothing.
// It reads only tracked files, and never an environment file other than an example one (.env.example, .env.sample,
// .env.template, .env.dist), whose variable names alone are kept. Values are never read into the survey. From
// GitHub it reads the repository's permission, visibility, default branch and open pull requests, and of its
// variables it keeps only DEV_OS's four module switches. Author emails are counted, never kept.
//
// E34: `devos adopt [folder]` then has the developer's own AI tool write a brief of the project, for the developer
// to confirm or correct. The tool works in a staging folder under ~/.devos/adopt/, outside the project, on a copy of
// the tracked files: it never runs in the project, and the project's HEAD and status are checked unchanged after
// every round. The confirmed brief stays in the staging folder; nothing is added to the project yet.
//
// E58b (PR-84): a project DEV_OS handed over (PR-83) comes back without an AI tool: its brief is written from its own
// plan, its documents, settings and agents stay, the tasks the developer ticked as built are accepted as attempt 0,
// and the cycle resumes from the first open task.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { appKeys as catalogueAppKeys, loadCatalogue } from "./catalogue.mjs";
import { CONTRACT_VERSION, contractText } from "./contract.mjs";
import { engineRoot, engineVersion, hashFile, insideEngine, LOCK, normalizeLf, readManifest, sha256Hex, writeLock } from "./engine.mjs";
import { TOOL_NAMES } from "./fallbacks.mjs";
import { acceptedReview, handedOver, handoverTasks, phaseRows, phasesAccepted } from "./handover.mjs";
import { hubExec } from "./hub.mjs";
import { agentText, askAgents, askLink, BLUEPRINT_TOOLS, LINK_QUESTION, blueprintArgs, blueprintEnv, modelOptions, runToolRound, STREAMING, suggestedLeft, toolCommand } from "./init.mjs";
import { KEY_RE, keyFromName, templateWrites } from "./install.mjs";
import { neededKeys, readFileKey } from "./keys.mjs";
import { lineReader, secret, select, showOnPage } from "./menu.mjs";
import { slugFromRemote } from "./models.mjs";
import { toInstalled } from "./paths.mjs";
import { detectAgents } from "./probes.mjs";
import { devosHome } from "./profile.mjs";
import { FORM_LABELS, interactive, projectAgents, projectReadmeHow, secretNames, secretNamesOnRepo, setupItems, setupMarkdown, switchVariables } from "./setup.mjs";
import { run } from "./which.mjs";
import { effortsFor } from "../payload/files/scripts/devos/lib.mjs";
import { detect as detectManager, MANAGERS } from "../payload/files/scripts/devos/package-manager.mjs";

export const SURVEY_SCHEMA = "devos-survey/1";
export const BRIEF_SCHEMA = "devos-brief/1";
const USAGE = "usage: devos adopt [folder] [--install | --publish] [--move-aside] [--plan request-only|open] [--agent <tool>:<model>] [--effort <level>] · devos adopt --check [folder] [--json]";
const ADOPT_POINTER = "Read the file adopt-input.md in this folder and do exactly what it says.";
const NEXT_POINTER = "Read the file adopt-next.md in this folder and do exactly what it says.";
const MAX_ROUNDS = 5;
const MAX_COPY_BYTES = 300 * 1024 * 1024;
const MAX_COPY_FILE = 10 * 1024 * 1024;
export const BRIEF_HEADINGS = [
  "## What it is",
  "## Stage",
  "## How it is built",
  "## What is done",
  "## What is open",
  "## Risks",
  "## Personal data",
  "## What DEV_OS will add",
  "## Questions for you",
];
const STAGES = ["prototype", "in-development", "production"];
const MAX_READ_BYTES = 1024 * 1024;
const MAX_LINE_FILES = 20000;
const MAX_PACKAGE_FILES = 50;

// The project documents DEV_OS writes or the runner gives an agent: an existing one is listed, never overwritten.
export const PROJECT_DOCUMENTS = [
  "AGENTS.md",
  "CLAUDE.md",
  "GEMINI.md",
  "SETUP.md",
  "docs/BOUNDARY_MODEL.md",
  "docs/CONTENT_MODEL.md",
  "docs/DATA_MODEL.md",
  "docs/DECISIONS.md",
  "docs/DESIGN_SYSTEM.md",
  "docs/DEVELOPMENT_JOURNAL.md",
  "docs/DEVOS_FIT.md",
  "docs/GLOSSARY.md",
  "docs/I18N_MODEL.md",
  "docs/PHASES.md",
  "docs/PRODUCT_BRIEF.md",
  "docs/SCOPE.md",
  "docs/SECURITY_MODEL.md",
  "docs/SESSION_CONTEXT.md",
  "docs/STACK.md",
  "docs/fences",
  "docs/method/CARRY_FORWARDS.md",
  "docs/reviews",
];

// Frameworks from package names, in the order a catalogue stack is chosen (the first that matches).
const FRAMEWORKS = [
  ["starlight", (deps) => deps.has("@astrojs/starlight")],
  ["next", (deps) => deps.has("next")],
  ["nuxt", (deps) => deps.has("nuxt")],
  ["sveltekit", (deps) => deps.has("@sveltejs/kit")],
  ["remix", (deps) => deps.has("@remix-run/react") || deps.has("@remix-run/node")],
  ["astro", (deps) => deps.has("astro")],
  ["solid", (deps) => deps.has("@solidjs/start")],
  ["expo", (deps) => deps.has("expo")],
  ["nest", (deps) => deps.has("@nestjs/core")],
  ["hono", (deps) => deps.has("hono")],
  ["fastify", (deps) => deps.has("fastify")],
  ["vite-react", (deps) => deps.has("vite") && deps.has("react")],
  ["vite-vue", (deps) => deps.has("vite") && deps.has("vue")],
  ["express", (deps) => deps.has("express")],
  ["react", (deps) => deps.has("react")],
  ["vue", (deps) => deps.has("vue")],
  ["fastapi", (deps) => deps.has("fastapi")],
  ["django", (deps) => deps.has("django")],
  ["flask", (deps) => deps.has("flask")],
  ["go-chi", (deps) => deps.has("github.com/go-chi/chi") || deps.has("github.com/go-chi/chi/v5")],
  ["flutter", (deps) => deps.has("flutter")],
];

// The project's services, by module, from package names and files (a provider id of the catalogue where one fits).
const MODULES = [
  ["database", "supabase", (deps, files) => deps.has("@supabase/supabase-js") || deps.has("@supabase/ssr") || deps.has("supabase") || files.has("supabase/config.toml")],
  ["database", "firebase", (deps) => deps.has("firebase") || deps.has("firebase-admin")],
  ["database", "prisma", (deps) => deps.has("@prisma/client") || deps.has("prisma")],
  ["database", "drizzle", (deps) => deps.has("drizzle-orm")],
  ["database", "mongodb", (deps) => deps.has("mongodb") || deps.has("mongoose")],
  ["database", "postgres", (deps) => deps.has("pg") || deps.has("postgres") || deps.has("psycopg") || deps.has("psycopg2")],
  ["database", "sqlalchemy", (deps) => deps.has("sqlalchemy")],
  ["storage", "s3", (deps) => deps.has("@aws-sdk/client-s3") || deps.has("boto3")],
  ["storage", "vercel-blob", (deps) => deps.has("@vercel/blob")],
  ["auth", "auth.js", (deps) => deps.has("next-auth") || deps.has("@auth/core")],
  ["auth", "clerk", (deps) => startsWith(deps, "@clerk/")],
  ["auth", "better-auth", (deps) => deps.has("better-auth")],
  ["auth", "lucia", (deps) => deps.has("lucia")],
  ["payments", "stripe", (deps) => deps.has("stripe") || deps.has("@stripe/stripe-js")],
  ["payments", "paddle", (deps) => startsWith(deps, "@paddle/")],
  ["payments", "lemonsqueezy", (deps) => startsWith(deps, "@lemonsqueezy/")],
  ["payments", "paypal", (deps) => startsWith(deps, "@paypal/")],
  ["payments", "revenuecat", (deps) => deps.has("react-native-purchases")],
  ["email", "resend", (deps) => deps.has("resend")],
  ["email", "postmark", (deps) => deps.has("postmark")],
  ["email", "ses", (deps) => deps.has("@aws-sdk/client-ses") || deps.has("@aws-sdk/client-sesv2")],
  ["email", "nodemailer", (deps) => deps.has("nodemailer")],
  ["jobs", "bullmq", (deps) => deps.has("bullmq")],
  ["jobs", "upstash-redis", (deps) => deps.has("@upstash/redis") || deps.has("@upstash/qstash")],
  ["search", "meilisearch", (deps) => deps.has("meilisearch")],
  ["product-ai", "ai-sdk", (deps) => deps.has("ai") || startsWith(deps, "@ai-sdk/") || deps.has("openai") || deps.has("@anthropic-ai/sdk") || deps.has("anthropic")],
  ["observability", "sentry", (deps) => startsWith(deps, "@sentry/") || deps.has("sentry-sdk")],
  ["observability", "structured-logs", (deps) => deps.has("pino") || deps.has("winston")],
];

// Where the project is deployed, from the files that configure it (file names only).
const DEPLOY_FILES = [
  ["vercel.json", "vercel"],
  [".vercel/project.json", "vercel"],
  ["netlify.toml", "netlify"],
  ["fly.toml", "fly"],
  ["render.yaml", "render"],
  ["firebase.json", "firebase"],
  ["wrangler.toml", "cloudflare"],
  ["wrangler.jsonc", "cloudflare"],
  ["app.yaml", "app-engine"],
  ["Procfile", "heroku"],
  ["serverless.yml", "serverless"],
];

// Where a workflow deploys to, from the tools it runs.
const DEPLOY_STEPS = [
  [/\bvercel\b/i, "vercel"],
  [/\bnetlify\b/i, "netlify"],
  [/\bflyctl\b|superfly\//i, "fly"],
  [/\bwrangler\b|cloudflare\/(?:wrangler|pages)-action/i, "cloudflare"],
  [/firebase(?:-tools)?\s+deploy|action-hosting-deploy/i, "firebase"],
  [/actions-gh-pages|actions\/deploy-pages/i, "github-pages"],
  [/docker\/build-push-action|docker\s+push/i, "docker"],
  [/railway\s+up/i, "railway"],
  [/aws-actions\/|aws\s+s3\s+sync|serverless\s+deploy/i, "aws"],
  [/google-github-actions\/deploy|gcloud\s+(?:app|run)\s+deploy/i, "gcp"],
  [/\bheroku\b/i, "heroku"],
  [/\beas\s+(?:build|update|submit)\b|expo-github-action/i, "expo"],
];

const CODE_EXTENSIONS = new Set([
  "astro", "c", "cjs", "cpp", "cs", "css", "dart", "go", "h", "html", "java", "js", "jsx", "kt", "mjs", "php", "py",
  "rb", "rs", "scss", "sql", "svelte", "swift", "ts", "tsx", "vue",
]);

// E65 (audit L1): the one list of files that may hold a secret, by name: environment files, private keys, service-account
// and cloud credentials, Terraform variables, registry tokens. An AI tool sends what it reads to its provider, so a secret
// a project tracks by mistake must not reach it (E34). DEV_OS never reads or copies a tracked one (`secretFile`), an
// adoption's AI tool is refused reads of them (Claude Code and Cursor), and adopting adds them to the project's
// .gitignore (`ADOPT_IGNORE`, the head of the engine's .gitignore). Example environment files are not secret.
export const SECRET_GLOBS = [".env", ".env.*", ".envrc", "*.pem", "*.key", "*.p12", "*.pfx", "*.jks", "*.keystore", "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519",
  "*-firebase-adminsdk-*.json", "*service-account*.json", "serviceAccountKey*.json", "*credentials*.json", "*.tfvars", "*.tfstate", "*.tfstate.*", ".npmrc", ".netrc", ".pgpass"];
export const SECRET_EXAMPLES = [".env.example", ".env.sample", ".env.template", ".env.dist"];
const SECRET_RES = SECRET_GLOBS.map((glob) => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*")}$`, "i"));

/** True for a tracked file DEV_OS never reads or copies: one of `SECRET_GLOBS` by its name, unless an example. */
export function secretFile(file) {
  const base = path.posix.basename(file);
  if (SECRET_EXAMPLES.includes(base.toLowerCase())) return false;
  return SECRET_RES.some((pattern) => pattern.test(base));
}

function startsWith(deps, prefix) {
  for (const name of deps) if (name.startsWith(prefix)) return true;
  return false;
}

function compareText(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function lines(text) {
  return String(text ?? "").split(/\r?\n/).filter((line) => line !== "");
}

function ok(result) {
  return Boolean(result) && result.status === 0;
}

function readSmall(abs) {
  try {
    if (statSync(abs).size > MAX_READ_BYTES) return null;
    const bytes = readFileSync(abs);
    if (bytes.includes(0)) return null;
    return bytes.toString("utf8");
  } catch {
    return null;
  }
}

function readJson(abs) {
  const text = readSmall(abs);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function samePath(a, b) {
  let left;
  let right;
  try {
    left = realpathSync.native(a);
    right = realpathSync.native(b);
  } catch {
    return false;
  }
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/** The git top of `folder`: { top } when `folder` is the top of a work tree, else { error }. */
export function gitTop(folder, exec = hubExec) {
  const top = exec("git", ["rev-parse", "--show-toplevel"], folder);
  if (!ok(top)) return { error: `devos: ${folder} is not a git repository; run devos adopt --check in the project's own clone` };
  const value = top.stdout.trim();
  if (!samePath(value, folder)) return { error: `devos: ${folder} is inside a git repository whose top is ${path.resolve(value)}; run it there` };
  return { top: folder };
}

function repositoryFacts(folder, exec) {
  // E82: the URL as configured first (an insteadOf rewrite of it is git's business, not the repository's name).
  const slug = slugFromRemote(exec("git", ["config", "--get", "remote.origin.url"], folder)?.stdout) || slugFromRemote(exec("git", ["remote", "get-url", "origin"], folder)?.stdout);
  const status = exec("git", ["status", "--porcelain"], folder);
  const branch = exec("git", ["rev-parse", "--abbrev-ref", "HEAD"], folder);
  const count = exec("git", ["rev-list", "--count", "HEAD"], folder);
  const commits = ok(count) ? Number(count.stdout.trim()) || 0 : 0;
  const dates = commits > 0 ? lines(exec("git", ["log", "--format=%cs"], folder)?.stdout) : [];
  const authors = commits > 0 ? new Set(lines(exec("git", ["log", "--format=%ae"], folder)?.stdout).map((value) => value.toLowerCase())) : new Set();
  const tags = lines(exec("git", ["tag", "--list"], folder)?.stdout);
  const latest = tags.length > 0 ? exec("git", ["describe", "--tags", "--abbrev=0"], folder) : null;
  const facts = {
    slug,
    branch: ok(branch) ? branch.stdout.trim() : "",
    default_branch: "",
    clean: ok(status) && status.stdout.trim() === "",
    commits,
    first_commit: dates.length > 0 ? dates[dates.length - 1] : "",
    last_commit: dates.length > 0 ? dates[0] : "",
    contributors: authors.size,
    tags: tags.length,
    latest_tag: ok(latest) ? latest.stdout.trim() : "",
    permission: "",
    visibility: "",
    open_pull_requests: null,
    devos_variables: [],
    github_error: "",
  };
  if (!slug) return facts;
  const viewed = exec("gh", ["repo", "view", slug, "--json", "nameWithOwner,viewerPermission,visibility,defaultBranchRef"], folder);
  let info = null;
  try {
    info = ok(viewed) ? JSON.parse(viewed.stdout) : null;
  } catch {
    info = null;
  }
  if (!info) {
    facts.github_error = `gh could not read ${slug}; sign in with gh auth login, or check the repository`;
    return facts;
  }
  const listed = exec("gh", ["variable", "list", "--repo", slug, "--json", "name,value"], folder);
  try {
    const values = ok(listed) ? JSON.parse(listed.stdout) : [];
    for (const name of ["DEVOS_VERCEL", "DEVOS_SUPABASE", "DEVOS_FIREBASE", "DEVOS_R2"]) {
      if (Array.isArray(values) && values.some((entry) => entry?.name === name && entry?.value === "true")) facts.devos_variables.push(name);
    }
  } catch {
    /* no variables: nothing to add */
  }
  facts.permission = String(info.viewerPermission ?? "");
  facts.visibility = String(info.visibility ?? "").toLowerCase();
  facts.default_branch = String(info.defaultBranchRef?.name ?? "");
  facts.upstream = upstreamFacts(folder, facts.default_branch, exec);
  const pulls = exec("gh", ["pr", "list", "--repo", slug, "--state", "open", "--limit", "100", "--json", "number"], folder);
  try {
    const listed = ok(pulls) ? JSON.parse(pulls.stdout) : null;
    facts.open_pull_requests = Array.isArray(listed) ? listed.length : null;
  } catch {
    facts.open_pull_requests = null;
  }
  return facts;
}

/**
 * E82: the checkout's default branch against GitHub's, fetched first. `state` is current, behind, ahead, diverged,
 * failed (the fetch) or unknown (no local branch of that name); `commits` are GitHub's that the checkout lacks.
 */
export function upstreamFacts(folder, base, exec) {
  const facts = { state: "unknown", behind: 0, ahead: 0, commits: [], error: "" };
  if (!/^[A-Za-z0-9._/-]+$/.test(String(base ?? "")) || !ok(exec("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${base}`], folder))) return facts;
  const fetched = exec("git", ["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${base}:refs/remotes/origin/${base}`], folder);
  if (!ok(fetched)) {
    const why = lines(fetched?.stderr).map(printable).find((line) => line.trim() !== "") ?? "";
    return { ...facts, state: "failed", error: why.replace(/^(fatal|error): /, "").slice(0, 200) };
  }
  const counted = exec("git", ["rev-list", "--left-right", "--count", `refs/heads/${base}...refs/remotes/origin/${base}`], folder);
  const [ahead, behind] = String(counted?.stdout ?? "").trim().split(/\s+/).map((value) => Number(value) || 0);
  const commits = behind > 0 ? lines(exec("git", ["log", "--format=%h %s", `refs/heads/${base}..refs/remotes/origin/${base}`], folder)?.stdout).map(printable) : [];
  const state = behind > 0 && ahead > 0 ? "diverged" : behind > 0 ? "behind" : ahead > 0 ? "ahead" : "current";
  return { state, behind, ahead, commits, error: "" };
}

/**
 * E82: GitHub's main moved since the brief. When git merges it into devos/adopt cleanly, the developer's yes merges
 * it, and the baseline and DEV_OS's checks run again on the result; otherwise nothing is pushed and the lines say how
 * to go on. null: go on to the push; a number: the run's exit code.
 */
async function catchUp(folder, tree, { read, exec }) {
  const hand = [
    `devos: to merge it by hand, in ${folder}: git switch ${ADOPT_BRANCH}, git merge origin/main, fix the conflicts, git commit, git switch main, then run devos adopt --publish ${folder}.`,
    `devos: or start again from GitHub's main: git pull in ${folder}, delete the branch (git branch -D ${ADOPT_BRANCH}), then run devos adopt for a new brief.`,
  ];
  const fetched = exec("git", ["fetch", "--quiet", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main"], folder);
  if (!ok(fetched)) {
    const why = lines(fetched?.stderr).map(printable).find((line) => line.trim() !== "") ?? "";
    console.log(`devos: git could not fetch GitHub's main${why ? ` (${why.replace(/^(fatal|error): /, "").slice(0, 200)})` : ""}; nothing was pushed. Run devos adopt --publish ${folder} once it can.`);
    return 1;
  }
  const commits = lines(exec("git", ["log", "--format=%h %s", `refs/heads/${ADOPT_BRANCH}..refs/remotes/origin/main`], folder)?.stdout).map(printable);
  if (commits.length === 0) return null;
  const news = `GitHub's main has ${commits.length === 1 ? "one new commit" : `${commits.length} new commits`} since the brief (${commitList(commits)})`;
  // merge-tree (git 2.38 and later) answers 0 for a clean merge, 1 for conflicts, with their files after the tree.
  const trial = exec("git", ["merge-tree", "--write-tree", "--name-only", "--no-messages", `refs/heads/${ADOPT_BRANCH}`, "refs/remotes/origin/main"], folder);
  if (trial?.status !== 0) {
    const files = trial?.status === 1 ? lines(trial.stdout).slice(1).filter(Boolean) : [];
    console.log(`devos: ${news}, and ${files.length > 0 ? `git cannot merge ${commits.length === 1 ? "it" : "them"} into ${ADOPT_BRANCH} without conflicts in ${files.map(printable).join(", ")}` : `this git cannot tell whether ${commits.length === 1 ? "it merges" : "they merge"} into ${ADOPT_BRANCH} cleanly (it needs git 2.38 or later)`}. Nothing was pushed.`);
    for (const line of hand) console.log(line);
    return 1;
  }
  console.log(`devos: ${news}. git merges ${commits.length === 1 ? "it" : "them"} into ${ADOPT_BRANCH} cleanly; then DEV_OS's checks run again, and the pull request opens without conflicts.`);
  onStep(read, "publish");
  showOnPage(read, {
    form: "confirm",
    title: "Merge GitHub's new commits into devos/adopt?",
    text: [`${news}.`, `Yes: git merges ${commits.length === 1 ? "it" : "them"} into ${ADOPT_BRANCH}, and DEV_OS's checks run again before the push. No: nothing is pushed, and the branch stays as it is.`],
    yes: "yes", no: "no", yesLabel: "Merge them", noLabel: "Keep the branch as it is",
  });
  process.stdout.write(`Merge them into ${ADOPT_BRANCH}? (yes/no) [yes]: `);
  const reply = await read();
  if (reply === null) {
    console.log("devos: input ended; nothing was pushed");
    return 1;
  }
  if (!["", "yes", "y"].includes(reply.trim().toLowerCase())) {
    console.log(`devos: nothing was pushed; ${ADOPT_BRANCH} stays on this computer, without GitHub's new commits.`);
    for (const line of hand) console.log(line.replace(", fix the conflicts", ""));
    uiAt("finish", { result: { pushed: false, branch: ADOPT_BRANCH, command: `devos adopt --publish ${folder}` } });
    return 0;
  }
  const before = treeGit(tree, ["rev-parse", "HEAD"], exec)?.stdout?.trim() ?? "";
  const hooks = path.join(path.dirname(tree), "no-hooks");
  mkdirSync(hooks, { recursive: true });
  const undo = (why) => {
    treeGit(tree, ["merge", "--abort"], exec);
    if (before) treeGit(tree, ["reset", "-q", "--hard", before], exec);
    console.log(why);
    console.log(`devos: the merge is undone and nothing was pushed; ${ADOPT_BRANCH} is as it was.`);
    return 1;
  };
  const merged = treeGit(tree, ["-c", `core.hooksPath=${hooks}`, "merge", "--no-edit", "--no-verify", "-q", "-m", `Merge GitHub's main into ${ADOPT_BRANCH}`, "refs/remotes/origin/main"], exec);
  if (!ok(merged)) return undo(`devos: git could not merge GitHub's main into ${ADOPT_BRANCH}; check your git name and email (git config user.name, user.email)`);
  // The baseline holds the findings on the code as it is, GitHub's new commits included: written again, since nothing
  // of it is on GitHub yet (once merged, it only shrinks).
  rmSync(plainFile(tree, BASELINE), { force: true });
  const baseline = spawnSync(process.execPath, ["scripts/guards/run-all.mjs", "--write-baseline"], { cwd: tree, encoding: "utf8", windowsHide: true });
  if (!String(baseline.stdout ?? "").startsWith(BASELINE)) return undo(`devos: the baseline could not be written:\n${`${baseline.stdout ?? ""}${baseline.stderr ?? ""}`.trim()}`);
  const guards = spawnSync(process.execPath, ["scripts/guards/run-all.mjs"], { cwd: tree, encoding: "utf8", windowsHide: true });
  if (guards.status !== 0) {
    const failing = String(guards.stdout ?? "").split(/\r?\n/).filter((line) => /^guard:\S+\s+FAIL/.test(line) || line.startsWith("    "));
    return undo(`devos: DEV_OS's checks fail on GitHub's new commits, outside what a baseline may hold; fix these on main first:\n${failing.join("\n")}`);
  }
  const changed = treeGit(tree, ["status", "--porcelain", "--", BASELINE], exec)?.stdout?.trim() ?? "";
  if (changed !== "") {
    if (!ok(treeGit(tree, ["add", "-f", "--", BASELINE], exec)) || !ok(treeGit(tree, ["-c", `core.hooksPath=${hooks}`, "commit", "--no-verify", "-q", "-m", "DEV_OS adopt: the baseline, with GitHub's new commits"], exec))) {
      return undo("devos: git could not commit the baseline");
    }
  }
  console.log(`devos: GitHub's main is merged into ${ADOPT_BRANCH}${changed !== "" ? ", and the baseline holds the findings on its new commits" : ""}; DEV_OS's checks pass.`);
  return null;
}

/** E82: commits as one line: the first five, then how many more. */
function commitList(commits) {
  return `${commits.slice(0, 5).join("; ")}${commits.length > 5 ? `; and ${commits.length - 5} more` : ""}`;
}

function trackedFiles(folder, exec) {
  const listed = exec("git", ["ls-files", "-z"], folder);
  if (!ok(listed)) return [];
  return listed.stdout.split("\0").filter((file) => file !== "").sort(compareText);
}

// Package names from requirements files, a Pipfile or pyproject.toml: a name at the start of a line, or a quoted
// requirement. A few other keys (name, version) may come along; no framework or module is named like them.
function pythonNames(text) {
  const names = new Set();
  for (const line of lines(text)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#") || trimmed.startsWith("-")) continue;
    const head = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:[<>=!~;\[@ ]|$)/.exec(trimmed);
    if (head) names.add(head[1].toLowerCase());
    for (const quoted of trimmed.matchAll(/["']([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:[<>=!~;\[ ]|["'])/g)) names.add(quoted[1].toLowerCase());
  }
  return names;
}

function stackFacts(folder, files) {
  const fileSet = new Set(files);
  const deps = new Set();
  const runners = new Set();
  const root = fileSet.has("package.json") ? readJson(path.join(folder, "package.json")) : null;
  const packages = files.filter((file) => path.posix.basename(file) === "package.json").slice(0, MAX_PACKAGE_FILES);
  for (const file of packages) {
    const pkg = readJson(path.join(folder, ...file.split("/")));
    if (!pkg || typeof pkg !== "object") continue;
    for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      for (const name of Object.keys(pkg[field] ?? {})) deps.add(name);
    }
  }
  for (const file of files) {
    const base = path.posix.basename(file);
    if (base === "pyproject.toml" || /^requirements.*\.txt$/.test(base) || base === "Pipfile") {
      for (const name of pythonNames(readSmall(path.join(folder, ...file.split("/"))))) deps.add(name);
    }
    if (base === "go.mod") {
      for (const match of String(readSmall(path.join(folder, ...file.split("/"))) ?? "").matchAll(/(github\.com\/[A-Za-z0-9._/-]+)/g)) deps.add(match[1]);
    }
    if (base === "pubspec.yaml" && /^\s*flutter\s*:/m.test(String(readSmall(path.join(folder, ...file.split("/"))) ?? ""))) deps.add("flutter");
  }
  const scripts = root?.scripts && typeof root.scripts === "object" ? root.scripts : {};
  const testScript = typeof scripts.test === "string" && !/no test specified/.test(scripts.test);
  for (const [runner, names] of [["vitest", ["vitest"]], ["jest", ["jest"]], ["playwright", ["@playwright/test", "playwright"]], ["cypress", ["cypress"]], ["mocha", ["mocha"]], ["pytest", ["pytest"]]]) {
    if (names.some((name) => deps.has(name))) runners.add(runner);
  }
  const testFiles = files.some((file) => /(^|\/)(test|tests|__tests__|spec|e2e)\//.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file) || /(^|\/)test_[^/]+\.py$/.test(file));
  let toolchain = "other";
  if (fileSet.has("package.json")) toolchain = "node";
  else if (fileSet.has("pyproject.toml") || fileSet.has("requirements.txt") || fileSet.has("setup.py")) toolchain = "python";
  else if (fileSet.has("go.mod")) toolchain = "go";
  else if (fileSet.has("pubspec.yaml")) toolchain = "dart";
  else if (fileSet.has("Cargo.toml")) toolchain = "rust";
  else if (fileSet.has("Gemfile")) toolchain = "ruby";
  else if (fileSet.has("composer.json")) toolchain = "php";
  else if (fileSet.has("pom.xml") || fileSet.has("build.gradle") || fileSet.has("build.gradle.kts")) toolchain = "java";
  let manager = "";
  if (fileSet.has("pnpm-lock.yaml")) manager = "pnpm";
  else if (fileSet.has("yarn.lock")) manager = "yarn";
  else if (fileSet.has("bun.lockb") || fileSet.has("bun.lock")) manager = "bun";
  else if (fileSet.has("package-lock.json")) manager = "npm";
  else if (typeof root?.packageManager === "string") manager = root.packageManager.split("@")[0];
  const frameworks = FRAMEWORKS.filter(([, test]) => test(deps)).map(([id]) => id);
  const catalogue = new Map(loadCatalogue().stacks.map((stack) => [stack.id, stack]));
  let stack = frameworks.find((id) => catalogue.has(id)) ?? "";
  if (!stack && toolchain === "node" && root) {
    if (root.bin) stack = "node-cli";
    else if (root.main || root.exports) stack = "node-lib";
  }
  if (!stack && toolchain === "python" && fileSet.has("pyproject.toml")) stack = "python-lib";
  return {
    deps,
    stack: {
      toolchain,
      package_manager: manager,
      typescript: deps.has("typescript") || files.some((file) => path.posix.basename(file) === "tsconfig.json"),
      frameworks,
      catalogue_stack: stack,
      catalogue_label: stack ? catalogue.get(stack).label : "",
      workspaces: Boolean(root?.workspaces) || fileSet.has("pnpm-workspace.yaml"),
      scripts: Object.fromEntries(["build", "lint", "test", "typecheck"].map((name) => [name, name === "test" ? testScript : typeof scripts[name] === "string"])),
      tests: testScript || testFiles || runners.size > 0,
      test_runners: [...runners].sort(compareText),
    },
  };
}

function moduleFacts(deps, fileSet) {
  const modules = {};
  for (const [module, provider, test] of MODULES) {
    if (!test(deps, fileSet)) continue;
    modules[module] = modules[module] ?? [];
    if (!modules[module].includes(provider)) modules[module].push(provider);
  }
  return modules;
}

function automationFacts(folder, files) {
  const fileSet = new Set(files);
  const workflowFiles = files.filter((file) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file));
  const workflows = workflowFiles.map((file) => path.posix.basename(file));
  const deploy = [];
  const add = (host) => {
    if (!deploy.includes(host)) deploy.push(host);
  };
  for (const [file, host] of DEPLOY_FILES) if (fileSet.has(file)) add(host);
  if (fileSet.has("Dockerfile")) add("docker");
  const deployWorkflows = [];
  for (const file of workflowFiles) {
    const name = path.posix.basename(file);
    // DEV_OS's own workflows hold a gated step for every module; the repository variables say which ones run.
    if (name.startsWith("devos-")) continue;
    const text = String(readSmall(path.join(folder, ...file.split("/"))) ?? "");
    const hosts = DEPLOY_STEPS.filter(([pattern]) => pattern.test(text)).map(([, host]) => host);
    for (const host of hosts) add(host);
    if (hosts.length > 0 || /deploy|release|publish|pages/i.test(name)) deployWorkflows.push(name);
  }
  return { workflows, deploy, deploy_workflows: deployWorkflows };
}

// ---------- E37: a project in production ----------

// The files a change to which stops at the human gate once a project is in production (PR-72): its deploy, schema,
// sign-in and payment files. They are found by name and by what the code imports; the survey keeps paths, never text.
const SCHEMA_DIRS = ["supabase/migrations", "prisma", "drizzle", "migrations", "db/migrations", "database/migrations", "src/db/migrations", "alembic"];
const SCHEMA_FILES = ["schema.sql", "db/schema.ts", "src/db/schema.ts", "drizzle.config.ts", "drizzle.config.js", "drizzle.config.mjs"];
const AUTH_FILES = ["middleware.ts", "middleware.js", "src/middleware.ts", "src/middleware.js", "proxy.ts", "src/proxy.ts", "auth.ts", "auth.config.ts", "src/auth.ts", "src/auth.config.ts"];
const AREA_DIRS = [
  ["auth", /^(auth|authentication)$/i],
  ["payments", /^(payments?|billing|checkout|stripe|subscriptions?|webhooks?)$/i],
];
export const AREA_IMPORTS = [
  ["auth", /^(next-auth(\/.+)?|@auth\/.+|@clerk\/.+|better-auth(\/.+)?|lucia(\/.+)?|passport(-.+)?|iron-session|firebase\/auth|firebase-admin\/auth|@supabase\/auth-helpers-.+)$/],
  ["payments", /^(stripe|@stripe\/.+|@paddle\/.+|@lemonsqueezy\/.+|@paypal\/.+|react-native-purchases)$/],
];
export const GATE_IMPORTS = ["next-auth", "next-auth/**", "@auth/**", "@clerk/**", "better-auth", "better-auth/**", "lucia", "lucia/**", "passport", "passport-*", "iron-session", "firebase/auth", "firebase-admin/auth", "@supabase/auth-helpers-*", "stripe", "@stripe/**", "@paddle/**", "@lemonsqueezy/**", "@paypal/**", "react-native-purchases"];
const IMPORT_EXTENSIONS = new Set(["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts", "vue", "svelte", "astro"]);
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["']([^"'\s]+)["']/gm;

/** { deploy, schema, auth, payments }: sorted paths and `dir/**` globs of the project's critical files. */
export function criticalPaths(folder, files, automation) {
  const out = { deploy: [], schema: [], auth: [], payments: [] };
  const add = (area, entry) => {
    if (!out[area].includes(entry)) out[area].push(entry);
  };
  const covered = (area, file) => out[area].some((entry) => entry.endsWith("/**") && file.startsWith(entry.slice(0, -2)));
  const fileSet = new Set(files);
  for (const [file] of DEPLOY_FILES) if (fileSet.has(file)) add("deploy", file);
  if (fileSet.has("Dockerfile")) add("deploy", "Dockerfile");
  for (const name of automation.deploy_workflows) add("deploy", `.github/workflows/${name}`);
  for (const dir of SCHEMA_DIRS) if (files.some((file) => file.startsWith(`${dir}/`))) add("schema", `${dir}/**`);
  for (const file of SCHEMA_FILES) if (fileSet.has(file) && !covered("schema", file)) add("schema", file);
  for (const file of AUTH_FILES) if (fileSet.has(file)) add("auth", file);
  // A directory named for the area, the outermost one; DEV_OS's documents are never gated.
  for (const file of files) {
    if (file.startsWith("docs/")) continue;
    const parts = file.split("/");
    for (let i = 0; i < parts.length - 1; i += 1) {
      const name = parts[i].replace(/^[([]+|[)\]]+$/g, "");
      const hit = AREA_DIRS.find(([, re]) => re.test(name));
      if (!hit) continue;
      if (!covered(hit[0], file)) add(hit[0], `${parts.slice(0, i + 1).join("/")}/**`);
      break;
    }
  }
  // A source file that imports a sign-in or payment package, outside the directories already named. A file that may
  // hold a secret, or a link, is never read.
  let read = 0;
  for (const file of files) {
    if (!IMPORT_EXTENSIONS.has(path.posix.extname(file).slice(1).toLowerCase()) || file.startsWith("docs/") || secretFile(file)) continue;
    if (read >= MAX_LINE_FILES) break;
    read += 1;
    const abs = path.join(folder, ...file.split("/"));
    let link = true;
    try {
      link = lstatSync(abs).isSymbolicLink();
    } catch {
      link = true;
    }
    if (link) continue;
    const text = readSmall(abs);
    if (text === null) continue;
    for (const match of text.matchAll(IMPORT_RE)) {
      const hit = AREA_IMPORTS.find(([, re]) => re.test(match[1]));
      if (hit && !covered(hit[0], file)) add(hit[0], file);
    }
  }
  for (const area of Object.keys(out)) out[area].sort(compareText);
  return out;
}

/** The critical paths as one list, in the order deploy, schema, auth, payments. */
export function criticalList(critical) {
  return [...new Set(["deploy", "schema", "auth", "payments"].flatMap((area) => critical?.[area] ?? []))];
}

/**
 * Who deploys main once DEV_OS is added: a project that deploys itself keeps its own deploy unless the developer
 * chooses DEV_OS's. `own` (DEV_OS never deploys), `vercel` (DEV_OS deploys main at the gates the developer signs), or
 * `none` when the survey found no deploy; null when the input ends or no answer is valid. DEV_OS deploys only to
 * Vercel, so for any other host the project's own deploy simply stays. A repository on which DEV_OS's deploy is
 * already switched on (the variable DEVOS_VERCEL) keeps it.
 */
export async function askDeploy(read, survey) {
  const hosts = survey.automation.deploy;
  if (hosts.length === 0) return "none";
  if ((survey.repository?.devos_variables ?? []).includes("DEVOS_VERCEL")) {
    console.log("");
    console.log("devos: DEVOS_VERCEL is set on the repository, so DEV_OS deploys main to Vercel. If Vercel also deploys main from Git, turn that off, or both deploy it");
    return "vercel";
  }
  const workflows = survey.automation.deploy_workflows;
  const where = `${hosts.join(", ")}${workflows.length > 0 ? `; ${workflows.join(", ")}` : ""}`;
  console.log("");
  if (!hosts.includes("vercel")) {
    console.log(`Your project deploys itself (${where}). DEV_OS keeps that as it is and never deploys.`);
    return "own";
  }
  console.log(`Your project deploys itself (${where}). Who deploys main once DEV_OS is added?`);
  console.log("  1) Your own deploy, as it is today: DEV_OS never deploys (recommended)");
  console.log("  2) DEV_OS: main goes to Vercel at the gates you sign, with the Vercel keys you set");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    process.stdout.write("Choose 1 or 2 [1]: ");
    const line = await read();
    if (line === null) {
      console.log("devos: input ended before DEV_OS was added; nothing was written or sent");
      return null;
    }
    const answer = line.trim();
    if (answer === "" || answer === "1") {
      console.log("devos: your own deploy stays as it is; DEV_OS never deploys");
      return "own";
    }
    if (answer === "2") {
      console.log("devos: DEV_OS will deploy main to Vercel. Turn off Vercel's own Git deploys of main, or both will deploy it");
      return "vercel";
    }
  }
  console.log("devos: no valid answer for the deploy; nothing was written or sent");
  return null;
}

function envNames(folder, files) {
  const names = new Set();
  const sources = [];
  for (const file of files) {
    if (!SECRET_EXAMPLES.includes(path.posix.basename(file))) continue;
    sources.push(file);
    for (const line of lines(readSmall(path.join(folder, ...file.split("/"))))) {
      const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
      if (match) names.add(match[1]);
    }
  }
  return { names: [...names].sort(compareText), sources };
}

function sizeFacts(folder, files) {
  const counts = new Map();
  let total = 0;
  let read = 0;
  for (const file of files) {
    const ext = path.posix.extname(file).slice(1).toLowerCase();
    if (!CODE_EXTENSIONS.has(ext)) continue;
    counts.set(ext, (counts.get(ext) ?? 0) + 1);
    if (read >= MAX_LINE_FILES) continue;
    read += 1;
    const text = readSmall(path.join(folder, ...file.split("/")));
    if (text !== null) total += text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  }
  const languages = [...counts.entries()]
    .map(([ext, count]) => ({ ext, files: count }))
    .sort((a, b) => b.files - a.files || compareText(a.ext, b.ext))
    .slice(0, 8);
  return { size: { files: files.length, code_lines: total, lines_capped: read >= MAX_LINE_FILES }, languages };
}

function devosFacts(folder, files) {
  const lockPath = path.join(folder, ...LOCK.split("/"));
  if (existsSync(lockPath)) return { kind: "engine", engine_version: String(readJson(lockPath)?.engine_version ?? ""), precedents_max: "" };
  // E38: only tracked files count, and an older copy has both DEV_OS's cycle workflow and its scripts: adopting a copy
  // replaces and removes method files, so a stray file never makes a project one.
  const fileSet = new Set(files);
  // E58b (PR-84): a project DEV_OS handed over (PR-83) records it in its tracked devos/answers.json, with no lock.
  const answers = fileSet.has("devos/answers.json") ? readJson(path.join(folder, "devos", "answers.json")) : null;
  if (handedOver(answers)) {
    const precedents = String(readSmall(path.join(folder, "docs", "method", "PRECEDENTS.md")) ?? "");
    const live = /Live maximum: (PR-\d+)/.exec(precedents);
    const handover = { engine: String(answers.handover.engine ?? ""), on: String(answers.handover.on ?? "") };
    return { kind: "handover", engine_version: handover.engine, precedents_max: live ? live[1] : "", handover };
  }
  const markers = ["scripts/devos", ".github/workflows/devos-cycle.yml", "docs/method/PRECEDENTS.md", "devos.config.json"]
    .filter((marker) => (marker === "scripts/devos" ? files.some((file) => file.startsWith("scripts/devos/")) : fileSet.has(marker)));
  if (markers.length === 0) return { kind: "none", engine_version: "", precedents_max: "" };
  // Some of DEV_OS's files, but not a copy's workflow and scripts: what they are is unclear, so nothing is decided.
  if (!markers.includes("scripts/devos") || !markers.includes(".github/workflows/devos-cycle.yml")) return { kind: "partial", engine_version: "", precedents_max: "", markers };
  const precedents = String(readSmall(path.join(folder, "docs", "method", "PRECEDENTS.md")) ?? "");
  const live = /Live maximum: (PR-\d+)/.exec(precedents);
  return { kind: "copy", engine_version: "", precedents_max: live ? live[1] : "", markers };
}

function collisionFacts(folder, root) {
  const engine = [];
  for (const entry of readManifest(root).files) {
    let have = null;
    try {
      have = hashFile(path.join(folder, ...entry.path.split("/")));
    } catch {
      have = "";
    }
    if (have !== null) engine.push({ path: entry.path, same: have === entry.sha256 });
  }
  const templates = path.join(root, "payload", "templates");
  for (const stored of walk(templates)) {
    const installed = toInstalled(stored);
    if (existsSync(path.join(folder, ...installed.split("/")))) engine.push({ path: installed, same: false });
  }
  engine.sort((a, b) => compareText(a.path, b.path));
  const documents = PROJECT_DOCUMENTS.filter((file) => existsSync(path.join(folder, ...file.split("/"))));
  return { engine, documents };
}

function walk(base, prefix = "") {
  let entries;
  try {
    entries = readdirSync(prefix ? path.join(base, ...prefix.split("/")) : base, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...walk(base, rel));
    else if (entry.isFile()) found.push(rel);
  }
  return found.sort(compareText);
}

/** prototype · in-development · production, with the reasons, from the survey's facts (a proposal the brief confirms). */
export function stageOf(repository, stack, automation) {
  const deploys = automation.deploy.length > 0;
  const released = repository.tags > 0;
  const ci = automation.workflows.length > 0;
  const reasons = [];
  if (deploys) reasons.push(`deploys to ${automation.deploy.join(", ")}`);
  if (released) reasons.push(`${repository.tags} tag${repository.tags === 1 ? "" : "s"}${repository.latest_tag ? `, latest ${repository.latest_tag}` : ""}`);
  reasons.push(`${repository.commits} commit${repository.commits === 1 ? "" : "s"}`);
  if (stack.tests && ci) reasons.push("tests and CI");
  else if (stack.tests) reasons.push("tests, no CI");
  else if (ci) reasons.push("CI, no tests");
  else reasons.push("no tests or CI");
  if (deploys && (released || repository.commits >= 200)) return { value: "production", reasons };
  if (repository.commits >= 20 || (stack.tests && ci) || deploys) return { value: "in-development", reasons };
  return { value: "prototype", reasons };
}

export const SOURCE_CANDIDATES = ["app", "pages", "components", "lib", "hooks", "utils", "features", "server", "styles"];
const SOURCE_EXTS = [".ts", ".tsx", ".js", ".jsx", ".css"];

/** The candidates, in that order, under which the project tracks a source file (PR-73). */
export function sourceRoots(files) {
  return SOURCE_CANDIDATES.filter((dir) => files.some((file) => file.startsWith(`${dir}/`) && SOURCE_EXTS.some((ext) => file.endsWith(ext))));
}

/** The survey of an existing project: facts, the proposed stage, and what stops adopting it. Changes nothing. */
export function surveyProject(folder, { exec = hubExec, root = engineRoot(), behindStops = true } = {}) {
  const repository = repositoryFacts(folder, exec);
  const files = trackedFiles(folder, exec);
  const fileSet = new Set(files);
  const { deps, stack } = stackFacts(folder, files);
  const automation = automationFacts(folder, files);
  const env = envNames(folder, files);
  const { size, languages } = sizeFacts(folder, files);
  if (repository.devos_variables.includes("DEVOS_VERCEL") && !automation.deploy.includes("vercel")) automation.deploy.push("vercel");
  const devos = devosFacts(folder, files);
  const docsFiles = files.filter((file) => file.startsWith("docs/") && file.endsWith(".md")).length;
  const agentFiles = ["CLAUDE.md", "AGENTS.md", "GEMINI.md", ".cursorrules", ".github/copilot-instructions.md", ".windsurfrules"]
    .filter((file) => fileSet.has(file));
  if (files.some((file) => file.startsWith(".cursor/rules/"))) agentFiles.push(".cursor/rules");
  const blockers = [];
  const notes = [];
  if (insideEngine(folder)) blockers.push("this folder is the DEV_OS engine itself");
  if (!repository.slug) blockers.push("its origin is not a GitHub repository; adopt works on a project that is on GitHub");
  else if (repository.github_error) blockers.push(repository.github_error);
  else if (repository.permission !== "ADMIN") {
    blockers.push(`your gh account must own or administer ${repository.slug}; it has ${repository.permission ? repository.permission.toLowerCase() : "no"} access`);
  }
  if (repository.commits === 0) blockers.push("it has no commit yet; for a new project use devos init");
  if (!repository.clean) blockers.push("it has uncommitted changes; commit or stash them first");
  // E82: adopted from GitHub's main as it is now, never from an old copy of it.
  const up = repository.upstream;
  const base = repository.default_branch;
  const count = (n) => (n === 1 ? "1 commit" : `${n} commits`);
  if (up?.state === "failed") blockers.push(`git could not fetch GitHub's ${base}${up.error ? ` (${up.error})` : ""}; the adoption pushes to GitHub at its end, so fix this first`);
  if (behindStops && up?.state === "behind") blockers.push(`its ${base} is ${count(up.behind)} behind GitHub's (${commitList(up.commits)}); run git pull, then devos adopt again`);
  if (behindStops && up?.state === "diverged") blockers.push(`its ${base} and GitHub's have diverged: ${count(up.ahead)} only here, ${count(up.behind)} only on GitHub (${commitList(up.commits)}); bring them together (git pull, then git push what is only here), then devos adopt again`);
  if (up?.state === "ahead") notes.push(`its ${base} has ${count(up.ahead)} that GitHub does not have yet; the pull request carries ${up.ahead === 1 ? "it" : "them"}`);
  if (devos.kind === "engine") blockers.push(`it is already a DEV_OS project (engine ${devos.engine_version || "unknown"}); open it as a current project, or run devos upgrade in it`);
  if (devos.kind === "copy") {
    notes.push(`it runs an older copy of DEV_OS (${devos.precedents_max ? `precedents up to ${devos.precedents_max}` : "no precedents file"}, no engine lock): adopting it keeps its documents and settings`);
  }
  if (devos.kind === "handover") {
    notes.push("DEV_OS handed it over: adopting it keeps its plan, settings and agents, writes its brief from the plan with no AI tool, accepts the tasks ticked as built, and resumes from the first open task");
  }
  const secretFiles = files.filter((file) => secretFile(file));
  if (secretFiles.length > 0) {
    const named = secretFiles.length <= 3 ? secretFiles.join(", ") : `${secretFiles.slice(0, 3).join(", ")} and ${secretFiles.length - 3} more`;
    notes.push(`it tracks ${named}, which may hold a secret: DEV_OS never reads or copies ${secretFiles.length === 1 ? "it" : "them"}`);
  }
  if (!stack.catalogue_stack) notes.push("its stack is not in DEV_OS's catalogue: the cycle works, and the backend modules stay off");
  if (repository.default_branch && repository.branch && repository.branch !== repository.default_branch) {
    notes.push(`you are on ${repository.branch}; adopting starts from the default branch ${repository.default_branch}`);
  }
  return {
    schema: SURVEY_SCHEMA,
    engine: engineVersion(root),
    folder,
    repository,
    devos,
    stack,
    modules: moduleFacts(deps, fileSet),
    automation,
    env_names: env.names,
    env_sources: env.sources,
    secret_files: secretFiles,
    docs: { readme: files.some((file) => /^readme(\.[a-z]+)?$/i.test(file)), docs_files: docsFiles, agent_files: agentFiles },
    languages,
    size,
    collisions: collisionFacts(folder, root),
    critical_paths: criticalPaths(folder, files, automation),
    source_roots: sourceRoots(files),
    stage: stageOf(repository, stack, automation),
    blockers,
    notes,
    ready: blockers.length === 0,
  };
}

/**
 * The survey as the lines `devos adopt --check` prints. With `blocks` (adoptBlocks, E78) the files devos would move
 * aside are a line of their own, and the Ready line agrees with what stops the adoption, which follows it.
 */
export function surveyLines(survey, blocks = null) {
  const { repository, stack, automation, collisions } = survey;
  const modules = Object.entries(survey.modules).map(([module, providers]) => `${module} ${providers.join(", ")}`);
  const differ = collisions.engine.filter((entry) => !entry.same).length;
  const devos = survey.devos.kind === "engine"
    ? `engine ${survey.devos.engine_version || "unknown"}`
    : survey.devos.kind === "copy" ? `older copy${survey.devos.precedents_max ? ` (precedents up to ${survey.devos.precedents_max})` : ""}`
      : survey.devos.kind === "handover" ? `handed over (engine ${survey.devos.handover.engine || "unknown"}${survey.devos.handover.on ? `, on ${survey.devos.handover.on}` : ""})`
        : survey.devos.kind === "partial" ? `some of its files (${survey.devos.markers.join(", ")})` : "none";
  const stackName = stack.catalogue_stack ? `${stack.catalogue_label} (${stack.catalogue_stack})` : `${stack.toolchain}, not in the catalogue`;
  const out = [
    `devos adopt --check · ${repository.slug || survey.folder}`,
    `Stage: ${survey.stage.value} — ${survey.stage.reasons.join("; ")}`,
    `Stack: ${stackName} · ${stack.package_manager || "no package manager"} · ${stack.typescript ? "TypeScript" : "no TypeScript"} · tests: ${stack.test_runners.length > 0 ? stack.test_runners.join(", ") : stack.tests ? "yes" : "none"}`,
    `Modules: ${modules.length > 0 ? modules.join(" · ") : "none found"}`,
    `Automation: ${automation.workflows.length} workflow${automation.workflows.length === 1 ? "" : "s"}${automation.workflows.length > 0 ? ` (${automation.workflows.join(", ")})` : ""} · deploy: ${automation.deploy.length > 0 ? automation.deploy.join(", ") : "none found"}`,
    `DEV_OS: ${devos}`,
    `Overlaps: ${collisions.engine.length} engine file${collisions.engine.length === 1 ? " exists" : "s exist"} (${differ} differ${differ === 1 ? "s" : ""}) · ${collisions.documents.length} project document${collisions.documents.length === 1 ? " exists" : "s exist"}${collisions.documents.length > 0 ? ` (${collisions.documents.join(", ")})` : ""}`,
    `Environment names: ${survey.env_names.length}${survey.env_sources.length > 0 ? ` (from ${survey.env_sources.join(", ")})` : ""}`,
    `Size: ${survey.size.files} files, ${survey.size.code_lines}${survey.size.lines_capped ? "+" : ""} lines of code · ${repository.commits} commit${repository.commits === 1 ? "" : "s"}${repository.first_commit ? ` from ${repository.first_commit} to ${repository.last_commit}` : ""} · ${repository.contributors} contributor${repository.contributors === 1 ? "" : "s"} · ${repository.open_pull_requests === null ? "open pull requests unknown" : `${repository.open_pull_requests} open pull request${repository.open_pull_requests === 1 ? "" : "s"}`}`,
    `Critical paths: ${criticalList(survey.critical_paths).length}${criticalList(survey.critical_paths).length > 0 ? ` (deploy ${survey.critical_paths.deploy.length} · schema ${survey.critical_paths.schema.length} · sign-in ${survey.critical_paths.auth.length} · payments ${survey.critical_paths.payments.length})` : ""}`,
  ];
  const moves = survey.ready && Array.isArray(blocks?.moves) ? blocks.moves : [];
  const stops = survey.ready && Array.isArray(blocks?.stops) ? blocks.stops : [];
  if (moves.length > 0) {
    out.push(`Move aside: ${moves.length} file${moves.length === 1 ? "" : "s"} with DEV_OS's names, to ${ASIDE}/ on the adopt branch after your yes (${moveLines(moves).join(", ")})`);
  }
  for (const note of survey.notes) out.push(`Note: ${note}.`);
  if (!survey.ready) out.push(`Ready: no — ${survey.blockers.join("; ")}. Nothing was changed.`);
  else if (stops.length > 0) out.push(`Ready: no — ${stops.length === 1 ? "one thing" : `${stops.length} things`} to fix first, below. Nothing was changed.`, ...stops);
  else if (moves.length > 0) out.push(`Ready: yes, once ${moves.length === 1 ? "this file is" : `these ${moves.length} files are`} moved aside; devos adopt asks first. Nothing was changed.`);
  else out.push("Ready: yes. Nothing was changed.");
  return out;
}

// ---------- E34: the brief ----------

/** The staging folder of a repository's adoption, under ~/.devos/adopt/ (never inside the project). */
export function stagingFolder(slug) {
  return path.join(devosHome(), ".devos", "adopt", slug.toLowerCase().replace("/", "__"));
}

/**
 * Copies the project's tracked files (a clean tree, so its HEAD) into `target`, except the secret files it holds
 * back; { files, skipped, held } or { error }.
 */
export function copyTracked(folder, target, exec = hubExec) {
  const listed = exec("git", ["ls-files", "-z"], folder);
  if (!ok(listed)) return { error: "devos: git could not list the project's files" };
  let total = 0;
  let files = 0;
  let skipped = 0;
  let held = 0;
  for (const file of listed.stdout.split("\0").filter((entry) => entry !== "")) {
    if (secretFile(file)) {
      held += 1;
      continue;
    }
    const from = path.join(folder, ...file.split("/"));
    let info;
    try {
      info = lstatSync(from);
    } catch {
      continue;
    }
    if (!info.isFile()) continue;
    if (info.size > MAX_COPY_FILE) {
      skipped += 1;
      continue;
    }
    total += info.size;
    if (total > MAX_COPY_BYTES) return { error: "devos: the project's tracked files are over 300 MB; the brief needs a smaller copy" };
    const to = path.join(target, ...file.split("/"));
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(from, to);
    files += 1;
  }
  return { files, skipped, held };
}

export const ADOPT_AGENT_TITLE = "Adoption agent — writes the brief and the documents on this computer";

/**
 * E79 (PR-99): the agent that writes the brief and the documents, and its effort: `--agent tool:model` and
 * `--effort <level>`, or the developer's answers, with nothing chosen for them. A tool that takes no effort has "".
 */
export async function chooseAgent(option, detected, { effort = "", read = null } = {}) {
  const ready = (tool) => BLUEPRINT_TOOLS.has(tool) && detected.some((agent) => agent.toolId === tool && agent.status === "installed" && agent.signedIn);
  let agent;
  if (option) {
    const [tool, ...rest] = String(option).split(":");
    if (!BLUEPRINT_TOOLS.has(tool)) return { error: `devos: --agent takes claude, cursor, codex or gemini, then :model; not ${option}` };
    if (!ready(tool)) return { error: `devos: ${toolCommand(tool)} is not installed and signed in on this computer` };
    const model = rest.join(":");
    if (!model) return { error: `devos: name a model for ${tool}: --agent ${tool}:<model>; DEV_OS picks none for you (PR-99)` };
    agent = { tool, model };
  } else {
    const options = modelOptions(detected, true).filter((entry) => BLUEPRINT_TOOLS.has(entry.value.tool));
    if (options.length === 0) {
      return { error: "devos: no signed-in AI tool on this computer; install and sign in to Claude Code, Cursor, Codex or Gemini, then run devos adopt again" };
    }
    if (!read) return { error: "devos: choose the agent that writes the adoption: --agent <tool>:<model>; DEV_OS picks none for you (PR-99)" };
    const picked = await select(read, process.stdout, { title: ADOPT_AGENT_TITLE, options, defaultIndex: null });
    if (picked === null || picked === undefined) return { error: "devos: no adoption agent was chosen; nothing was written" };
    agent = { tool: picked.tool, model: picked.model };
  }
  const levels = effortsFor(agent.tool);
  if (levels.length === 0) {
    if (effort) return { error: `devos: ${toolCommand(agent.tool)} takes no effort; leave out --effort` };
    return { ...agent, effort: "" };
  }
  if (effort) {
    if (!levels.includes(effort)) return { error: `devos: --effort for ${toolCommand(agent.tool)} is ${levels.join(", ")}; not ${effort}` };
    return { ...agent, effort };
  }
  if (!read) return { error: `devos: choose the effort of ${agent.tool} · ${agent.model}: --effort ${levels.join("|")}; DEV_OS picks none for you (PR-99)` };
  const chosen = await select(read, process.stdout, { title: `Effort of ${agent.tool} · ${agent.model} for the adoption`, options: levels.map((level) => ({ value: level, label: level })), defaultIndex: null });
  if (chosen === null || chosen === undefined) return { error: "devos: no effort was chosen for the adoption agent; nothing was written" };
  return { ...agent, effort: chosen };
}

// E65 (audit H2, the owner's D5 (a)): every tool stays selectable for an adoption, and each is fenced as far as it
// allows, for a project whose text the developer may not have written. Claude Code, Cursor and Gemini run no command
// and reach no web page; Claude Code and Cursor read no secret file (SECRET_GLOBS), and Claude Code reads nothing
// outside its folder. Codex keeps its own sandbox (workspace-write: commands without network, writes in its folder).
// devos runs what an adoption needs itself (config.mjs --write, fence-check, the guards) after each round. `devos init`,
// on the developer's own words, keeps the blueprint's tools.
/**
 * Claude Code's settings for an adoption (`--settings`): reads kept to its folder, no shell (Bash, or PowerShell on
 * Windows), no web, no secret file, and none of the project's CLAUDE.md files, whose `@` imports Claude Code would read
 * at launch.
 */
export function adoptClaudeSettings() {
  return {
    permissions: { blockReadsOutsideWorkingDirectories: true, deny: ["Bash", "PowerShell", "WebFetch", "WebSearch", ...SECRET_GLOBS.map((glob) => `Read(**/${glob})`)] },
    claudeMdExcludes: ["**/CLAUDE.md", "**/CLAUDE.local.md", "**/.claude/rules/**"],
  };
}

// Gemini's policy for an adoption, passed as an admin policy (--admin-policy), which no project or user policy
// overrides: no shell, no web page and no web search. Gemini's file tools stay inside its folder.
export const ADOPT_GEMINI_POLICY = [
  "# devos adopt: the project's text may not be the developer's own, so Gemini reads and writes files only.",
  "[[rule]]",
  'toolName = ["run_shell_command", "web_fetch", "google_web_search"]',
  'decision = "deny"',
  "priority = 999",
  "",
].join("\n");

/** The folder of the file that fences the tool: beside the staging folder, so outside both rounds' working folders. */
export function adoptFenceFolder(staging) {
  return `${staging}.fence`;
}

/**
 * Writes the file that fences the chosen tool in an adoption, Claude Code's settings or Gemini's policy, where the tool
 * can neither read nor write it, and returns its path; "" for Cursor (its kit is in its folder) and Codex.
 */
export function writeAdoptFence(tool, staging) {
  const name = { claude: "claude-settings.json", gemini: "gemini-policy.toml" }[tool];
  if (!name) return "";
  const folder = adoptFenceFolder(staging);
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, name);
  writeFileSync(file, tool === "claude" ? `${JSON.stringify(adoptClaudeSettings(), null, 2)}\n` : ADOPT_GEMINI_POLICY);
  return file;
}

function adoptGeminiArgs(model, policy) {
  return ["--model", model, "--approval-mode", "auto_edit", ...(policy ? ["--admin-policy", policy] : []), "--output-format", "json", "-p", "Follow the instructions given on standard input exactly."];
}

// Reads kept to the working folder (permissions.blockReadsOutsideWorkingDirectories) came with Claude Code 2.1.257.
export const CLAUDE_FENCED_READS = [2, 1, 257];

/** A message when the detected Claude Code is older than CLAUDE_FENCED_READS; "" when newer or its version is unknown. */
export function claudeVersionStop(version) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(version ?? ""));
  if (!m) return "";
  const have = m.slice(1).map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (have[i] > CLAUDE_FENCED_READS[i]) return "";
    if (have[i] < CLAUDE_FENCED_READS[i]) return `devos: Claude Code ${have.join(".")} cannot keep its reads to the project's copy in an adoption; update it to ${CLAUDE_FENCED_READS.join(".")} or later (claude update), or choose another tool with --agent`;
  }
  return "";
}

// A project's own configuration that a tool loads from its working folder and that can run commands (MCP servers,
// hooks). Claude Code loads none in an adoption (--setting-sources user, --strict-mcp-config); a tracked
// .cursor/hooks.json is DEV_OS's name, which stops an adoption already.
export const TOOL_CONFIG = { cursor: [".cursor/mcp.json"], gemini: [".gemini/"], codex: [".codex/"] };

/** A message when the project tracks configuration the chosen tool would load and run; "" otherwise. */
export function toolConfigStop(tool, files) {
  // Case aside, as Windows and macOS read it; a folder's name alone is a tracked link to one.
  const loads = (file, entry) => (entry.endsWith("/") ? file.startsWith(entry) || file === entry.slice(0, -1) : file === entry);
  const own = files.filter((file) => (TOOL_CONFIG[tool] ?? []).some((entry) => loads(file.toLowerCase(), entry)));
  if (own.length === 0) return "";
  return `devos: the project tracks ${own.slice(0, 5).join(", ")}${own.length > 5 ? ` and ${own.length - 5} more` : ""}, which ${TOOL_NAMES[tool]} would load and run while it writes the adoption; adopt with --agent claude, or remove ${own.length === 1 ? "it" : "them"} from the project first`;
}

// What a tool could leave in its working folder for its next round to load and run: removed before each brief round.
export const ROUND_CONFIG = [".gemini", ".codex", ".claude", ".mcp.json", ".cursor/mcp.json", ".cursor/hooks.json", ".cursor/hooks"];

/** Removes ROUND_CONFIG from a folder. */
export function clearRoundConfig(folder) {
  for (const entry of ROUND_CONFIG) rmSync(path.join(folder, ...entry.split("/")), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** Why the chosen tool cannot write this adoption safely (its version, or the project's own tool configuration); "" when it can. */
export function adoptAgentStop(agent, detected, files) {
  if (agent.tool === "claude") {
    const stop = claudeVersionStop(detected.find((entry) => entry.toolId === "claude")?.version);
    if (stop) return stop;
  }
  return toolConfigStop(agent.tool, files);
}

/** Claude Code in an adoption: files only, the developer's own user settings and the adoption's, no project MCP server. */
function adoptClaudeArgs(model, turns, follow, settings, effort = "") {
  const args = ["-p", "--model", model, "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits", "--max-turns", turns,
    "--allowedTools", "Read,Glob,Grep,Write,Edit", "--disallowedTools", "Bash,PowerShell,WebFetch,WebSearch", "--setting-sources", "user", "--strict-mcp-config"];
  // E79 (PR-99): the developer's effort, never one of DEV_OS's.
  if (effort) args.splice(3, 0, "--effort", effort);
  if (settings) args.push("--settings", settings);
  if (follow) args.push("--continue");
  return args;
}

// No shell, web page or MCP server for Cursor: Shell(*) with the commands named as well, in case a glob is not read.
export const ADOPT_CURSOR_DENY = ["Shell(*)", "Shell(git)", "Shell(gh)", "Shell(curl)", "Shell(wget)", "Shell(rm)", "Shell(sudo)", "Shell(node)", "Shell(npm)", "Shell(npx)",
  "Shell(ls)", "Shell(cat)", "Shell(bash)", "Shell(sh)", "Shell(zsh)", "Shell(pwsh)", "Shell(powershell)", "Shell(cmd)", "Shell(python)", "Shell(python3)", "WebFetch(*)", "Mcp(*:*)"];

/** Cursor's permissions for a brief round: it reads the copy and writes brief/ only; no shell, web or MCP server. */
export function adoptCursorBriefKit() {
  return { permissions: {
    allow: ["Read(**)", "Write(brief/**)"],
    deny: [...ADOPT_CURSOR_DENY, "Write(workspace/**)", "Write(survey.json)", "Write(adopt-input.md)", "Write(adopt-next.md)", "Write(.cursor/**)"],
  } };
}

/**
 * Cursor's permissions for the document rounds: the blueprint kit (payload devos/roles/cursor-blueprint/cli.json) with
 * no shell (its Shell(node), Shell(ls) and Shell(cat) go), no web page or MCP server, and no read of a secret file;
 * DEV_OS's CLAUDE.md is written where the adoption reads it, never over the project's own.
 */
export function adoptCursorDocKit(kit, ownClaude) {
  const allow = kit.permissions.allow.filter((rule) => !rule.startsWith("Shell(") && (!ownClaude || rule !== "Write(CLAUDE.md)"));
  const deny = kit.permissions.deny.filter((rule) => !ADOPT_CURSOR_DENY.includes(rule));
  return { ...kit, permissions: { ...kit.permissions,
    allow: [...allow, "Write(.devos/adopt/CLAUDE.md)"],
    deny: [...ADOPT_CURSOR_DENY, ...deny, ...SECRET_GLOBS.map((glob) => `Read(**/${glob})`), ...(ownClaude ? ["Write(CLAUDE.md)"] : [])],
  } };
}

/** The tool's arguments for a document round of an adoption (see above); Cursor's and Codex's are the blueprint's. */
export function adoptDocArgs(tool, model, round, session = "", follow = round > 1, settings = "", effort = "") {
  if (tool === "claude") return adoptClaudeArgs(model, "200", follow, settings, effort);
  if (tool === "gemini") return adoptGeminiArgs(model, settings);
  return blueprintArgs(tool, model, round, session, follow, effort);
}

/** The tool's arguments for a brief round: it reads and writes in the staging folder only, and runs no command. */
export function adoptArgs(tool, model, follow, session = "", settings = "", effort = "") {
  if (tool === "claude") return adoptClaudeArgs(model, "120", follow, settings, effort);
  if (tool === "cursor") {
    const args = ["--trust", "--force", "-p", "--output-format", "stream-json"];
    if (model !== "auto") args.splice(3, 0, "--model", model);
    if (follow) args.push(...(session ? ["--resume", session] : ["--continue"]));
    args.push(follow ? NEXT_POINTER : ADOPT_POINTER);
    return args;
  }
  if (tool === "codex") {
    const args = ["exec", "--model", model, "--sandbox", "workspace-write", "--json"];
    if (effort) args.splice(5, 0, "-c", `model_reasoning_effort=${effort}`);
    return args;
  }
  return adoptGeminiArgs(model, settings);
}

/** What the agent reads first: the prompt, then the catalogue's type and stack ids it must choose from. */
export function adoptInput(root = engineRoot()) {
  const prompt = readFileSync(path.join(root, "lib", "data", "adopt-prompt.md"), "utf8");
  const catalogue = loadCatalogue();
  return `${prompt}\n## Catalogue\n\n- Types: ${catalogue.types.map((type) => `\`${type.id}\``).join(", ")}.\n- Stacks: ${catalogue.stacks.map((stack) => `\`${stack.id}\``).join(", ")}.\n`;
}

/** What is wrong with the brief in `staging`/brief/: an empty list when it is complete. */
export function checkBrief(staging) {
  const problems = [];
  const md = readSmall(path.join(staging, "brief", "brief.md"));
  if (md === null) problems.push("brief/brief.md is missing");
  else {
    let from = 0;
    const text = `\n${md.replaceAll("\r\n", "\n")}`;
    for (const heading of BRIEF_HEADINGS) {
      const at = text.indexOf(`\n${heading}\n`, from);
      if (at < 0) {
        problems.push(`brief/brief.md has no heading "${heading}" after the ones before it`);
        break;
      }
      from = at + heading.length + 1;
    }
  }
  const raw = readSmall(path.join(staging, "brief", "brief.json"));
  let brief = null;
  try {
    brief = raw === null ? null : JSON.parse(raw);
  } catch {
    brief = null;
  }
  if (!brief || typeof brief !== "object" || Array.isArray(brief)) {
    problems.push("brief/brief.json is missing or is not one JSON object");
    return problems;
  }
  const catalogue = loadCatalogue();
  if (brief.schema !== BRIEF_SCHEMA) problems.push(`brief/brief.json schema must be "${BRIEF_SCHEMA}"`);
  if (typeof brief.name !== "string" || brief.name.trim() === "" || brief.name.length > 80) problems.push("brief/brief.json name must be the product's name (1 to 80 characters)");
  if (typeof brief.key !== "string" || !KEY_RE.test(brief.key)) problems.push("brief/brief.json key must match ^[A-Z][A-Z0-9-]{1,31}$");
  if (!STAGES.includes(brief.stage)) problems.push("brief/brief.json stage must be prototype, in-development or production");
  if (!catalogue.types.some((type) => type.id === brief.type)) problems.push("brief/brief.json type must be one of the catalogue's types");
  if (brief.stack !== "" && !catalogue.stacks.some((stack) => stack.id === brief.stack)) problems.push("brief/brief.json stack must be one of the catalogue's stacks, or \"\"");
  if (typeof brief.personal_data !== "boolean") problems.push("brief/brief.json personal_data must be true or false");
  if (!Array.isArray(brief.questions) || brief.questions.length > 10 || brief.questions.some((question) => typeof question !== "string")) {
    problems.push("brief/brief.json questions must be an array of at most 10 strings");
  }
  return problems;
}

function snapshot(folder, exec) {
  const head = exec("git", ["rev-parse", "HEAD"], folder);
  const status = exec("git", ["status", "--porcelain", "--untracked-files=all"], folder);
  return `${ok(head) ? head.stdout.trim() : ""}\n${ok(status) ? status.stdout : ""}`;
}

function showBrief(staging) {
  const text = String(readSmall(path.join(staging, "brief", "brief.md")) ?? "").replaceAll("\r\n", "\n").trimEnd();
  const shown = text.split("\n");
  console.log("Brief:");
  console.log(shown.slice(0, 200).join("\n"));
  if (shown.length > 200) console.log(`… the whole brief is in ${path.join(staging, "brief", "brief.md")}`);
}

/**
 * `devos adopt [folder]`: the survey, then the brief by the developer's AI tool in the staging folder, then the
 * developer's yes (kept), a change (another round), or an empty line (stopped). Nothing in the project changes.
 */
export async function adoptBrief(folder, { agent: option = "", effort = "", read = lineReader(process.stdin), exec = hubExec, detected = null, moveAside = false, plan: planOption = "" } = {}) {
  const top = gitTop(folder, exec);
  if (top.error) {
    console.log(top.error);
    return 1;
  }
  const survey = surveyProject(folder, { exec });
  const blocks = survey.ready ? adoptBlocks(folder, survey, engineRoot(), exec) : null;
  console.log(surveyLines(survey, blocks).join("\n"));
  if (!survey.ready || blocks.stops.length > 0) return 1;
  // E78: the files with DEV_OS's names go aside on the adopt branch, after a yes (or --move-aside); a no changes nothing.
  let aside = [];
  if (blocks.moves.length > 0) {
    const yes = moveAside || await askAside(read, survey, blocks.moves);
    if (yes === null) return 1;
    if (!yes) {
      const one = blocks.moves.length === 1;
      console.log(`devos: nothing in ${folder} changed. When you are ready, devos adopt --move-aside ${folder} moves ${one ? "it" : "them"} aside on ${ADOPT_BRANCH} for you; or move ${one ? "it" : "them"} yourself, commit, then run devos adopt ${folder}.`);
      return 0;
    }
    aside = blocks.moves;
    console.log(`devos: ${aside.length === 1 ? "it goes" : `these ${aside.length} go`} aside on ${ADOPT_BRANCH} when DEV_OS is added, in a commit of ${aside.length === 1 ? "its" : "their"} own; ${keptLine(aside, survey.repository.slug)}`);
  }
  if (survey.devos.kind === "handover") {
    if (planOption) console.log(KEEPS_PLAN);
    return handoverBrief(folder, survey, { option, read, exec, detected, aside });
  }
  // E88 (PR-111): what DEV_OS plans, before any AI tool runs or anything is written. An older copy keeps its own.
  let plan = "";
  if (survey.devos.kind === "copy") {
    if (planOption) console.log(KEEPS_PLAN);
  } else {
    onStep(read, "brief");
    plan = await askPlan(read, { production: survey.stage?.value === "production", why: `the survey: ${(survey.stage?.reasons ?? []).join("; ")}`, plan: planOption });
    if (!plan) {
      console.log(`devos: nothing in ${folder} changed`);
      return 1;
    }
  }
  const agents = detected ?? detectAgents();
  onStep(read, "brief");
  const agent = await chooseAgent(option, agents, { effort, read });
  if (agent.error) {
    console.log(agent.error);
    return 1;
  }
  const unsafe = adoptAgentStop(agent, agents, trackedFiles(folder, exec));
  if (unsafe) {
    console.log(unsafe);
    return 1;
  }
  const staging = stagingFolder(survey.repository.slug);
  resetStaging(staging);
  mkdirSync(path.join(staging, "brief"), { recursive: true });
  const copied = copyTracked(folder, path.join(staging, "workspace"), exec);
  if (copied.error) {
    console.log(copied.error);
    return 1;
  }
  // The agent gets the facts, not where the project is on this computer.
  const facts = { ...survey };
  delete facts.folder;
  writeFileSync(path.join(staging, "survey.json"), `${JSON.stringify(facts, null, 2)}\n`);
  const input = adoptInput();
  writeFileSync(path.join(staging, "adopt-input.md"), input);
  if (agent.tool === "cursor") {
    mkdirSync(path.join(staging, ".cursor"), { recursive: true });
    writeFileSync(path.join(staging, ".cursor", "cli.json"), `${JSON.stringify(adoptCursorBriefKit(), null, 2)}\n`);
  }
  const settings = writeAdoptFence(agent.tool, staging);
  const heldBack = copied.held > 0 ? ` (${copied.held} held back: environment files, keys and credentials)` : "";
  console.log(`devos: ${toolCommand(agent.tool)} · ${agent.model} writes the brief in ${staging}, from a copy of ${copied.files} tracked file${copied.files === 1 ? "" : "s"}${heldBack}; your project is not touched`);
  const before = snapshot(folder, exec);
  const command = toolCommand(agent.tool);
  uiAt("brief", { tool: agent.tool, model: agent.model, files: copied.files });
  let session = "";
  let next = { kind: "brief", text: input };
  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    clearRoundConfig(staging);
    const result = await runToolRound(command, adoptArgs(agent.tool, agent.model, round > 1, session, settings, agent.effort), {
      cwd: staging,
      input: agent.tool === "cursor" ? null : next.text,
      folder: staging,
      label: `adoption brief on ${agent.tool} · ${agent.model}${round > 1 ? ` · round ${round}` : ""}`,
      env: blueprintEnv(agent.tool, process.env),
      stream: STREAMING.has(agent.tool),
    });
    if (snapshot(folder, exec) !== before) {
      console.log(`devos: ${folder} changed while the brief was written; the brief is not kept. Look at git status there.`);
      return 1;
    }
    if (result?.session) session = result.session;
    if (!result || result.error || (result.status !== 0 && !result.timedOut && !result.idle)) {
      console.log(`devos: ${command} stopped with an error${result?.stderr ? `: ${String(result.stderr).trim().split("\n").slice(-1)[0]}` : ""}; the brief is not kept`);
      return 1;
    }
    const said = agentText(result.stdout, result.final);
    if (said) console.log(said);
    const problems = checkBrief(staging);
    if (problems.length > 0) {
      console.log(`devos: the brief after round ${round} is not complete:`);
      for (const problem of problems) console.log(`- ${problem}`);
      next = { kind: "repair", text: `These checks of your brief failed:\n${problems.map((problem) => `- ${problem}`).join("\n")}\n\nFix only those, in brief/, keeping every rule of adopt-input.md.` };
      if (agent.tool === "cursor") writeFileSync(path.join(staging, "adopt-next.md"), `${next.text}\n`);
      continue;
    }
    showBrief(staging);
    onStep(read, "brief");
    showOnPage(read, { form: "brief", brief: briefForPage(staging), round, changes: true });
    process.stdout.write("Type yes to keep this brief, or write what to change (an empty line stops): ");
    const answer = await read();
    if (answer === null) {
      console.log("devos: input ended; the brief is not kept");
      return 1;
    }
    const reply = answer.trim();
    if (reply === "") {
      console.log(`devos: stopped; nothing in ${folder} changed, and the brief is not kept`);
      return 0;
    }
    if (reply.toLowerCase() === "yes") return keepBrief(folder, survey, staging, { option, effort, chosen: agent, read, exec, detected, aside, plan });
    uiAt("brief", { tool: agent.tool, model: agent.model, files: copied.files, round: round + 1 });
    next = { kind: "changes", text: `The developer asks for these changes to the brief:\n${reply}\n\nApply them to brief/brief.md and brief/brief.json, keeping every rule of adopt-input.md.` };
    if (agent.tool === "cursor") writeFileSync(path.join(staging, "adopt-next.md"), `${next.text}\n`);
  }
  console.log(`devos: no brief kept after ${MAX_ROUNDS} rounds; the last one is in ${path.join(staging, "brief")}`);
  return 1;
}

/**
 * E80: what happens to the checkout: nothing, or the untracked files leave it for the staging folder once DEV_OS is
 * committed on the adopt branch, so the pull of DEV_OS's merge cannot overwrite them.
 */
function keptLine(moves, slug) {
  const loose = moves.filter((move) => move.untracked);
  if (loose.length === 0) return "your checkout stays as it is";
  const one = loose.length === 1;
  return `your checkout stays as it is, except that ${one ? "the file" : `the ${loose.length} files`} git does not track (${loose.map((move) => move.from).join(", ")}) ${one ? "leaves" : "leave"} it once DEV_OS is committed on ${ADOPT_BRANCH}, for ${keptAsideFolder(slug)}, so the pull of DEV_OS's merge cannot overwrite ${one ? "it" : "them"}`;
}

/**
 * E78: the files with DEV_OS's names, the plan for each, and the developer's yes to moving them aside on the adopt
 * branch: true, false, or null when the input ended.
 */
async function askAside(read, survey, moves) {
  const one = moves.length === 1;
  const carry = survey.devos.kind === "handover"
    ? "DEV_OS's own files take their places."
    : "The AI tool that writes DEV_OS's documents reads them and carries over every decision, term and convention that still holds.";
  const kept = keptLine(moves, survey.repository.slug);
  console.log("");
  console.log(`devos: ${one ? "this file" : `these ${moves.length} files`} of yours ${one ? "has a name" : "have names"} of DEV_OS's. DEV_OS can move ${one ? "it" : "them"} aside, on the branch ${ADOPT_BRANCH} only, so nothing is lost:`);
  for (const line of moveLines(moves)) console.log(`  ${line}`);
  console.log(`devos: ${carry} The pull request lists each move, and ${kept}.`);
  onStep(read, "adopt");
  showOnPage(read, {
    form: "confirm",
    title: one ? "Move this file aside?" : `Move these ${moves.length} files aside?`,
    text: [
      `${one ? "It has a name" : "They have names"} of DEV_OS's. DEV_OS moves ${one ? "it" : "them"} to \`${ASIDE}/\` on its branch ${ADOPT_BRANCH} only, so nothing is lost:`,
      ...moves.map((move) => `\`${move.from}\` → \`${move.to}\`${moveNote(move, "DEV_OS")}`),
      `${carry} The pull request lists each move, and ${kept}.`,
    ],
    yes: "yes", no: "no", yesLabel: one ? "Move it aside and continue" : "Move them aside and continue", noLabel: one ? "I'll move it myself" : "I'll move them myself",
  });
  process.stdout.write(`Move ${one ? "it" : "them"} aside on ${ADOPT_BRANCH}? (yes/no) [yes]: `);
  const answer = await read();
  if (answer === null) {
    console.log(`devos: input ended; nothing in ${survey.folder} changed`);
    return null;
  }
  return ["", "yes", "y"].includes(answer.trim().toLowerCase());
}

/**
 * E88 (PR-111): what DEV_OS plans in a project it adopts. `request-only`: T01, which makes DEV_OS's checks run on the
 * code as it is, and after it each task comes from the developer's change request. `open`: T01, then a task for
 * each open item of the brief. A project DEV_OS handed over, or an older copy, keeps its own plan.
 */
export const ADOPT_PLANS = ["request-only", "open"];
export const PLAN_LABELS = Object.freeze({
  "request-only": "Only what you ask for — DEV_OS plans T01, which makes its checks run on the code as it is; after T01, each task comes from your change request",
  open: "The project's open plan — T01, then a task for each open item of the brief",
});
const PLAN_NOTE = "Only what you ask for suits a project that goes on by your own requests, and any project in production: the brief's open work is listed in docs/SCOPE.md, not planned, so a change request can name it. The open plan suits a project whose brief lists the work still to build. Either way, a change request (the Dev OS change request form) adds tasks later.";
const KEEPS_PLAN = "devos: this project keeps its own plan in docs/PHASES.md; --plan is not used";
const REQUEST_ONLY = "DEV_OS plans only what you ask for: T01, which makes its checks run on the code as it is; after T01, each task comes from your change request (the Dev OS change request form)";

/**
 * E88 (PR-111): what DEV_OS plans, asked before any AI tool runs, with request-only preselected. A project in
 * production gets request-only with no question, and the run says so; `plan` (--plan) answers the question. The
 * plan, or null when the input ended, or undefined when no answer was valid.
 */
export async function askPlan(read, { production = false, why = "", plan = "" } = {}) {
  if (production) {
    console.log(`devos: in production (${why}), so ${REQUEST_ONLY}${plan === "open" ? "; the open plan is not used" : ""}`);
    return "request-only";
  }
  if (ADOPT_PLANS.includes(plan)) return plan;
  return select(read, process.stdout, {
    title: "What DEV_OS plans",
    options: ADOPT_PLANS.map((value) => ({ value, label: PLAN_LABELS[value] })),
    defaultIndex: 0,
    note: PLAN_NOTE,
  });
}

/** The developer's yes to a brief: it is kept for this commit, and DEV_OS goes on the branch now or later. */
const GIVEN_SCHEMA = "devos-adopt-given/1";

/** E81: the answers a stopped try gave, one line each, and the developer's yes to giving them again (null: input ended). */
async function askGiven(read, given) {
  const agent = (item) => `${item.tool} · ${item.model}`;
  const lines = [`The contract (version ${given.contract}): accepted`, `Control Tower link: ${given.link ? "yes" : "no"}`];
  const chosen = given.agents?.agents;
  if (chosen) {
    const reviewer = chosen.reviewer ?? {};
    lines.push(`Reviewer: ${agent(reviewer)}${reviewer.effort ? `, effort ${reviewer.effort} (${reviewer.gate_effort} on a gate)` : ""}`);
    lines.push(`Light reviews: ${chosen.reviewer_light ? `${agent(chosen.reviewer_light)}${chosen.reviewer_light.effort ? `, effort ${chosen.reviewer_light.effort}` : ""}` : `the reviewer${reviewer.light_effort ? `, effort ${reviewer.light_effort}` : ""}`}`);
    lines.push(`Builders: ${(chosen.pool ?? []).map((item) => `${agent(item)}${item.effort ? ` (${item.effort})` : ""}${item.default ? " (default)" : ""}`).join(", ")}`);
    if (chosen.fallback_builder) lines.push(`Fallback builder: ${chosen.fallback_builder}`);
    lines.push(`Who picks the builder: ${chosen.policy}; raise the reviewer's effort on a retry: ${chosen.raise_on_retry ? "yes" : "no"}`);
  }
  lines.push(`Deploy: ${given.deploy}`);
  console.log("devos: your answers from the last try:");
  for (const line of lines) console.log(`  ${line}`);
  onStep(read, "contract");
  showOnPage(read, { form: "confirm", title: "Use your answers from the last try?", text: lines, yes: "yes", no: "no", yesLabel: "Use them", noLabel: "Answer again" });
  process.stdout.write("Use them again? (yes/no) [yes]: ");
  const reply = await read();
  if (reply === null) return null;
  return ["", "yes", "y"].includes(reply.trim().toLowerCase());
}

async function keepBrief(folder, survey, staging, { option, effort = "", chosen = null, read, exec, detected, aside = [], plan = "" }) {
  const head = exec("git", ["rev-parse", "HEAD"], folder);
  writeFileSync(path.join(staging, "brief", "confirmed.json"), `${JSON.stringify({
    schema: "devos-brief-confirmed/1",
    engine: engineVersion(engineRoot()),
    repository: survey.repository.slug,
    head: ok(head) ? head.stdout.trim() : "",
    confirmed_at: new Date().toISOString(),
    // E78: the files the developer said yes to moving aside; --install moves exactly these.
    ...(aside.length > 0 ? { aside } : {}),
    // E88 (PR-111): what DEV_OS plans; --install and a try again after a stop use it.
    ...(plan ? { plan } : {}),
  }, null, 2)}\n`);
  console.log(`devos: brief kept in ${path.join(staging, "brief")}`);
  onStep(read, "brief");
  showOnPage(read, {
    form: "confirm",
    title: `Add DEV_OS to ${survey.repository.slug} now?`,
    text: [`DEV_OS goes on a new branch, ${ADOPT_BRANCH}, in a copy beside your checkout: your checkout stays as it is. Next come the contract, the Control Tower link and the cycle's agents; nothing reaches GitHub until you say yes at the end.`, `Later instead: run devos adopt --install ${folder}. The brief is kept for this commit.`],
    yes: "yes", no: "no", yesLabel: "Add DEV_OS now", noLabel: "Later",
  });
  process.stdout.write(`Add DEV_OS to ${survey.repository.slug} now, on a new branch ${ADOPT_BRANCH}? Your checkout stays as it is. (yes/no) [yes]: `);
  const now = await read();
  if (now === null || !["", "yes"].includes(now.trim().toLowerCase())) {
    console.log(`devos: nothing in ${folder} changed; add DEV_OS from this brief with devos adopt --install ${folder}`);
    return 0;
  }
  // E79: the agent and effort chosen for the brief write the documents too: nothing is asked twice.
  return adoptInstall(folder, { agent: option, effort, chosen, read, exec, detected, survey });
}

// A line of the developer's own text inside a brief section: never a heading of the brief.
const briefLine = (text) => String(text ?? "").replaceAll("\r\n", "\n").trim().replace(/^#+[ \t]*/gm, "");

/**
 * E58b (PR-84): the brief of a handed-over project, from its own plan: `devos/answers.json`, `devos/project.json`
 * (the key), `docs/PHASES.md` (what is built and what is open) and the survey. No AI tool reads the project.
 */
export function handoverBriefText(folder, survey) {
  const answers = readJson(path.join(folder, "devos", "answers.json")) ?? {};
  const project = readJson(path.join(folder, "devos", "project.json")) ?? {};
  const tasks = handoverTasks(folder);
  const rows = tasks.rows ?? [];
  const catalogue = loadCatalogue();
  const type = catalogue.types.find((entry) => entry.id === answers.type);
  const stack = catalogue.stacks.find((entry) => entry.id === answers.stack);
  const key = KEY_RE.test(String(project.project ?? "")) ? project.project : String(answers.key ?? "");
  const stage = survey.stage?.value === "production" ? "production" : "in-development";
  const protection = existsSync(path.join(folder, "docs", "PROTECTION_MODEL.md"));
  const signIn = typeof answers.sign_in === "string" && answers.sign_in !== "none" ? answers.sign_in : "";
  const personal = answers.stores_data === true || signIn !== "" || protection;
  const modules = Object.entries(answers.modules ?? {}).filter(([, provider]) => typeof provider === "string" && provider !== "none").map(([module, provider]) => `${module} ${provider}`);
  const handover = survey.devos.handover ?? { engine: "", on: "" };
  const built = rows.filter((row) => row.done);
  const open = rows.filter((row) => !row.done);
  const listed = (list) => [...list.slice(0, 20).map((row) => `- ${row.task} — ${briefLine(row.name)}`), ...(list.length > 20 ? [`- and ${list.length - 20} more`] : [])];
  const md = [
    "## What it is",
    "",
    briefLine(answers.brief) || briefLine(answers.name),
    "",
    `For: ${briefLine(answers.users) || "not said"}. The plan is in \`docs/\`, from \`docs/PRODUCT_BRIEF.md\`.`,
    "",
    "## Stage",
    "",
    `${stage}: DEV_OS wrote the plan and handed the project over (engine ${handover.engine || "unknown"}${handover.on ? `, on ${handover.on}` : ""}); ${built.length} of ${rows.length} task${rows.length === 1 ? "" : "s"} in \`docs/PHASES.md\` ${built.length === 1 ? "is" : "are"} ticked as built. The survey: ${(survey.stage?.reasons ?? []).join("; ")}.`,
    "",
    "## How it is built",
    "",
    `${type?.label ?? answers.type} on ${stack?.label ?? (answers.stack || "no catalogue stack")}; modules: ${modules.length > 0 ? modules.join(", ") : "none"}. Since the handover it is built outside DEV_OS; \`devos/project.json\` keeps the cycle's agents chosen at setup.`,
    "",
    "## What is done",
    "",
    ...(built.length > 0 ? listed(built) : ["No task is ticked as built yet."]),
    "",
    "## What is open",
    "",
    ...(open.length > 0 ? [...listed(open), "", `The cycle resumes from ${tasks.resume}, with its fence \`docs/fences/${tasks.resume}.md\`.`] : ["Every task is ticked as built; a change request plans the next."]),
    "",
    "## Risks",
    "",
    ...(tasks.accept?.length > 0
      ? [`${tasks.accept.map((row) => row.task).join(", ")} ${tasks.accept.length === 1 ? "was" : "were"} built outside DEV_OS and ${tasks.accept.length === 1 ? "is" : "are"} accepted without its review (PR-84): you confirm ${tasks.accept.length === 1 ? "it, and it gets" : "them, and each gets"} \`docs/reviews/<task>-a0.md\`.`, ""]
      : []),
    "The code written since the handover is recorded once in the baseline: only new or changed code must pass DEV_OS's checks.",
    "",
    "## Personal data",
    "",
    personal
      ? `Yes, as planned: ${[answers.stores_data === true ? `it stores data (database ${answers.modules?.database})` : "", signIn ? `people sign in (${signIn})` : "", protection ? "`docs/PROTECTION_MODEL.md` plans how it is kept" : ""].filter(Boolean).join("; ")}.`
      : "None planned: no database and no sign-in in `devos/answers.json`.",
    "",
    "## What DEV_OS will add",
    "",
    `DEV_OS's scripts, guards, workflows and agent settings, on a new branch \`${ADOPT_BRANCH}\` with a pull request you merge, never straight onto main. \`docs/method/\` becomes the engine's, with your PR-01; \`CLAUDE.md\` holds the reviewer's rules; \`SETUP.md\` lists the settings the cycle needs; and a baseline records the checks' findings on the code as it is.`,
    "",
    "## Questions for you",
    "",
    "none",
    "",
  ].join("\n");
  const brief = {
    schema: BRIEF_SCHEMA,
    name: String(answers.name ?? ""),
    key,
    stage,
    type: String(answers.type ?? ""),
    stack: typeof answers.stack === "string" ? answers.stack : "",
    personal_data: personal,
    questions: [],
  };
  return { brief, md };
}

/** E58b: `devos adopt` on a handed-over project: the brief from its plan, shown for the developer's yes. */
async function handoverBrief(folder, survey, { option, read, exec, detected, aside = [] }) {
  const staging = stagingFolder(survey.repository.slug);
  resetStaging(staging);
  mkdirSync(path.join(staging, "brief"), { recursive: true });
  const { brief, md } = handoverBriefText(folder, survey);
  writeFileSync(path.join(staging, "brief", "brief.json"), `${JSON.stringify(brief, null, 2)}\n`);
  writeFileSync(path.join(staging, "brief", "brief.md"), md);
  const facts = { ...survey };
  delete facts.folder;
  writeFileSync(path.join(staging, "survey.json"), `${JSON.stringify(facts, null, 2)}\n`);
  const problems = checkBrief(staging);
  if (problems.length > 0) {
    console.log("devos: the plan does not make a brief DEV_OS can use:");
    for (const problem of problems) console.log(`- ${problem.replace("brief/brief.json", "the brief")}`);
    console.log("devos: fix devos/answers.json or devos/project.json, commit, then run devos adopt again; nothing was changed");
    return 1;
  }
  console.log(`devos: DEV_OS handed this project over; its brief comes from its own plan, with no AI tool`);
  showBrief(staging);
  onStep(read, "brief");
  showOnPage(read, { form: "brief", brief: briefForPage(staging), round: 1, changes: false });
  process.stdout.write("Type yes to keep this brief (anything else stops): ");
  const answer = await read();
  if (answer === null) {
    console.log("devos: input ended; the brief is not kept");
    return 1;
  }
  if (answer.trim().toLowerCase() !== "yes") {
    console.log(`devos: stopped; nothing in ${folder} changed. The brief comes from your plan: change it in docs/ or devos/answers.json, commit, then run devos adopt again`);
    return 0;
  }
  return keepBrief(folder, survey, staging, { option, read, exec, detected, aside });
}

// E39: the guided page's questions. Without DEVOS_UI the reader is the terminal's, unchanged.
function uiLine(tag, payload) {
  if (process.env.DEVOS_UI !== "1") return;
  process.stdout.write("\n");
  console.log(`${tag} ${JSON.stringify(payload)}`);
}

function uiStep(payload) {
  uiLine("::devos-step", payload);
}

function uiAsk(payload) {
  uiLine("::devos-ask", payload);
}

/** E71: where the adoption is, for the page's steps: `at` names the step; the rest is what that step shows. */
function uiAt(at, more = {}) {
  uiStep({ step: "adopt", at, ...more });
}

/** E71: the reader's step, kept for each question until the next is named. */
function onStep(read, step) {
  if (typeof read === "function") read.step = step;
}

/** The brief as the page shows it: brief.md, at most 40 000 characters. */
function briefForPage(staging) {
  const text = String(readSmall(path.join(staging, "brief", "brief.md")) ?? "").replaceAll("\r\n", "\n").trimEnd();
  return text.length > 40000 ? `${text.slice(0, 40000)}\n…` : text;
}

/** The reader the page answers. A key is read from `.raw`, so a key never sends a line marker. */
export function uiReader(read) {
  if (process.env.DEVOS_UI !== "1") return read;
  read.isTTY = false;
  read.interactive = true;
  // E71: a question carries the form the page draws (set just before, once) and the step it belongs to (kept until
  // the next step is named). The answer is still one line, so the server's check of it is unchanged.
  const wrapped = async () => {
    const form = wrapped.next && typeof wrapped.next === "object" ? wrapped.next : {};
    wrapped.next = null;
    uiAsk({ ...form, kind: "line", ...(wrapped.step ? { step: wrapped.step } : {}) });
    return await read();
  };
  wrapped.drain = read.drain;
  wrapped.pause = read.pause;
  wrapped.resume = read.resume;
  wrapped.isTTY = read.isTTY;
  wrapped.interactive = read.interactive;
  wrapped.raw = read;
  return wrapped;
}

export async function adoptCommand(args) {
  if (args[0] === "--check") {
    const json = args.includes("--json");
    const rest = args.filter((arg) => arg !== "--json");
    if (rest.length > 2 || rest.slice(1).some((arg) => arg.startsWith("-"))) {
      console.log(USAGE);
      return 2;
    }
    const folder = path.resolve(rest[1] ?? process.cwd());
    const top = gitTop(folder);
    if (top.error) {
      console.log(top.error);
      return 1;
    }
    const survey = surveyProject(folder);
    if (json) {
      process.stdout.write(`${JSON.stringify(survey, null, 2)}\n`);
      return survey.ready ? 0 : 1;
    }
    // E78: the check says what stops the adoption, and what devos would move aside, as devos adopt will.
    const blocks = survey.ready ? adoptBlocks(folder, survey) : null;
    console.log(surveyLines(survey, blocks).join("\n"));
    return survey.ready && blocks.stops.length === 0 ? 0 : 1;
  }
  let agent = "";
  let effort = "";
  let plan = "";
  const install = args.includes("--install");
  const publish = args.includes("--publish");
  const moveAside = args.includes("--move-aside");
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--agent" && args[i + 1]) {
      agent = args[i + 1];
      i += 1;
    } else if (args[i] === "--effort" && args[i + 1]) {
      effort = args[i + 1];
      i += 1;
    } else if (args[i] === "--plan") {
      // E88 (PR-111): request-only or open, or the usage.
      plan = ADOPT_PLANS.includes(args[i + 1]) ? args[i + 1] : "-";
      i += 1;
    } else if (!["--install", "--publish", "--move-aside"].includes(args[i])) rest.push(args[i]);
  }
  if (rest.length > 1 || rest.some((arg) => arg.startsWith("-")) || (install && publish) || (publish && moveAside) || plan === "-" || (publish && plan)) {
    console.log(USAGE);
    uiStep({ step: "done", code: 2 });
    return 2;
  }
  const folder = path.resolve(rest[0] ?? process.cwd());
  const read = uiReader(lineReader(process.stdin));
  const code = publish
    ? await adoptPublishCommand(folder, { read })
    : await (install ? adoptInstall(folder, { agent, effort, read, moveAside, plan }) : adoptBrief(folder, { agent, effort, read, moveAside, plan }));
  uiStep({ step: "done", code });
  return code;
}

// ---------- E36a: DEV_OS's files beside the project's own ----------

// Files whose lines are merged: the project's lines stay, and DEV_OS's missing lines are added at the end.
export const MERGED_FILES = [".gitignore", ".gitattributes"];
// The lines of the engine's .gitignore before the toolchain (PR-73). Adopting merges these, never the rest.
export const ADOPT_IGNORE = [".devos/", ".cursor/mcp.json", "supabase/.temp/", "supabase/.branches/", ".firebase/", "firebase-debug*.log", "firestore-debug*.log", "ui-debug*.log", ...SECRET_GLOBS, ...SECRET_EXAMPLES.map((name) => `!${name}`)];
// An engine file placed beside the project's own (the owner's answer of 2026-10-31: keep the project's CI and add
// DEV_OS's). Its lock entry keeps `at`, so upgrades read and write it there (lib/upgrade.mjs).
export const PLACED_BESIDE = { ".github/workflows/ci.yml": ".github/workflows/devos-ci.yml" };
export const AGENT_START = "<!-- devos:start · DEV_OS's rules, kept by devos adopt; your own text stays above -->";
export const AGENT_END = "<!-- devos:end -->";

/** The project's file with DEV_OS's missing lines added under one comment; unchanged when none is missing. */
export function mergeLines(existing, engineText) {
  const have = new Set(existing.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
  const add = [...new Set(engineText.split(/\r?\n/).map((line) => line.trimEnd()).filter((line) => line.trim() !== "" && !line.trim().startsWith("#") && !have.has(line.trim())))];
  if (add.length === 0) return existing;
  const base = existing === "" || existing.endsWith("\n") ? existing : `${existing}\n`;
  return `${base}${base === "" ? "" : "\n"}# DEV_OS (added by devos adopt)\n${add.join("\n")}\n`;
}

/** The project's CLAUDE.md or AGENTS.md with DEV_OS's rules in a marked section after its own text. */
export function mergeAgentFile(existing, devosText) {
  const section = `${AGENT_START}\n${devosText.trimEnd()}\n${AGENT_END}\n`;
  const start = existing.indexOf("<!-- devos:start");
  const end = existing.indexOf(AGENT_END);
  if (start >= 0 && end > start) {
    const after = existing.slice(end + AGENT_END.length).replace(/^\r?\n/, "");
    return `${existing.slice(0, start)}${section}${after}`;
  }
  const own = existing.trimEnd();
  return own === "" ? section : `${own}\n\n${section}`;
}

/**
 * Writes DEV_OS's engine files and templates into an existing project, beside its own files:
 * - a file that does not exist is written, and an identical one is kept;
 * - `.gitignore` and `.gitattributes` are merged;
 * - a CI workflow of the project's own stays, DEV_OS's goes to devos-ci.yml, and a project workflow also named `ci`
 *   is renamed `ci (project)` (its `name:` line only);
 * - any other engine file that exists and differs is refused, and then nothing is written.
 * Then the lock and devos.config.json. { code, written, kept, merged, placed, renamed, held, paths } or
 * { code: 1, refused }; `paths` are the files it wrote.
 * `hold` names engine files written later by the caller (their bytes come back in `held`), as `devos init` holds
 * the agents' permission files while the blueprint runs (E36b). `check` only returns { code, refused } and writes
 * nothing (E36b). `handover` (E58b, PR-84): a project DEV_OS handed over keeps the settings written at setup (the
 * templates), and its docs/method/ becomes the engine's again, with its own PR-01.
 */
export function placeEngineFiles(folder, key, root = engineRoot(), { hold = [], check = false, copy = false, handover = false } = {}) {
  const holding = new Set(hold);
  const items = [];
  for (const entry of readManifest(root).files) {
    const bytes = normalizeLf(readFileSync(path.join(root, "payload", "files", ...entry.stored.split("/"))));
    items.push({ path: entry.path, bytes, sha256: entry.sha256, template: false });
  }
  for (const write of templateWrites(root, key)) items.push({ path: write.path, bytes: write.bytes, sha256: sha256Hex(write.bytes), template: true });
  const plan = [];
  const refused = [];
  for (const item of items) {
    const at = path.join(folder, ...item.path.split("/"));
    let have = null;
    try {
      have = hashFile(at);
    } catch {
      have = "";
    }
    // E41 (PR-73): .gitignore is merged from DEV_OS's own lines only, whether or not the project has one. It is never
    // written whole, so the project's toolchain lines stay the project's.
    if (item.path === ".gitignore") {
      plan.push({ ...item, action: "merge" });
      continue;
    }
    // E38: when an older copy has DEV_OS's CI beside its own place, that is where the engine's goes, with or without a
    // ci.yml.
    const besideOf = copy && PLACED_BESIDE[item.path];
    if (besideOf && hashFile(path.join(folder, ...besideOf.split("/"))) !== null) plan.push({ ...item, action: "place", at: besideOf });
    else if (have === null) plan.push({ ...item, action: "write" });
    else if (have === item.sha256) plan.push({ ...item, action: "keep" });
    else if (MERGED_FILES.includes(item.path)) plan.push({ ...item, action: "merge" });
    // E38: in an older copy, a file of a template's name is the copy's own, and every other engine file it has becomes
    // the engine's, in its place (its CI too: it was DEV_OS's).
    else if (copy && item.template) plan.push({ ...item, action: "keep" });
    else if (copy) plan.push({ ...item, action: "replace" });
    else if (handover && item.template) plan.push({ ...item, action: "keep" });
    else if (handover && item.path.startsWith("docs/method/")) plan.push({ ...item, action: "replace" });
    else if (PLACED_BESIDE[item.path]) {
      const beside = PLACED_BESIDE[item.path];
      const there = hashFile(path.join(folder, ...beside.split("/")));
      if (there !== null && there !== item.sha256) refused.push(beside);
      else plan.push({ ...item, action: "place", at: beside });
    } else refused.push(item.path);
  }
  if (check || refused.length > 0) return { code: refused.length > 0 ? 1 : 0, refused: refused.sort(compareText) };
  const leftovers = copy ? copyLeftovers(folder, new Set([...items.map((item) => item.path), ...Object.values(PLACED_BESIDE)])) : [];
  if (leftovers === null) return { code: 1, error: "git could not list the copy's files" };
  const done = { written: 0, kept: 0, replaced: [], removed: leftovers, merged: [], placed: [], renamed: false, held: {}, paths: [], precedentsKept: false };
  for (const item of plan) {
    if (item.action === "keep") {
      done.kept += 1;
      continue;
    }
    if ((item.action === "write" || item.action === "replace") && holding.has(item.path)) {
      done.held[item.path] = item.bytes;
      if (item.action === "replace") done.replaced.push(item.path);
      continue;
    }
    const target = path.join(folder, ...(item.at ?? item.path).split("/"));
    mkdirSync(path.dirname(target), { recursive: true });
    done.paths.push(item.at ?? item.path);
    if (item.action === "replace" && item.path === PRECEDENTS) {
      // The copy's precedents stay beside the engine's, and its PR-01 stays in place; written as plain files only.
      // A handed-over project's are the engine's of its time, so they stay beside only with a ruling of its own.
      const own = readFileSync(plainFile(folder, PRECEDENTS), "utf8").replaceAll("\r\n", "\n");
      if (!handover || ownRulings(item.bytes.toString("utf8"), own).length > 0) {
        writePlain(folder, COPY_PRECEDENTS, own);
        done.paths.push(COPY_PRECEDENTS);
        done.precedentsKept = true;
      }
      writePlain(folder, PRECEDENTS, copyPrecedents(item.bytes.toString("utf8"), own));
      done.replaced.push(item.path);
      continue;
    }
    if (item.action === "merge") {
      const engineText = item.path === ".gitignore" ? ADOPT_IGNORE.join("\n") : item.bytes.toString("utf8");
      const existing = existsSync(target) ? readFileSync(target, "utf8") : "";
      writeFileSync(target, mergeLines(existing, engineText));
      done.merged.push(item.path);
    } else {
      writeFileSync(target, item.bytes);
      if (item.action === "place") done.placed.push(item.at);
      else if (item.action === "replace") done.replaced.push(item.path);
      else done.written += 1;
    }
    if (item.action === "place" && hashFile(path.join(folder, ...item.path.split("/"))) !== null) {
      const own = path.join(folder, ...item.path.split("/"));
      const text = readFileSync(own, "utf8");
      const renamed = text.replace(/^name:[ \t]*["']?ci["']?[ \t]*(\r?\n)/m, "name: ci (project)$1");
      if (renamed !== text) {
        writeFileSync(own, renamed);
        done.renamed = true;
      }
    }
  }
  for (const file of leftovers) rmSync(path.join(folder, ...file.split("/")), { force: true });
  const engineFiles = plan.filter((item) => !item.template).map((item) => (item.at ? { path: item.path, sha256: item.sha256, at: item.at } : { path: item.path, sha256: item.sha256 }));
  writeLock(folder, engineVersion(root), engineFiles);
  const config = spawnSync(process.execPath, ["scripts/devos/config.mjs", "--write"], { cwd: folder, encoding: "utf8", windowsHide: true });
  if (config.status !== 0) return { code: 1, error: `${config.stdout ?? ""}${config.stderr ?? ""}`.trim() };
  return { code: 0, ...done };
}

// ---------- E38: an older copy of DEV_OS ----------

// The folders that are DEV_OS's own method in an older copy. A file there that the engine no longer ships is removed,
// so no old script or workflow runs beside the engine's.
const COPY_METHOD = [/^scripts\/devos\//, /^scripts\/guards\//, /^\.github\/workflows\/devos-[^/]+\.ya?ml$/, /^devos\/(prompts|roles|ci|schemas|skills)\//];
const PRECEDENTS = "docs/method/PRECEDENTS.md";
// The copy's own precedents, kept beside the engine's for the rulings of its own.
export const COPY_PRECEDENTS = "docs/method/before-adopt/PRECEDENTS.md";

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
// A path as it may be shown: no control characters, which a terminal or a renderer would act on.
const printable = (text) => String(text).replace(/[\u0000-\u001f\u007f]+/g, "?");
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const kindOf = (value) => (value === null ? "null" : Array.isArray(value) ? "a list" : isPlainObject(value) ? "an object" : `a ${typeof value}`);

/**
 * The smallest devos/project.json that, merged with the engine's defaults by scripts/devos/config.mjs, keeps an older
 * copy's devos.config.json: a value the defaults lack, or a different scalar, is kept as the copy has it; an object is
 * compared key by key; an array keeps the defaults' items and adds the copy's own (`<key>_extra`), so nothing the engine
 * added is lost; `$` comments are left out. Nothing may take away a rule of the engine's: `report.problems` names a
 * null or a change of kind where the defaults have a value (config.mjs would drop or replace it), and the role
 * surfaces (`surfaces`) are always the engine's, the copy's being named in `report.left` when they differ.
 */
export function projectFromConfig(config, defaults, report = { problems: [], left: [] }, at = "") {
  const out = {};
  if (!isPlainObject(config)) return out;
  for (const [key, value] of Object.entries(config)) {
    if (key.startsWith("$") || key === "__proto__") continue;
    const where = at ? `${at}.${key}` : key;
    if (key.endsWith("_extra")) {
      report.left.push(where);
      continue;
    }
    if (!isPlainObject(defaults) || !Object.hasOwn(defaults, key)) {
      if (value !== null) out[key] = value;
      continue;
    }
    const base = defaults[key];
    if (!at && key === "surfaces") {
      if (!sameValue(value, base)) report.left.push(where);
    } else if (value === null || kindOf(value) !== kindOf(base)) {
      if (!sameValue(value, base)) report.problems.push(`${where} (${kindOf(value)}, where DEV_OS has ${kindOf(base)})`);
    } else if (isPlainObject(value)) {
      const inner = projectFromConfig(value, base, report, where);
      if (Object.keys(inner).length > 0) out[key] = inner;
    } else if (Array.isArray(value)) {
      const extra = value.filter((item) => !base.some((known) => sameValue(known, item)));
      if (extra.length > 0) out[`${key}_extra`] = extra;
    } else if (!sameValue(value, base)) {
      out[key] = value;
    }
  }
  return out;
}

/**
 * An older copy's devos.config.json, read as a plain file of the checkout: { config } (null when it has none), or
 * { error } when it is a link or not JSON. Its settings become devos/project.json, so they are never left out quietly.
 */
export function copyConfig(folder) {
  let at;
  try {
    at = plainFile(folder, "devos.config.json");
  } catch {
    return { error: "devos.config.json is a link; replace it with the file, commit, then run devos adopt again" };
  }
  if (!existsSync(at)) return { config: null };
  try {
    const config = JSON.parse(readFileSync(at, "utf8"));
    return isPlainObject(config) ? { config } : { error: "devos.config.json does not hold a JSON object" };
  } catch {
    return { error: "devos.config.json is not valid JSON; fix it, commit, then run devos adopt again" };
  }
}

/** The settings of its own a project.json holds, as the paths of its leaves, leaving out the project key. */
export function ownSettings(project, at = "") {
  if (!isPlainObject(project)) return [at];
  return Object.entries(project)
    .filter(([key]) => !key.startsWith("$") && !(at === "" && key === "project"))
    .flatMap(([key, value]) => ownSettings(value, at ? `${at}.${key}` : key));
}

/** The precedent ids `text` holds that the engine's `engineText` does not: a project's rulings of its own. */
export function ownRulings(engineText, text) {
  const ids = (body) => new Set([...String(body).matchAll(/^\| (PR-\d+) \|/gm)].map((match) => match[1]));
  const engine = ids(engineText);
  return [...ids(text)].filter((id) => !engine.has(id)).sort(compareText);
}

/** The engine's precedents with the copy's own PR-01, the ruling every project writes for itself (its environment). */
export function copyPrecedents(engineText, copyText) {
  const row = (text) => String(text).replaceAll("\r\n", "\n").split("\n").find((line) => line.startsWith("| PR-01 |"));
  const own = row(copyText);
  const theirs = row(engineText);
  return own && theirs ? engineText.replace(theirs, () => own) : engineText;
}

// ---------- E73 (PR-97): an older copy's own settings ----------

const SETUP_KINDS = new Set(["secret", "variable", "address", "vercel"]);
const SETUP_BLOCKS = new Set(["cycle", "deploy", "none"]);
const SETTING_NAME = /^[A-Z][A-Z0-9_]*$/;
const SETUP_ID = /^[a-z0-9][a-z0-9-]*$/;
const strings = (list) => Array.isArray(list) && list.every((entry) => typeof entry === "string");

/** Whether `item` has the form of a setup item (devos/setup.json): an id, a known kind, names, and when, blocks, steps. */
function setupItemShape(item) {
  return isPlainObject(item) && SETUP_ID.test(String(item.id ?? "")) && SETUP_KINDS.has(item.kind)
    && strings(item.names) && item.names.length > 0 && item.names.every((name) => SETTING_NAME.test(name))
    && (item.when === undefined || strings(item.when)) && (item.blocks === undefined || SETUP_BLOCKS.has(item.blocks))
    && (item.steps === undefined || strings(item.steps)) && (item.title === undefined || typeof item.title === "string");
}

/**
 * The items of an older copy's devos/setup.json that are the project's own: each names a setting the engine's
 * devos/setup.json never names. Such an item keeps only those names, and one with an engine item's id becomes
 * `<id>-own`; an item the project's docs/setup-items.json already has (`have`, its ids) stays as that file has it.
 * { items, problems }: an entry without the form of an item is a problem, never left out quietly.
 */
export function ownSetupItems(copyItems, engineItems, have = []) {
  const engineNames = new Set(engineItems.flatMap((item) => item.names ?? []));
  const engineIds = new Set(engineItems.map((item) => item.id));
  const taken = new Set(have);
  const items = [];
  const problems = [];
  for (const [index, item] of (Array.isArray(copyItems) ? copyItems : []).entries()) {
    if (!setupItemShape(item)) {
      problems.push(isPlainObject(item) && typeof item.id === "string" ? printable(item.id).slice(0, 60) : `item ${index + 1}`);
      continue;
    }
    const names = item.names.filter((name) => !engineNames.has(name));
    if (names.length === 0) continue;
    const id = engineIds.has(item.id) ? `${item.id}-own` : item.id;
    if (taken.has(id)) continue;
    taken.add(id);
    items.push({ ...item, id, names });
  }
  return { items, problems };
}

/**
 * A setup file of an older copy (`devos/setup.json`, `docs/setup-items.json`), read as a plain file of the checkout:
 * { items } (none when it has no such file), or { error } when it is a link or not a file of items.
 */
export function copySetupFile(folder, rel) {
  let at;
  try {
    at = plainFile(folder, rel);
  } catch {
    return { error: `${rel} is a link; replace it with the file, commit, then run devos adopt again` };
  }
  if (!existsSync(at)) return { items: [] };
  try {
    const parsed = JSON.parse(readFileSync(at, "utf8"));
    if (!isPlainObject(parsed) || !Array.isArray(parsed.items ?? [])) return { error: `${rel} does not hold a list of items` };
    return { items: parsed.items ?? [], file: parsed };
  } catch {
    return { error: `${rel} is not valid JSON; fix it, commit, then run devos adopt again` };
  }
}

/**
 * The production address an older copy's own devos-deploy.yml smoke-tested, when it probed a fixed one: an https://
 * host written in the expression that picks the URL for the production target. "" when it names none.
 */
export function copySmokeAddress(text) {
  for (const match of String(text ?? "").matchAll(/\$\{\{([^}]*)\}\}/g)) {
    if (!match[1].includes("'production'")) continue;
    const url = /'(https:\/\/[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)\/?'/.exec(match[1]);
    if (url) return url[1];
  }
  return "";
}

/** The tracked files of an older copy in DEV_OS's method folders that the engine no longer ships, sorted. */
function copyLeftovers(folder, shipped) {
  const listed = spawnSync("git", ["ls-files", "-z"], { cwd: folder, encoding: "utf8", windowsHide: true });
  if (listed.status !== 0) return null;
  return zList(listed.stdout).filter((file) => !shipped.has(file) && COPY_METHOD.some((re) => re.test(file))).sort(compareText);
}

// ---------- E36b: the install on a branch ----------

export const ADOPT_BRANCH = "devos/adopt";
const BASELINE = "devos/baseline.json";
// The agents' permission files are written after the documents, as `devos init` does: DEV_OS's reviewer
// permissions would stop the AI tool writing them.
const HELD = [".claude/settings.json", ".cursor/cli.json", ".cursor/hooks.json"];
// What the AI tool may write while it writes the documents: Markdown in docs/ and DEV_OS's settings files, never a
// file of the project's, an engine file other than BLUEPRINT_WRITES, or a link. Any other change stops the adoption.
// A root CLAUDE.md is allowed when the project has none.
const DOCUMENT_PATHS = /^(docs\/(?!before-adopt\/).+\.md$|devos\/project\.json$|devos\/ci\/mcp\.ci\.json$|devos\.config\.json$|CLAUDE\.md$|\.cursor\/rules\/(10-security-data|30-vocabulary)\.mdc$|\.cursor\/mcp\.example\.json$)/;
const MAX_DOC_ROUNDS = 5;
// The engine files the blueprint itself rewrites (PR-01 of the precedents, the MCP files); the others stay as installed.
const BLUEPRINT_WRITES = ["docs/method/PRECEDENTS.md", ".cursor/mcp.example.json", "devos/ci/mcp.ci.json"];
const SETTINGS_HINT = " (your .claude/settings.json can become .claude/settings.local.json, which Claude Code also reads)";
// E78: where devos moves a committed file of the project's that has DEV_OS's name, on the adopt branch only, in a
// commit of its own, so the adoption goes on and nothing of the project's is lost. The AI tool that writes DEV_OS's
// documents reads the list in ASIDE_LIST and carries over what still holds.
export const ASIDE = "docs/before-adopt";
const ASIDE_LIST = ".devos/adopt/aside.json";
// E80: a file with DEV_OS's name that git ignores or does not track goes aside too, after the same yes. devos commits
// a copy of it in ASIDE on the adopt branch, and once DEV_OS is committed there it moves the original out of the
// checkout into KEPT_ASIDE in the repository's staging folder: git treats an ignored file as disposable, so the pull
// of DEV_OS's merge would otherwise overwrite it with DEV_OS's file. A new brief never clears KEPT_ASIDE.
const KEPT_ASIDE = "before-adopt";

/** E80: where devos keeps, on this computer, the files it took out of a project's checkout. */
export function keptAsideFolder(slug) {
  return path.join(stagingFolder(slug), KEPT_ASIDE);
}

/** E80: a new brief starts from an empty staging folder, except for the files devos keeps there for the developer. */
function resetStaging(staging) {
  let entries = [];
  try {
    entries = readdirSync(staging);
  } catch {
    entries = [];
  }
  for (const name of entries) {
    if (name !== KEPT_ASIDE) rmSync(path.join(staging, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/** E80: a free path under `base` for `rel`: the path itself, else with .2, .3 … after its name. */
function freePath(base, rel) {
  const first = path.join(base, ...rel.split("/"));
  if (!existsSync(first)) return first;
  for (let n = 2; ; n += 1) {
    const next = `${first}.${n}`;
    if (!existsSync(next)) return next;
  }
}

/**
 * E80: after DEV_OS is committed on the adopt branch, the untracked files it copied there leave the checkout for the
 * staging folder, byte for byte; { kept: [{ from, at }], failed: [{ from, why }] }. A file that changed since devos
 * copied it is left where it is.
 */
export function keepAside(folder, moves, base) {
  const kept = [];
  const failed = [];
  for (const move of moves) {
    const source = path.join(folder, ...move.from.split("/"));
    try {
      const bytes = readFileSync(source);
      if (typeof move.sha256 === "string" && sha256Hex(bytes) !== move.sha256) {
        failed.push({ from: move.from, why: "it changed after devos copied it" });
        continue;
      }
      const at = freePath(base, move.from);
      mkdirSync(path.dirname(at), { recursive: true });
      writeFileSync(at, bytes);
      if (!readFileSync(at).equals(bytes)) throw new Error("the copy does not match");
      rmSync(source, { force: true });
      kept.push({ from: move.from, at });
    } catch (error) {
      failed.push({ from: move.from, why: String(error?.message ?? error) });
    }
  }
  return { kept, failed };
}

/**
 * E78: where a file of the project's with DEV_OS's name goes: `docs/X` to `docs/before-adopt/X`; any other file to
 * `docs/before-adopt/<its folders, without leading dots, joined by ->/<name>`, so `.cursor/rules/00-project.mdc` goes
 * to `docs/before-adopt/cursor-rules/00-project.mdc` and a root file to `docs/before-adopt/<name>`.
 */
export function asidePath(file) {
  if (file.startsWith("docs/")) return `${ASIDE}/${file.slice("docs/".length)}`;
  const parts = file.split("/");
  const name = parts.pop();
  const folder = parts.map((part) => part.replace(/^\.+/, "")).filter(Boolean).join("-");
  return `${ASIDE}/${folder ? `${folder}/` : ""}${name}`;
}

/**
 * What a move's line says after `from → to`: E80, a file git does not track; E81, a file whose name differs from one
 * of DEV_OS's only in letter case. `who` is "devos" in the terminal, "DEV_OS" on the page.
 */
export function moveNote(move, who = "devos") {
  if (move.untracked) return ` (not in git: ${who} commits a copy, and keeps yours outside the project)`;
  if (typeof move.case === "string") return ` (its name differs from DEV_OS's ${move.case} only in letter case, and Windows and macOS read the two as one file)`;
  return "";
}

/** E78: the moves as one line each, `from → to`, with each one's note. */
function moveLines(moves) {
  return moves.map((move) => `${move.from} → ${move.to}${moveNote(move)}`);
}

/** E78: whether the moves the developer said yes to are the moves devos would make now (E80: tracked or not). */
function sameMoves(agreed, moves) {
  return Array.isArray(agreed) && agreed.length === moves.length
    && agreed.every((move, i) => isPlainObject(move) && move.from === moves[i].from && move.to === moves[i].to && Boolean(move.untracked) === Boolean(moves[i].untracked) && (move.case ?? null) === (moves[i].case ?? null));
}

/** E80: a regular file at `rel`, reached through no link, inside the project's folder. */
function plainProjectFile(folder, rel) {
  let at = folder;
  const parts = rel.split("/");
  for (let i = 0; i < parts.length; i += 1) {
    at = path.join(at, parts[i]);
    let stat;
    try {
      stat = lstatSync(at);
    } catch {
      return false;
    }
    if (stat.isSymbolicLink() || (i === parts.length - 1 ? !stat.isFile() : !stat.isDirectory())) return false;
  }
  return true;
}

/** E78: the stop when the files with DEV_OS's names are still in place and no yes moved them aside. */
export function asideStop(moves, folder) {
  const one = moves.length === 1;
  const loose = moves.some((move) => move.untracked);
  return `devos: ${one ? "this file" : "these files"} of yours ${one ? "has a name" : "have names"} of DEV_OS's: ${moves.map((move) => move.from).join(", ")}. Run devos adopt --move-aside ${folder} to move ${one ? "it" : "them"} to ${ASIDE}/ on the branch ${ADOPT_BRANCH} (your checkout stays as it is${loose ? ", except that what git does not track leaves it for a copy kept on this computer" : ""}), or move ${one ? "it" : "them"} yourself, commit, then run devos adopt ${folder}.`;
}

/**
 * What stops adding DEV_OS before anything is written, as the lines to print: links the repository tracks where
 * DEV_OS writes; then, for an older copy of DEV_OS, a task or a cycle under way (E38); for any other project, engine
 * files of the project's that differ and documents with the names of DEV_OS's.
 */
export function adoptStops(folder, survey, root = engineRoot(), exec = hubExec) {
  const { stops, moves } = adoptBlocks(folder, survey, root, exec);
  return moves.length > 0 ? [...stops, asideStop(moves, folder)] : stops;
}

// The files DEV_OS merges its lines or rules into keep their place: one in other letter case is renamed by the developer.
const MERGED_IN = new Set(["AGENTS.md", "CLAUDE.md", "GEMINI.md", "SETUP.md", ".gitignore", ".gitattributes"]);

/**
 * E81: the tracked paths whose name differs from one of DEV_OS's only in letter case. A file goes aside (`moves`,
 * `{ from, devos }`); a folder, a file DEV_OS merges into, or a name git tracks in both cases stops, with the two
 * `git mv` that give it DEV_OS's case (one rename in two steps, which every system takes). `names` are the lower-case
 * DEV_OS paths the moves and stops cover.
 */
export function caseClashes(tracked, devosPaths, folder = ".") {
  const exact = new Set(tracked);
  const byLower = new Map();
  const add = (map, key, value) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(value);
  };
  const dirs = new Map();
  for (const file of tracked) {
    add(byLower, file.toLowerCase(), file);
    const parts = file.split("/");
    for (let i = 1; i < parts.length; i += 1) add(dirs, parts.slice(0, i).join("/").toLowerCase(), parts.slice(0, i).join("/"));
  }
  const ours = [...new Set(devosPaths)].sort(compareText);
  const ourDirs = new Set();
  for (const file of ours) {
    const parts = file.split("/");
    for (let i = 1; i < parts.length; i += 1) ourDirs.add(parts.slice(0, i).join("/"));
  }
  const stops = [];
  const moves = [];
  const names = new Set();
  const renames = (from, to) => `git mv ${from} ${to}.devos-case, then git mv ${to}.devos-case ${to}`;
  const badDirs = [];
  for (const dir of [...ourDirs].sort(compareText)) {
    const other = [...(dirs.get(dir.toLowerCase()) ?? [])].filter((name) => name !== dir && name.split("/").length === dir.split("/").length);
    for (const name of other) {
      // Only the folder whose own name differs: a clash in a parent folder is named once, at that folder.
      const parent = name.split("/").slice(0, -1).join("/");
      if (parent && parent.toLowerCase() === dir.split("/").slice(0, -1).join("/").toLowerCase() && parent !== dir.split("/").slice(0, -1).join("/")) continue;
      badDirs.push({ name, dir });
    }
  }
  for (const { name, dir } of badDirs) {
    stops.push(`devos: your folder ${name}/ and DEV_OS's ${dir}/ differ only in letter case, and Windows and macOS read them as one folder. In ${folder}, ${renames(name, dir)}, then git commit -m "Rename ${name} to ${dir}", and run devos adopt again.`);
    for (const file of ours) if (file.toLowerCase().startsWith(`${dir.toLowerCase()}/`)) names.add(file.toLowerCase());
  }
  const inBadDir = (file) => badDirs.some(({ name }) => file.startsWith(`${name}/`));
  for (const file of ours) {
    const other = [...(byLower.get(file.toLowerCase()) ?? [])].filter((name) => name !== file && !inBadDir(name)).sort(compareText);
    if (other.length === 0) continue;
    names.add(file.toLowerCase());
    if (exact.has(file) || other.length > 1) {
      const all = [...(exact.has(file) ? [file] : []), ...other];
      stops.push(`devos: git tracks ${all.join(" and ")}, names that differ only in letter case, and Windows and macOS read them as one file. Keep one: git rm --cached ${other.join(" ")} (or rename it), git commit -m "Keep one ${file}", then run devos adopt again.`);
    } else if (MERGED_IN.has(file)) {
      stops.push(`devos: your ${other[0]} and DEV_OS's ${file} differ only in letter case, and DEV_OS adds its rules to that file. In ${folder}, ${renames(other[0], file)}, then git commit -m "Rename ${other[0]} to ${file}", and run devos adopt again.`);
    } else moves.push({ from: other[0], devos: file });
  }
  return { stops, moves, names };
}

/**
 * E78: what stands between the survey and the adoption, before anything is written. `stops` are the lines of what only
 * the developer can fix, each naming its commands. `moves` are the files of the project's with DEV_OS's names (engine
 * files that differ, and DEV_OS's documents), which devos moves to docs/before-adopt/ on the adopt branch after the
 * developer's yes: `{ from, to }` each. E80: a file git ignores or does not track is a move too, `{ from, to,
 * untracked: true }`; devos commits a copy of it and keeps the original outside the project (keepAside). E81: a
 * committed file whose path differs from one of DEV_OS's only in letter case is a move of its own, `{ from, to, case }`,
 * on every system: Windows and macOS read the two names as one file, and a repository with both breaks there.
 */
export function adoptBlocks(folder, survey, root = engineRoot(), exec = hubExec) {
  const stops = [];
  // DEV_OS writes into these folders and files; a link there would take its writes out of the repository.
  const targets = new Set(["docs", "devos", ...(survey.devos.kind === "copy" ? [] : ["CLAUDE.md"])]);
  // E38: and every file devos or its scripts write: the lock, the generated config, the answers, the baseline, and an
  // older copy's precedents kept beside the engine's. An older copy's CLAUDE.md is never written, so it may be a link.
  const written = [LOCK, "devos.config.json", "devos/answers.json", BASELINE, COPY_PRECEDENTS];
  // E58b: and, in a handed-over project, its ledger, the folder of its reviews, its README and SETUP.md.
  if (survey.devos.kind === "handover") written.push("docs/PHASES.md", "docs/reviews", "README.md", "SETUP.md");
  for (const file of [...readManifest(root).files.map((entry) => entry.path), ...Object.values(PLACED_BESIDE), ...templateWrites(root, "KEY").map((write) => write.path), ...written]) {
    const parts = file.split("/");
    for (let i = 1; i <= parts.length; i += 1) targets.add(parts.slice(0, i).join("/"));
  }
  const staged = exec("git", ["ls-files", "-s", "-z"], folder);
  const links = zList(ok(staged) ? staged.stdout : "")
    .map((entry) => /^(\d+) \S+ \d+\t(.*)$/s.exec(entry))
    .filter((match) => match && match[1] === "120000" && targets.has(match[2]))
    .map((match) => match[2])
    .sort(compareText);
  if (links.length > 0) {
    const named = links.join(" ");
    stops.push(`devos: these are links in your repository where DEV_OS writes: ${links.join(", ")}. Replace each with the folder or file it points to: git rm ${named}, put the folder or file in its place, git add ${named}, git commit -m "Replace links where DEV_OS writes", then run devos adopt again.`);
  }
  if (survey.devos.kind === "copy") return { stops: [...stops, ...copyStops(folder, survey, exec, root)], moves: [] };
  if (survey.devos.kind === "partial") {
    const markers = survey.devos.markers;
    stops.push(`devos: ${survey.repository.slug} tracks some of DEV_OS's files (${markers.join(", ")}) but not an older copy's cycle workflow and scripts. Remove them (git rm -r ${markers.join(" ")}, then git commit -m "Remove DEV_OS's partial files"), or commit the copy's whole; then run devos adopt again`);
    return { stops, moves: [] };
  }
  const handover = survey.devos.kind === "handover";
  if (handover) stops.push(...handoverStops(folder, survey, exec, root));
  const project = handover ? readJson(path.join(folder, "devos", "project.json")) : null;
  const key = KEY_RE.test(String(project?.project ?? "")) ? project.project : keyFromName(survey.repository.slug.split("/").pop());
  const { refused } = placeEngineFiles(folder, key, root, { check: true, handover });
  // A handed-over project's documents are its own plan, kept as they are.
  const documents = handover ? [] : survey.collisions.documents.filter((file) => file.startsWith("docs/"));
  const tracked = trackedFiles(folder, exec);
  const committed = (file) => tracked.some((entry) => entry === file || entry.startsWith(`${file}/`));
  const moves = [];
  const odd = [];
  // E81: the names that differ from DEV_OS's only in letter case, found in git's own list, so every system finds them.
  const clash = caseClashes(tracked, [...readManifest(root).files.map((entry) => entry.path), ...Object.values(PLACED_BESIDE), ...templateWrites(root, "KEY").map((write) => write.path), ...written, ...(handover ? [] : PROJECT_DOCUMENTS)], folder);
  stops.push(...clash.stops);
  for (const file of [...new Set([...refused, ...documents])]) {
    // On Windows and macOS, DEV_OS's name finds the file of the other case: the case pass above has it.
    if (clash.names.has(file.toLowerCase())) continue;
    const to = asidePath(file);
    const untracked = !committed(file);
    // E80: an untracked file goes aside as a copy only when it is a plain file inside the project.
    if (untracked && !plainProjectFile(folder, file)) odd.push(file);
    else if (committed(to) || existsSync(path.join(folder, ...to.split("/")))) {
      stops.push(`devos: ${file} has a name of DEV_OS's, and ${to}, where devos would move it, is taken. Rename that one (git mv ${to} ${to}.old, then git commit -m "Make room for devos adopt"), then run devos adopt again.`);
    } else moves.push(untracked ? { from: file, to, untracked: true } : { from: file, to });
  }
  for (const { from, devos } of clash.moves) {
    const to = asidePath(from);
    if (committed(to) || existsSync(path.join(folder, ...to.split("/")))) {
      stops.push(`devos: ${from} has a name of DEV_OS's in other letter case, and ${to}, where devos would move it, is taken. Rename that one (git mv ${to} ${to}.old, then git commit -m "Make room for devos adopt"), then run devos adopt again.`);
    } else moves.push({ from, to, case: devos });
  }
  if (odd.length > 0) {
    stops.push(`devos: these have DEV_OS's names, are not in git, and are folders or links, not files: ${odd.join(", ")}. Move them out of ${folder}, then run devos adopt again.`);
  }
  return { stops, moves };
}

/**
 * E38: an older copy is adopted only between tasks: no pull request open from a task/ branch, and no DEV_OS cycle
 * queued or running, since the copy's own runner would go on beside the engine's. When GitHub cannot be asked, it
 * stops too.
 */
export function copyStops(folder, survey, exec = hubExec, root = engineRoot()) {
  const slug = survey.repository.slug;
  const parsed = (result) => {
    if (!ok(result)) return null;
    try {
      const value = JSON.parse(String(result.stdout ?? "").trim() || "[]");
      return Array.isArray(value) ? value : null;
    } catch {
      return null;
    }
  };
  const pulls = parsed(exec("gh", ["pr", "list", "--repo", slug, "--state", "open", "--json", "number,headRefName", "--limit", "100"], folder));
  const cycle = (survey.devos.markers ?? []).includes(".github/workflows/devos-cycle.yml");
  const runs = cycle ? parsed(exec("gh", ["run", "list", "--repo", slug, "--workflow", "devos-cycle.yml", "--json", "status", "--limit", "20"], folder)) : [];
  if (pulls === null || runs === null) return [`devos: could not ask GitHub whether a task or a DEV_OS cycle is under way on ${slug}; check gh auth status, then run devos adopt again`];
  const stops = [];
  const read = copyConfig(folder);
  // A task branch is DEV_OS's `task/`, or the copy's own prefix, carried into devos/project.json.
  const prefixes = ["task/", ...(typeof read.config?.branch_prefix === "string" && read.config.branch_prefix.trim() ? [read.config.branch_prefix] : [])];
  const tasks = pulls.filter((pull) => prefixes.some((prefix) => String(pull?.headRefName ?? "").startsWith(prefix)));
  if (tasks.length > 0) {
    const first = tasks[0].number;
    stops.push(`devos: ${slug} has a task under way (${tasks.map((pull) => `${pull.headRefName}, pull request #${pull.number}`).join("; ")}); merge or close it first (gh pr merge ${first} --repo ${slug} --squash, or gh pr close ${first} --repo ${slug}), then run devos adopt again`);
  }
  if (runs.some((entry) => String(entry?.status ?? "") !== "completed")) stops.push(`devos: a DEV_OS cycle is running on ${slug}; wait until it ends (gh run list --repo ${slug} --workflow devos-cycle.yml shows it), then run devos adopt again`);
  // Its settings become devos/project.json: a file that cannot, or a setting that would take away a rule, stops here.
  if (read.error) stops.push(`devos: ${read.error}`);
  else if (read.config) {
    const report = { problems: [], left: [] };
    projectFromConfig(read.config, JSON.parse(readFileSync(path.join(root, "payload", "files", "devos", "engine.defaults.json"), "utf8")), report);
    if (report.problems.length > 0) stops.push(`devos: these settings of your devos.config.json would take away a rule of DEV_OS's: ${report.problems.join(", ")}; remove them from devos.config.json, commit (git commit -am "Settings DEV_OS keeps"), then run devos adopt again`);
  }
  return stops;
}

/**
 * E58b (PR-84): what stops a handed-over project coming back, before the brief: its settings without a key or the
 * cycle's agents, a ledger DEV_OS cannot take as it is, or no fence yet for the task the cycle resumes from. Engine
 * files of the developer's own that differ are moved aside after a yes (E78, adoptBlocks).
 */
export function handoverStops(folder, survey, exec = hubExec, root = engineRoot()) {
  const stops = [];
  const project = readJson(path.join(folder, "devos", "project.json"));
  const agents = isPlainObject(project) ? project.agents : null;
  if (!isPlainObject(project) || !KEY_RE.test(String(project.project ?? ""))) {
    stops.push("devos: devos/project.json is missing or has no project key; restore the one devos init wrote (git log --oneline -- devos/project.json lists its commits; git checkout <commit> -- devos/project.json), commit, then run devos adopt again");
  } else if (!isPlainObject(agents) || !isPlainObject(agents.reviewer) || !Array.isArray(agents.pool) || agents.pool.length === 0) {
    stops.push("devos: devos/project.json has no agents for the cycle (a reviewer and a builder pool); restore the ones devos init wrote (git log --oneline -- devos/project.json lists its commits; git checkout <commit> -- devos/project.json), commit, then run devos adopt again");
  }
  // E78: engine files of the developer's own that differ are moved aside after a yes (adoptBlocks), not stops.
  const tasks = handoverTasks(folder);
  if (tasks.error) stops.push(tasks.error);
  else if (tasks.resume && !ok(exec("git", ["cat-file", "-e", `HEAD:docs/fences/${tasks.resume}.md`], folder))) {
    stops.push(`devos: the cycle resumes from ${tasks.resume}, the first open task in docs/PHASES.md, and docs/fences/${tasks.resume}.md is not committed yet. Write it in the format of docs/fences/T01.md (the handbook's §6.3), or have your reviewer chat write it; commit it, then run devos adopt again. devos adopt checks it with fence-check.`);
  }
  return stops;
}

function treeGit(tree, args, exec) {
  return exec("git", args, tree);
}

/**
 * The path of `rel` in `tree`, for devos to read or write: every part of it is a real folder and the file, when it
 * exists, a plain file. A link or a folder in its place (a tool may plant either) throws.
 */
export function plainFile(tree, rel) {
  const parts = rel.split("/");
  let at = tree;
  for (let i = 0; i < parts.length; i += 1) {
    at = path.join(at, parts[i]);
    let stat;
    try {
      stat = lstatSync(at);
    } catch {
      return path.join(tree, ...parts);
    }
    const last = i === parts.length - 1;
    if (stat.isSymbolicLink() || (last ? !stat.isFile() : !stat.isDirectory())) {
      throw new Error(`devos: ${rel} in the branch's folder is not a plain file; a tool changed it`);
    }
  }
  return at;
}

function writePlain(tree, rel, bytes) {
  const at = plainFile(tree, rel);
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, bytes);
}

/** NUL-separated git output as a list. */
function zList(text) {
  return String(text ?? "").split("\0").filter(Boolean);
}

/** Every path that differs in `tree` from the tree object `base`: in the index, in the work tree, or new and not ignored. */
function changesSince(tree, base, exec) {
  const changed = treeGit(tree, ["diff", "--name-only", "-z", "--no-renames", base], exec);
  const added = treeGit(tree, ["ls-files", "--others", "--exclude-standard", "-z"], exec);
  if (!ok(changed) || !ok(added)) throw new Error("devos: git could not list the changes in the branch's folder");
  return [...new Set([...zList(changed.stdout), ...zList(added.stdout)])].sort(compareText);
}

/** The changes a tool must not make: outside DEV_OS's documents, over a file in `kept`, or a link; `allow` is exempt. */
export function strayPaths(changed, kept, { allow = [], isLink = () => false } = {}) {
  return changed.filter((file) => !allow.includes(file) && (!DOCUMENT_PATHS.test(file) || kept.has(file) || isLink(file)));
}

/**
 * The engine files in `tree` that no longer match the engine, whatever git is told: a file a tool changed, or one
 * hidden from git (`update-index --assume-unchanged`). The merged files, BLUEPRINT_WRITES and `skip` are left out,
 * and a held file may be missing until devos writes it.
 */
function changedEngineFiles(tree, root, placedAt, skip = []) {
  const changed = [];
  for (const entry of readManifest(root).files) {
    if (MERGED_FILES.includes(entry.path) || BLUEPRINT_WRITES.includes(entry.path) || skip.includes(entry.path)) continue;
    const rel = placedAt[entry.path] ?? entry.path;
    let have = null;
    try {
      have = hashFile(plainFile(tree, rel));
    } catch {
      have = "";
    }
    if (have === null && HELD.includes(entry.path)) continue;
    if (have !== entry.sha256) changed.push(rel);
  }
  return changed.sort(compareText);
}

/** DEV_OS's CLAUDE.md as the tool wrote it: .devos/adopt/CLAUDE.md, else a root CLAUDE.md it changed; or null. */
export function devosClaude(tree, original) {
  const inbox = plainFile(tree, ".devos/adopt/CLAUDE.md");
  if (existsSync(inbox)) return readFileSync(inbox, "utf8");
  const root = plainFile(tree, "CLAUDE.md");
  if (!existsSync(root)) return null;
  const text = readFileSync(root, "utf8");
  return original !== null && text.replaceAll("\r\n", "\n") === original.replaceAll("\r\n", "\n") ? null : text;
}

function sectionText(md, heading) {
  const text = `\n${String(md ?? "").replaceAll("\r\n", "\n")}`;
  const at = text.indexOf(`\n${heading}\n`);
  if (at < 0) return "";
  const rest = text.slice(at + heading.length + 2);
  const next = rest.search(/\n## /);
  return (next < 0 ? rest : rest.slice(0, next)).trim();
}

/** The modules of `devos/answers.json`: the survey's provider when the catalogue has it for that module, else none. */
export function adoptModules(found) {
  const out = {};
  for (const module of loadCatalogue().modules) {
    const ids = module.providers.map((provider) => provider.id);
    out[module.id] = (found?.[module.id] ?? []).find((id) => ids.includes(id)) ?? "none";
  }
  return out;
}

/** `devos/answers.json` for an adopted project, from the confirmed brief, the survey and the developer's answers. */
export function adoptAnswers(brief, md, survey, agent, { link = false, deploy = survey.automation.deploy.length > 0 ? "own" : "none", copy = null, aside = [], plan = "" } = {}) {
  const modules = adoptModules(survey.modules);
  return {
    name: brief.name,
    key: brief.key,
    brief: sectionText(md, "## What it is"),
    users: "",
    stores_data: brief.personal_data === true || modules.database !== "none",
    sign_in: modules.auth !== "none" || Boolean(survey.modules?.auth?.length),
    languages: ["en"],
    // E37: `own` (the project deploys itself; DEV_OS never deploys), `vercel` (DEV_OS deploys main), or `none`.
    deploy,
    visibility: survey.repository.visibility === "public" ? "public" : "private",
    type: brief.type,
    stack: brief.stack,
    modules,
    scope: "full",
    contract_version: CONTRACT_VERSION,
    // E10a: the developer's own answer to the Control Tower link; never assumed.
    registry_link: link === true,
    ...(agent.tool ? { blueprint_agent: { tool: agent.tool, model: agent.model, ...(agent.effort ? { effort: agent.effort } : {}) } } : {}),
    attachments: [],
    // E38: for an older copy, what the adoption changed (method files replaced and removed, settings kept). E78: the
    // project's files with DEV_OS's names that were moved aside, when there were any. E88 (PR-111): what DEV_OS plans,
    // which rule 4 of adopt-blueprint.md reads.
    adopted: { stage: brief.stage, head: survey.head ?? "", engine: survey.engine, ...(ADOPT_PLANS.includes(plan) ? { plan } : {}), ...(copy ? { copy } : {}), ...(aside.length > 0 ? { aside } : {}) },
  };
}

/**
 * E58b (PR-84): `devos/answers.json` of a handed-over project as DEV_OS takes it back: the developer's own answers,
 * without `cycle: local`, with the adoption's link, deploy, visibility and contract, and the handover kept in
 * `adopted.handover` with the tasks accepted as built and the task the cycle resumes from.
 */
export function handoverAnswers(own, brief, survey, { link = false, deploy = "none", accepted = [], resume = "", aside = [] } = {}) {
  const { cycle, handover, ...rest } = own ?? {};
  return {
    ...rest,
    deploy,
    visibility: survey.repository.visibility === "public" ? "public" : "private",
    contract_version: CONTRACT_VERSION,
    registry_link: link === true,
    adopted: { stage: brief.stage, head: survey.head ?? "", engine: survey.engine, handover: { ...(isPlainObject(handover) ? handover : {}), accepted, resume }, ...(aside.length > 0 ? { aside } : {}) },
  };
}

/** E58b: README.md with the handover's "How this project is built" saying DEV_OS builds it now; any other text as it is. */
export function readmeAdopted(text, slug = "") {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const at = lines.indexOf("## How this project is built");
  if (at < 0) return text;
  let end = lines.findIndex((line, index) => index > at && /^#{1,2} /.test(line));
  if (end < 0) end = lines.length;
  if (!lines.slice(at, end).includes(projectReadmeHow({ cycle: "local" })[3])) return text;
  const how = projectReadmeHow({}, slug).slice(1);
  const tail = end < lines.length ? lines.slice(end) : [];
  if (end === lines.length && how[how.length - 1] === "" && lines[lines.length - 1] !== "") how.pop();
  return [...lines.slice(0, at), ...how, ...tail].join(eol);
}

/** E58b: the reviewer's CLAUDE.md for a handed-over project, from lib/data/handover-claude.md and its own facts. */
export function handoverClaude(answers, slug, handover, root = engineRoot()) {
  const text = readFileSync(path.join(root, "lib", "data", "handover-claude.md"), "utf8").replaceAll("\r\n", "\n");
  const values = {
    KEY: String(answers.key ?? ""),
    NAME: printable(answers.name ?? ""),
    SLUG: slug,
    VISIBILITY: answers.visibility === "public" ? "public" : "private",
    ENGINE: String(handover?.engine || "unknown"),
  };
  return text.replace(/\{\{([A-Z]+)\}\}/g, (whole, name) => (Object.hasOwn(values, name) ? values[name] : whole));
}

/**
 * What is wrong with the documents the AI tool wrote in `tree`: { ok, detail }. `original`: the project's CLAUDE.md.
 * E88 (PR-111): `plan` request-only allows no task in docs/PHASES.md but T01.
 */
export function checkAdoptDocs(tree, original = null, { plan = "" } = {}) {
  const required = ["docs/PHASES.md", "docs/GLOSSARY.md", "docs/fences/T01.md"];
  let ui = false;
  try {
    ui = JSON.parse(readFileSync(plainFile(tree, "devos/project.json"), "utf8"))?.ui === true;
  } catch {
    ui = false;
  }
  if (ui) required.push("docs/DESIGN_SYSTEM.md", "docs/design/UI_ACCEPTANCE.md", "docs/design/REFERENCES.md");
  const missing = required.filter((file) => !existsSync(path.join(tree, ...file.split("/"))));
  if (devosClaude(tree, original) === null) missing.push(".devos/adopt/CLAUDE.md");
  // E65: the tool runs no command in an adoption, so devos writes devos.config.json from devos/project.json itself.
  const config = spawnSync(process.execPath, ["scripts/devos/config.mjs", "--write"], { cwd: tree, encoding: "utf8", windowsHide: true });
  const guards = spawnSync(process.execPath, ["scripts/guards/run-all.mjs", "--only", "phases,design-spec,boundary,config"], { cwd: tree, encoding: "utf8", windowsHide: true });
  const fence = existsSync(path.join(tree, "docs", "fences", "T01.md"))
    ? spawnSync(process.execPath, ["scripts/devos/fence-check.mjs", "docs/fences/T01.md"], { cwd: tree, encoding: "utf8", windowsHide: true })
    : { status: 0, stdout: "", stderr: "" };
  // E81: a guard that crashes on one of DEV_OS's documents cannot read it, so the tool fixes it in the next round; what
  // the guards find in the project's own code is the baseline's, written after the rounds.
  const crashes = documentCrashes(spawnSync(process.execPath, ["scripts/guards/run-all.mjs", "--json", "--no-baseline"], { cwd: tree, encoding: "utf8", windowsHide: true }).stdout);
  const planned = plan === "request-only" ? requestOnlyRows(tree) : "";
  const detail = [
    ...missing.map((file) => `missing ${file}`),
    planned,
    config.status === 0 ? "" : `devos.config.json could not be written from devos/project.json:\n${`${config.stdout ?? ""}${config.stderr ?? ""}`.trim()}`,
    guards.status === 0 ? "" : `${guards.stdout ?? ""}${guards.stderr ?? ""}`.trim(),
    fence.status === 0 ? "" : `${fence.stdout ?? ""}${fence.stderr ?? ""}`.trim(),
    ...crashes,
  ].filter((part) => part !== "").join("\n");
  return { ok: missing.length === 0 && config.status === 0 && guards.status === 0 && fence.status === 0 && crashes.length === 0 && planned === "", detail };
}

/** E88 (PR-111): with the plan request-only, the tasks of docs/PHASES.md besides T01, as one line ("" when none). */
export function requestOnlyRows(tree) {
  let text;
  try {
    text = readFileSync(plainFile(tree, "docs/PHASES.md"), "utf8");
  } catch {
    return "";
  }
  const table = phaseRows(text);
  const more = (table.rows ?? []).map((row) => row.task).filter((task) => task !== "T01");
  if (more.length === 0) return "";
  return `docs/PHASES.md plans ${more.join(", ")}, and the plan is request-only (adopted.plan in devos/answers.json): keep the row of T01 only, and list the open work in docs/SCOPE.md under ## Open, not planned, one line each`;
}

/** E81: from `run-all.mjs --json`, each guard that crashed on a file under docs/ or devos/, as one line. */
export function documentCrashes(stdout) {
  let results;
  try {
    results = JSON.parse(String(stdout ?? ""));
  } catch {
    return [];
  }
  if (!isPlainObject(results)) return [];
  const lines = [];
  for (const [name, result] of Object.entries(results)) {
    for (const finding of Array.isArray(result?.findings) ? result.findings : []) {
      const text = String(finding);
      if (text.startsWith("guard crashed:") && /(^|[\s`'"(])(docs|devos)\//.test(text.slice("guard crashed:".length))) lines.push(`guard:${name} ${text}`);
    }
  }
  return lines;
}

/** The developer's checkout as git sees it: HEAD, status, its own git settings, and every branch, tag and stash but devos/adopt. */
function checkoutState(folder, exec) {
  const refs = exec("git", ["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads", "refs/tags", "refs/stash"], folder);
  const lines = (ok(refs) ? refs.stdout : "").split(/\r?\n/).filter((line) => line && !line.startsWith(`refs/heads/${ADOPT_BRANCH} `));
  const config = exec("git", ["config", "--local", "--list"], folder);
  return `${snapshot(folder, exec)}\n${lines.join("\n")}\n${ok(config) ? config.stdout : ""}`;
}

/**
 * `devos adopt --install [folder]`, or yes after the brief: DEV_OS on a new branch `devos/adopt`, made in a worktree
 * under the staging folder, so the developer's checkout is never touched. The engine files go beside the project's
 * own (E36a); the AI tool writes the documents from the confirmed brief; then the held files, CLAUDE.md, the
 * baseline (E35), every guard, and one commit. Anything that fails, or Ctrl-C, removes the worktree and the branch.
 * The checks catch a tool that strays from its instructions; they are not a sandbox for a tool the developer lets
 * run any command.
 */
export async function adoptInstall(folder, { agent: option = "", effort = "", chosen = null, read = lineReader(process.stdin), exec = hubExec, detected = null, survey: known = null, root = engineRoot(), moveAside = false, plan: planOption = "" } = {}) {
  const top = gitTop(folder, exec);
  if (top.error) {
    console.log(top.error);
    return 1;
  }
  const survey = known ?? surveyProject(folder, { exec });
  const blocks = survey.ready ? adoptBlocks(folder, survey, root, exec) : null;
  if (!known) console.log(surveyLines(survey, blocks).join("\n"));
  if (!survey.ready) return 1;
  const { slug, default_branch: base, branch } = survey.repository;
  if (base !== "main") {
    console.log(`devos: DEV_OS works on a default branch named main, and ${slug}'s is ${base || "unknown"}; rename it on GitHub (Settings → General → Default branch${base ? `, or gh api -X POST repos/${slug}/branches/${base}/rename -f new_name=main` : ""}), pull, then run devos adopt --install again`);
    return 1;
  }
  if (branch !== "main") {
    console.log(`devos: switch ${folder} to main first (it is on ${branch}: git switch main), then run devos adopt --install again`);
    return 1;
  }
  const staging = stagingFolder(slug);
  const head = exec("git", ["rev-parse", "HEAD"], folder)?.stdout?.trim() ?? "";
  let confirmed = null;
  let brief = null;
  let md = "";
  let surveyText = "";
  try {
    confirmed = JSON.parse(readFileSync(path.join(staging, "brief", "confirmed.json"), "utf8"));
    brief = JSON.parse(readFileSync(path.join(staging, "brief", "brief.json"), "utf8"));
    md = readFileSync(path.join(staging, "brief", "brief.md"), "utf8");
    surveyText = readFileSync(path.join(staging, "survey.json"), "utf8");
  } catch {
    confirmed = null;
  }
  // E81: commits made since the brief was kept (a fix of what stopped the last try) keep it, with the developer's yes.
  const since = confirmed && confirmed.repository === slug && confirmed.head !== head && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(String(confirmed.head))
    && ok(exec("git", ["merge-base", "--is-ancestor", confirmed.head, head], folder))
    ? String(exec("git", ["log", "--format=%s", `${confirmed.head}..${head}`], folder)?.stdout ?? "").split(/\r?\n/).filter(Boolean)
    : [];
  if (!confirmed || confirmed.repository !== slug || (confirmed.head !== head && since.length === 0) || checkBrief(staging).length > 0) {
    console.log(`devos: there is no confirmed brief for ${slug} at this commit; run devos adopt ${folder} first`);
    return 1;
  }
  if (since.length > 0) {
    const many = since.length === 1 ? "commit" : `${since.length} commits`;
    const listed = `${since.slice(0, 5).map(printable).join("; ")}${since.length > 5 ? "; …" : ""}`;
    console.log(`devos: ${slug} has ${since.length === 1 ? "one new commit" : `${since.length} new commits`} since the brief was kept (${listed}). The brief describes the project as it was before ${since.length === 1 ? "it" : "them"}.`);
    onStep(read, "brief");
    showOnPage(read, {
      form: "confirm",
      title: `Use the brief from before the new ${many}?`,
      text: [`${slug} has ${since.length === 1 ? "one new commit" : `${since.length} new commits`} since the brief was kept: ${listed}.`, "Yes: DEV_OS is added from that brief, to the project as it is now. No: nothing changes; run devos adopt again for a new brief."],
      yes: "yes", no: "no", yesLabel: "Use the brief", noLabel: "Write a new brief",
    });
    process.stdout.write("Use the brief anyway? (yes/no) [yes]: ");
    const keep = await read();
    if (keep === null || !["", "yes", "y"].includes(keep.trim().toLowerCase())) {
      console.log(`devos: nothing in ${folder} changed; run devos adopt ${folder} for a new brief`);
      return keep === null ? 1 : 0;
    }
    confirmed.head = head;
    writeFileSync(path.join(staging, "brief", "confirmed.json"), `${JSON.stringify(confirmed, null, 2)}\n`);
    // The documents are written from what the project is now.
    const facts = { ...survey };
    delete facts.folder;
    surveyText = `${JSON.stringify(facts, null, 2)}\n`;
    writeFileSync(path.join(staging, "survey.json"), surveyText);
  }
  if (ok(exec("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${ADOPT_BRANCH}`], folder))) {
    console.log(`devos: ${folder} already has a branch ${ADOPT_BRANCH}; delete it (git branch -D ${ADOPT_BRANCH}) or finish it, then run devos adopt --install again`);
    return 1;
  }
  if (blocks.stops.length > 0) {
    // The survey's lines already named them when devos adopt --install ran on its own.
    if (known) console.log(blocks.stops.join("\n"));
    return 1;
  }
  // E78: the files with DEV_OS's names move aside only with the developer's yes to these very moves, or --move-aside.
  if (blocks.moves.length > 0 && !moveAside && !sameMoves(confirmed.aside, blocks.moves)) {
    console.log(asideStop(blocks.moves, folder));
    return 1;
  }
  const moves = blocks.moves;
  // E58b (PR-84): a handed-over project needs no AI tool: its documents and the cycle's agents are already chosen.
  const handover = survey.devos.kind === "handover";
  const found = handover ? [] : detected ?? detectAgents();
  // E79 (PR-99): an older copy has its documents and a handed-over project is already planned: no tool runs, so
  // none is asked for.
  const noTool = handover || survey.devos.kind === "copy";
  if (!noTool && !chosen) onStep(read, "brief");
  const agent = noTool ? { tool: "", model: "", effort: "" } : chosen ?? await chooseAgent(option, found, { effort, read });
  if (agent.error) {
    console.log(agent.error);
    return 1;
  }
  // An older copy has its documents: no tool runs.
  const unsafe = handover || survey.devos.kind === "copy" ? "" : adoptAgentStop(agent, found, trackedFiles(folder, exec));
  if (unsafe) {
    console.log(unsafe);
    return 1;
  }
  // E88 (PR-111): what DEV_OS plans, as kept with the brief; the confirmed brief's stage decides again, and a brief
  // kept before E88 asks it now. A handed-over project and an older copy keep their own plans.
  let plan = "";
  if (noTool) {
    if (planOption && !known) console.log(KEEPS_PLAN);
  } else {
    const kept = ADOPT_PLANS.includes(confirmed.plan) ? confirmed.plan : "";
    if (brief.stage === "production" && kept !== "request-only") plan = await askPlan(read, { production: true, why: "the brief you confirmed", plan: kept || planOption });
    else if (kept) plan = kept;
    else {
      onStep(read, "brief");
      plan = await askPlan(read, { plan: planOption });
    }
    if (!plan) {
      console.log("devos: input ended before DEV_OS was added; nothing was written or sent");
      return 1;
    }
    if (plan !== confirmed.plan) {
      confirmed.plan = plan;
      writeFileSync(path.join(staging, "brief", "confirmed.json"), `${JSON.stringify(confirmed, null, 2)}\n`);
    }
  }
  // E81: the answers of a try that stopped (the contract, the link, the cycle's agents, the deploy) are offered again.
  const givenFile = path.join(staging, "brief", "given.json");
  const given = readJson(givenFile);
  const reuse = isPlainObject(given) && given.schema === GIVEN_SCHEMA && given.repository === slug && given.engine === engineVersion(root)
    && given.contract === CONTRACT_VERSION && given.handover === handover && typeof given.link === "boolean" && typeof given.deploy === "string"
    && (handover ? given.agents === null : isPlainObject(given.agents?.agents))
    ? await askGiven(read, given)
    : false;
  if (reuse === null) return 1;
  let link;
  let picked;
  let deploy;
  if (reuse) {
    ({ link, agents: picked, deploy } = given);
  } else {
    // The contract, the Control Tower link and the cycle's agents, asked as devos init asks them, before DEV_OS writes
    // anything.
    const shown = contractText();
    process.stdout.write(shown.endsWith("\n") ? shown : `${shown}\n`);
    onStep(read, "contract");
    showOnPage(read, { form: "contract", version: CONTRACT_VERSION });
    process.stdout.write("Type accept to continue: ");
    const accepted = await read();
    if (accepted === null) {
      console.log("devos: input ended before DEV_OS was added; nothing was written or sent");
      return 1;
    }
    if (accepted.trim().toLowerCase() !== "accept") {
      console.log("devos: contract declined — nothing was written or sent");
      return 1;
    }
    onStep(read, "link");
    showOnPage(read, { form: "confirm", title: "Link this project to the DEV_OS Control Tower?", text: [LINK_QUESTION], yes: "yes", no: "no", yesLabel: "Yes, link it", noLabel: "No, keep it standalone", choose: true });
    link = await askLink(read);
    if (link === null) return 1;
    onStep(read, "agents");
    picked = handover ? null : await askAgents(read, found, { blueprint: false });
    if (!handover && (picked === null || picked === undefined)) return 1;
    // E88 (PR-111): what DEV_OS suggests and the answers left unset, and where to set it later.
    for (const line of handover ? [] : suggestedLeft(picked.agents)) console.log(`devos: suggested, not set: ${line}`);
    onStep(read, "deploy");
    deploy = await askDeploy(read, survey);
    if (deploy === null) return 1;
  }
  // E58b: the tasks the developer ticked as built are listed, and accepted only with a yes.
  const tasks = handover ? handoverTasks(folder) : null;
  if (tasks?.error) {
    console.log(tasks.error);
    return 1;
  }
  if (tasks && tasks.accept.length > 0) {
    const one = tasks.accept.length === 1;
    console.log("");
    console.log(`docs/PHASES.md ticks ${one ? "this task" : `these ${tasks.accept.length} tasks`} as built, outside DEV_OS: ${tasks.accept.map((row) => `${row.task} (${printable(row.name)})`).join(", ")}.`);
    console.log(`DEV_OS accepts ${one ? "it" : "them"} as built, without its review (PR-84): ${one ? "it gets" : "each gets"} docs/reviews/<task>-a0.md, and its Verdict becomes PASS a0.`);
    onStep(read, "write");
    showOnPage(read, {
      form: "confirm",
      title: `Accept ${one ? "this task" : `these ${tasks.accept.length} tasks`} as built?`,
      text: [`docs/PHASES.md ticks ${tasks.accept.map((row) => `${row.task} (${printable(row.name)})`).join(", ")} as built, outside DEV_OS.`, `DEV_OS accepts ${one ? "it" : "them"} without its review (PR-84): ${one ? "it gets" : "each gets"} docs/reviews/<task>-a0.md, and its Verdict becomes PASS a0. No: untick in docs/PHASES.md each task that is not built, commit, then run devos adopt again.`],
      yes: "yes", no: "no", yesLabel: one ? "Accept it" : "Accept them", noLabel: "Stop",
    });
    process.stdout.write(`Type yes to accept ${one ? "it" : "them"}, or anything else to stop: `);
    const yes = await read();
    if (yes === null) {
      console.log("devos: input ended before DEV_OS was added; nothing was written or sent");
      return 1;
    }
    if (yes.trim().toLowerCase() !== "yes") {
      console.log("devos: nothing was written or sent; untick in docs/PHASES.md each task that is not built, commit, then run devos adopt again");
      return 1;
    }
  }
  // E81: the answers are kept once DEV_OS is about to be written, for a try again if this one stops.
  if (!reuse) writeFileSync(givenFile, `${JSON.stringify({ schema: GIVEN_SCHEMA, repository: slug, engine: engineVersion(root), contract: CONTRACT_VERSION, handover, link, agents: picked ?? null, deploy }, null, 2)}\n`);
  const tree = path.join(staging, "tree");
  uiAt("write", { tool: handover || survey.devos.kind === "copy" ? "" : agent.tool, model: handover || survey.devos.kind === "copy" ? "" : agent.model });
  rmSync(tree, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  exec("git", ["worktree", "prune"], folder);
  const checkout = checkoutState(folder, exec);
  const added = exec("git", ["worktree", "add", "-q", "-b", ADOPT_BRANCH, tree, "HEAD"], folder);
  if (!ok(added)) {
    console.log(`devos: git could not make the branch ${ADOPT_BRANCH} in ${tree}`);
    return 1;
  }
  let settled = false;
  let branchKept = false;
  const removeTree = () => {
    exec("git", ["worktree", "remove", "--force", "--force", tree], folder);
    exec("git", ["worktree", "prune"], folder);
  };
  const remove = () => {
    exec("git", ["worktree", "remove", "--force", "--force", tree], folder);
    exec("git", ["worktree", "prune"], folder);
    exec("git", ["branch", "-D", ADOPT_BRANCH], folder);
    return !ok(exec("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${ADOPT_BRANCH}`], folder));
  };
  const drop = (why) => {
    settled = true;
    const gone = remove();
    const intact = checkoutState(folder, exec) === checkout;
    console.log(why);
    if (!gone) console.log(`devos: the branch ${ADOPT_BRANCH} could not be removed; in ${folder}, run git worktree remove --force --force ${tree} and git branch -D ${ADOPT_BRANCH}`);
    else console.log(`devos: nothing was kept: the branch ${ADOPT_BRANCH} is removed${intact ? `, and ${folder} is as it was` : `; ${folder} changed while the tool ran, so look at git status and git log there`}`);
    // E81: the brief and the answers stay, so the next try starts from them.
    console.log(`devos: your brief${existsSync(givenFile) ? " and your answers stay" : " stays"} in ${path.join(staging, "brief")}. Fix what is named above (commit it, if it is in your project), then try again from ${existsSync(givenFile) ? "them" : "it"}: devos adopt --install ${folder}`);
    uiAt("stopped", { retry: true });
    return 1;
  };
  // Ctrl-C or a stop ends the process: the worktree and the branch go with it. During a tool round, the round's own
  // handler stops the tool first and exits; otherwise this one exits.
  const onSignal = (signal) => {
    if (process.listenerCount(signal) > 1) return;
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  const onExit = () => {
    // After the commit the branch is kept, and only the worktree goes.
    if (branchKept) {
      removeTree();
      return;
    }
    if (settled) return;
    const gone = remove();
    try {
      writeSync(1, gone ? `devos: nothing was kept: the branch ${ADOPT_BRANCH} is removed\n` : `devos: the branch ${ADOPT_BRANCH} could not be removed; in ${folder}, run git worktree remove --force --force ${tree} and git branch -D ${ADOPT_BRANCH}\n`);
    } catch {
      // The output is gone; the branch is removed all the same.
    }
  };
  process.on("exit", onExit);
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  try {
    return await installOnBranch();
  } catch (error) {
    const message = String(error?.message ?? error);
    return drop(message.startsWith("devos:") ? message : `devos: the adoption stopped: ${message}`);
  } finally {
    settled = true;
    process.off("exit", onExit);
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }

  async function installOnBranch() {
    // DEV_OS's commits run none of the project's own git hooks: they hold only what devos moved or checked.
    const hooks = path.join(staging, "no-hooks");
    mkdirSync(hooks, { recursive: true });
    // E78: the project's files with DEV_OS's names go aside first, in a commit of their own, so DEV_OS's take their
    // places and the pull request shows each move. From here, the branch's start is that commit.
    let start = head;
    // E80: what devos copied of each untracked file, so only that very content leaves the checkout afterwards.
    const copiedAside = new Map();
    if (moves.length > 0) {
      for (const move of moves) {
        mkdirSync(path.dirname(plainFile(tree, move.to)), { recursive: true });
        if (move.untracked) {
          // E80: not in git, so not in the branch's folder: its bytes come from the checkout, and are committed even
          // where the project's .gitignore leaves them out.
          if (!plainProjectFile(folder, move.from)) return drop(`devos: ${move.from} is no longer a plain file in ${folder}; run devos adopt again`);
          const bytes = readFileSync(path.join(folder, ...move.from.split("/")));
          writePlain(tree, move.to, bytes);
          copiedAside.set(move.from, sha256Hex(bytes));
          if (!ok(treeGit(tree, ["add", "-f", "--", move.to], exec))) return drop(`devos: git could not add ${move.to} on ${ADOPT_BRANCH}`);
        } else if (!ok(treeGit(tree, ["mv", "--", move.from, move.to], exec))) return drop(`devos: git could not move ${move.from} to ${move.to} on ${ADOPT_BRANCH}`);
      }
      const message = `DEV_OS adopt: ${moves.length === 1 ? "one file" : `${moves.length} files`} with DEV_OS's names moved to ${ASIDE}/`;
      const moved = treeGit(tree, ["-c", `core.hooksPath=${hooks}`, "commit", "--no-verify", "-q", "-m", message], exec);
      if (!ok(moved)) return drop(`devos: git could not commit the files moved aside on ${ADOPT_BRANCH}; check your git name and email (git config user.name, user.email)`);
      start = treeGit(tree, ["rev-parse", "HEAD"], exec)?.stdout?.trim() ?? "";
      console.log(`devos: moved aside on ${ADOPT_BRANCH}, in a commit of their own: ${moveLines(moves).join(", ")}`);
    }
    // E38: an older copy keeps its key, documents and settings. Its devos.config.json is read before DEV_OS writes its
    // own, and becomes the smallest devos/project.json over the engine's defaults.
    const copy = survey.devos.kind === "copy";
    let before = null;
    const report = { problems: [], left: [] };
    if (copy) {
      if (!existsSync(plainFile(tree, "docs/PHASES.md"))) return drop("devos: this older copy of DEV_OS has no docs/PHASES.md; adopting it keeps its phases, so commit them first");
      const read = copyConfig(tree);
      if (read.error) return drop(`devos: ${read.error}`);
      before = read.config;
    }
    const key = copy && KEY_RE.test(String(before?.project ?? "")) ? before.project : brief.key;
    const converted = copy ? projectFromConfig(before ?? {}, JSON.parse(readFileSync(path.join(root, "payload", "files", "devos", "engine.defaults.json"), "utf8")), report) : null;
    if (report.problems.length > 0) return drop(`devos: these settings of your devos.config.json would take away a rule of DEV_OS's: ${report.problems.join(", ")}; remove them, commit, then run devos adopt again`);
    // E73 (PR-97): the copy's own settings outside the repository, read before DEV_OS's devos/setup.json replaces its
    // own, and how its own deploy workflow smoke-tested production when its settings say nothing of it.
    let ownSetup = null;
    let smoke = "";
    if (copy) {
      const oldSetup = copySetupFile(tree, "devos/setup.json");
      if (oldSetup.error) return drop(`devos: ${oldSetup.error}`);
      const product = copySetupFile(tree, "docs/setup-items.json");
      if (product.error) return drop(`devos: ${product.error}`);
      const engineSetup = JSON.parse(readFileSync(path.join(root, "payload", "files", "devos", "setup.json"), "utf8")).items ?? [];
      const found = ownSetupItems(oldSetup.items, engineSetup, product.items.filter(isPlainObject).map((item) => item.id));
      if (found.problems.length > 0) return drop(`devos: these entries of your devos/setup.json are not setup items, so they cannot be kept: ${found.problems.join(", ")}; fix or remove them, commit, then run devos adopt again`);
      if (found.items.length > 0) ownSetup = { file: product.file ?? null, items: product.items, added: found.items };
      if (!isPlainObject(before?.deploy)) {
        let workflow = null;
        try {
          workflow = readSmall(plainFile(tree, ".github/workflows/devos-deploy.yml"));
        } catch {
          workflow = null;
        }
        smoke = copySmokeAddress(workflow);
        if (smoke) converted.deploy = { ...(isPlainObject(converted.deploy) ? converted.deploy : {}), probe: "production", production_url_fallback: smoke };
      }
    }
    const placed = placeEngineFiles(tree, key, root, { hold: HELD, copy, handover });
    if (placed.refused) {
      return drop(`devos: these files of yours have DEV_OS's names and differ: ${placed.refused.join(", ")}. Move them aside${placed.refused.includes(".claude/settings.json") ? SETTINGS_HINT : ""}, commit, then run devos adopt again.`);
    }
    if (placed.code !== 0) return drop(`devos: the engine files could not be placed: ${placed.error ?? "unknown error"}`);
    const copied = copy ? { replaced: placed.replaced, removed: placed.removed, settings: ownSettings(converted), left: report.left, setup: (ownSetup?.added ?? []).map((item) => item.id) } : null;
    if (ownSetup) {
      // E73 (PR-97): the project's own items, after any its docs/setup-items.json already has; the setup check reads both.
      const file = isPlainObject(ownSetup.file) ? ownSetup.file : { $comment: "PR-27, PR-97. This project's own settings outside the repository, in the format of devos/setup.json; scripts/devos/setup-check.mjs reads them with DEV_OS's." };
      writePlain(tree, "docs/setup-items.json", `${JSON.stringify({ ...file, items: [...ownSetup.items, ...ownSetup.added] }, null, 2)}\n`);
    }
    // E58b (PR-84): a handed-over project keeps the developer's answers, its handover kept as history.
    const answers = handover
      ? handoverAnswers(JSON.parse(readFileSync(plainFile(tree, "devos/answers.json"), "utf8")), brief, { ...survey, head }, { link, deploy, accepted: tasks.accept.map((row) => row.task), resume: tasks.resume, aside: moves })
      : adoptAnswers({ ...brief, key }, md, { ...survey, head }, agent, { link, deploy, copy: copied, aside: moves, plan });
    writePlain(tree, "devos/answers.json", `${JSON.stringify(answers, null, 2)}\n`);
    for (const file of ["brief.md", "brief.json"]) writePlain(tree, `.devos/adopt/${file}`, readFileSync(path.join(staging, "brief", file)));
    writePlain(tree, ".devos/adopt/survey.json", surveyText);
    // E78: the files moved aside, for the AI tool that writes DEV_OS's documents to carry over (adopt-blueprint.md).
    if (moves.length > 0) writePlain(tree, ASIDE_LIST, `${JSON.stringify({ moved: moves }, null, 2)}\n`);
    const handed = [];
    if (handover) {
      // The fence the cycle resumes from passes fence-check, with DEV_OS's files in place.
      if (tasks.resume) {
        const fence = `docs/fences/${tasks.resume}.md`;
        const checked = spawnSync(process.execPath, ["scripts/devos/fence-check.mjs", fence], { cwd: tree, encoding: "utf8", windowsHide: true });
        if (checked.status !== 0) {
          return drop(`devos: ${fence}, the fence the cycle resumes from, fails fence-check:\n${`${checked.stdout ?? ""}${checked.stderr ?? ""}`.trim()}\nFix it, commit, then run devos adopt again.`);
        }
      }
      // Each task ticked as built: its attempt-0 review, and PASS a0 in the ledger.
      const today = new Date().toISOString().slice(0, 10);
      for (const row of tasks.accept) {
        const rel = `docs/reviews/${row.task}-a0.md`;
        writePlain(tree, rel, acceptedReview(row, survey.devos.handover, engineVersion(root), today));
        handed.push(rel);
      }
      if (tasks.accept.length > 0) {
        writePlain(tree, "docs/PHASES.md", phasesAccepted(readFileSync(plainFile(tree, "docs/PHASES.md"), "utf8"), tasks.accept.map((row) => row.task)));
        handed.push("docs/PHASES.md");
      }
      // README.md says DEV_OS builds the project now, where the handover said the developer does.
      const readme = plainFile(tree, "README.md");
      if (existsSync(readme)) {
        const text = readFileSync(readme, "utf8");
        const now = readmeAdopted(text, slug);
        if (now !== text) {
          writePlain(tree, "README.md", now);
          handed.push("README.md");
        }
      }
      // The reviewer's rules, which the blueprint never wrote in a local project (PR-83), after the project's own.
      const ownClaude = exec("git", ["show", "HEAD:CLAUDE.md"], folder);
      const rules = handoverClaude({ ...answers, key }, slug, survey.devos.handover, root);
      writePlain(tree, "CLAUDE.md", ok(ownClaude) ? mergeAgentFile(ownClaude.stdout, rules) : rules);
      handed.push("CLAUDE.md");
    }
    // DEV_OS's files are committed even where the project's .gitignore leaves them out.
    const ours = [...placed.paths, LOCK, "devos.config.json", "devos/answers.json", ...handed, ...(ownSetup ? ["docs/setup-items.json"] : [])];
    if (!ok(treeGit(tree, ["add", "-A"], exec)) || !ok(treeGit(tree, ["add", "-f", "--", ...ours], exec))) {
      return drop("devos: git could not stage the engine files");
    }
    const written = treeGit(tree, ["write-tree"], exec);
    if (!ok(written)) return drop("devos: git could not record the engine files");
    const placedTree = written.stdout.trim();
    const placedAt = Object.fromEntries(Object.entries(PLACED_BESIDE).filter(([, at]) => placed.placed.includes(at)));

    console.log(`devos: ${placed.written} engine files written, ${placed.kept} kept${placed.merged.length ? `, ${placed.merged.join(" and ")} merged` : ""}${placed.placed.length ? `, ${placed.placed.join(", ")} placed beside your own` : ""}`);
    if (copy) {
      const gone = placed.removed.map(printable);
      console.log(`devos: an older copy of DEV_OS: ${placed.replaced.length} of its method files are now the engine's, and ${gone.length} it no longer ships ${gone.length === 1 ? "is" : "are"} removed${gone.length > 0 ? ` (${gone.slice(0, 10).join(", ")}${gone.length > 10 ? ` and ${gone.length - 10} more` : ""})` : ""}. Its documents stay, and its precedents file is kept at ${COPY_PRECEDENTS}.`);
      if (report.left.length > 0) console.log(`devos: your devos.config.json ${report.left.map(printable).join(", ")} ${report.left.length === 1 ? "is" : "are"} left out: the role surfaces are DEV_OS's`);
      if (ownSetup) console.log(`devos: ${copied.setup.length} setting${copied.setup.length === 1 ? "" : "s"} of your own from devos/setup.json ${copied.setup.length === 1 ? "is" : "are"} kept in docs/setup-items.json, which the setup check reads (${copied.setup.join(", ")})`);
      if (smoke) console.log(`devos: your devos-deploy.yml smoke-tested production at ${smoke}; DEV_OS's does the same from deploy.probe production and deploy.production_url_fallback in devos/project.json`);
    }
    if (handover) {
      const accepted = tasks.accept.map((row) => row.task);
      console.log(`devos: DEV_OS is back in the project it handed over: your plan, settings and agents stay, and docs/method/ is the engine's, with your PR-01${placed.precedentsKept ? ` (your precedents file, with rulings of your own, is kept at ${COPY_PRECEDENTS})` : ""}. ${accepted.length > 0 ? `${accepted.join(", ")} ${accepted.length === 1 ? "is" : "are"} accepted as built (PR-84)` : "No task is accepted as built"}; ${tasks.resume ? `the cycle resumes from ${tasks.resume}` : "every task is built"}.`);
    }
    const command = handover ? "devos" : toolCommand(agent.tool);
    const input = readFileSync(path.join(root, "lib", "data", "adopt-blueprint.md"), "utf8");
    const own = exec("git", ["show", "HEAD:CLAUDE.md"], folder);
    const original = ok(own) ? own.stdout : null;
    if (!copy && !handover && agent.tool === "cursor") {
      // The blueprint kit's permissions with no shell (E65), and DEV_OS's CLAUDE.md written where the adoption reads it.
      const kit = JSON.parse(readFileSync(path.join(root, "payload", "files", "devos", "roles", "cursor-blueprint", "cli.json"), "utf8"));
      writePlain(tree, ".cursor/cli.json", `${JSON.stringify(adoptCursorDocKit(kit, original !== null), null, 2)}\n`);
    }
    // Claude Code's settings or Gemini's policy for the adoption, outside the worktree.
    const settings = !copy && !handover ? writeAdoptFence(agent.tool, staging) : "";
    // The project's own files and DEV_OS's engine files stay as they are: the tool writes only the documents.
    const tracked = zList(treeGit(tree, ["ls-tree", "-r", "-z", "--name-only", "HEAD"], exec)?.stdout);
    const kept = new Set([...tracked, ...readManifest(root).files.map((entry) => entry.path).filter((file) => !BLUEPRINT_WRITES.includes(file)), ...Object.values(PLACED_BESIDE)]);
    const isLink = (file) => {
      try {
        return lstatSync(path.join(tree, ...file.split("/"))).isSymbolicLink();
      } catch {
        return false;
      }
    };
    const named = (files) => `${files.slice(0, 10).join(", ")}${files.length > 10 ? ` and ${files.length - 10} more` : ""}`;
    // After each round: the branch has not moved, the checkout is unchanged, the engine files are DEV_OS's, and the
    // tool changed only documents.
    const strays = (allow) => {
      const now = treeGit(tree, ["rev-parse", "HEAD"], exec)?.stdout?.trim();
      const on = treeGit(tree, ["symbolic-ref", "-q", "HEAD"], exec)?.stdout?.trim();
      if (now !== start || on !== `refs/heads/${ADOPT_BRANCH}`) throw new Error(`devos: ${command} moved the branch ${ADOPT_BRANCH}`);
      if (checkoutState(folder, exec) !== checkout) throw new Error(`devos: ${folder} changed while ${command} wrote the documents`);
      const wrong = strayPaths(changesSince(tree, placedTree, exec), kept, { allow, isLink });
      if (wrong.length > 0) return wrong;
      // An engine file changed without git seeing it (`update-index --assume-unchanged`).
      const engineChanged = changedEngineFiles(tree, root, placedAt, allow);
      if (engineChanged.length > 0) throw new Error(`devos: ${command} changed DEV_OS's engine files: ${named(engineChanged)}`);
      return [];
    };
    let session = "";
    let next = input;
    // An older copy has its documents, and so does a handed-over project: no AI tool writes any.
    let passed = copy || handover;
    for (let round = 1; !passed && round <= MAX_DOC_ROUNDS; round += 1) {
      if (agent.tool === "cursor") writePlain(tree, ".devos/blueprint-input.md", next);
      const result = await runToolRound(command, adoptDocArgs(agent.tool, agent.model, round, session, round > 1, settings, agent.effort), {
        cwd: tree,
        input: agent.tool === "cursor" ? null : next,
        folder: tree,
        label: `adoption documents on ${agent.tool} · ${agent.model}${round > 1 ? ` · round ${round}` : ""}`,
        env: blueprintEnv(agent.tool, process.env),
        stream: STREAMING.has(agent.tool),
      });
      if (result?.session) session = result.session;
      const wrong = strays(agent.tool === "cursor" ? [".cursor/cli.json"] : []);
      if (wrong.length > 0) return drop(`devos: ${command} changed files outside DEV_OS's documents: ${named(wrong)}`);
      if (!result || result.error || (result.status !== 0 && !result.timedOut && !result.idle)) {
        return drop(`devos: ${command} stopped with an error while writing the documents`);
      }
      const said = agentText(result.stdout, result.final);
      if (said) console.log(said);
      const check = checkAdoptDocs(tree, original, { plan });
      if (check.ok) {
        passed = true;
        break;
      }
      console.log(`devos: the documents after round ${round} fail their checks:\n${check.detail}`);
      next = `Your documents and fence T01 are written, and these checks failed:\n${check.detail}\n\nFix only what the checks name, keeping every rule of the adoption instructions and of devos/prompts/blueprint.md. Do not research again, and never change the project's own files.`;
    }
    if (!passed) return drop(`devos: the documents do not pass their checks after ${MAX_DOC_ROUNDS} rounds`);

    // The cycle's agents the developer chose, as devos init writes them.
    const projectFile = plainFile(tree, "devos/project.json");
    const project = { ...JSON.parse(readFileSync(projectFile, "utf8")), ...(copy ? { ...converted, project: key } : {}) };
    // A handed-over project keeps the agents chosen at its setup.
    if (!handover) project.agents = picked.agents;
    // E37: the critical paths the survey names are reviewed deep; in production, a change to one stops at the human
    // gate (PR-72).
    const critical = criticalList(survey.critical_paths);
    const production = brief.stage === "production";
    const more = (list) => [...new Set([...(Array.isArray(list) ? list : []), ...critical])];
    const keep = (list, added) => [...new Set([...(Array.isArray(list) ? list : []), ...added])];
    project.reviewer = { ...(project.reviewer ?? {}) };
    if (critical.length > 0) project.reviewer.deep_paths_extra = more(project.reviewer.deep_paths_extra);
    if (production && critical.length > 0) project.reviewer.human_gate_paths_extra = more(project.reviewer.human_gate_paths_extra);
    if (production) project.reviewer.human_gate_imports_extra = keep(project.reviewer.human_gate_imports_extra, GATE_IMPORTS);
    const roots = Array.isArray(survey.source_roots) ? survey.source_roots : [];
    if (roots.length > 0) {
      project.guards = { ...(project.guards ?? {}) };
      project.guards.source_roots_extra = keep(project.guards.source_roots_extra, roots);
    }
    // E89 (PR-112): a Node project's own package manager, from its lockfile, then package.json packageManager, else
    // npm, which ships with Node; every workflow and script installs and runs it.
    let manager = null;
    if (existsSync(plainFile(tree, "package.json")) && !MANAGERS.includes(project.stack?.package_manager)) {
      manager = detectManager(tree);
      project.stack = { ...(project.stack ?? {}), package_manager: manager.name };
    }
    writeFileSync(projectFile, `${JSON.stringify(project, null, 2)}\n`);
    if (roots.length > 0) console.log(`devos: DEV_OS's code checks read these folders too: ${roots.join(", ")} (guards.source_roots_extra in devos/project.json)`);
    if (manager) {
      console.log(manager.from.startsWith("no lockfile")
        ? "devos: no lockfile and no packageManager in package.json, so the checks use npm, which ships with Node (stack.package_manager in devos/project.json); commit package-lock.json, or set your own manager there"
        : `devos: the checks install and run with ${manager.name}, from ${manager.from} (stack.package_manager in devos/project.json)`);
    }
    if (production) {
      console.log(critical.length > 0
        ? `devos: in production, a task that changes one of these ${critical.length} paths stops at your gate (PR-72): ${critical.slice(0, 8).join(", ")}${critical.length > 8 ? ", …" : ""}`
        : "devos: in production, but the survey found no deploy, schema, sign-in or payment file; name yours in devos/project.json reviewer.human_gate_paths_extra");
    }
    const config = spawnSync(process.execPath, ["scripts/devos/config.mjs", "--write"], { cwd: tree, encoding: "utf8", windowsHide: true });
    if (config.status !== 0) return drop(`devos: devos.config.json could not be written:\n${`${config.stdout ?? ""}${config.stderr ?? ""}`.trim()}`);
    if (copy) {
      const own = copied.settings.map(printable);
      console.log(`devos: your devos.config.json became devos/project.json, with the ${own.length} setting${own.length === 1 ? "" : "s"} that differ from DEV_OS's defaults${own.length > 0 ? ` (${own.slice(0, 10).join(", ")}${own.length > 10 ? ` and ${own.length - 10} more` : ""})` : ""}; devos.config.json is generated from it now`);
    }

    // DEV_OS's permission files go in last; for Cursor, its .cursor/cli.json also replaces the blueprint kit's.
    const held = { ...placed.held };
    if (!handover && agent.tool === "cursor" && !held[".cursor/cli.json"]) {
      const entry = readManifest(root).files.find((file) => file.path === ".cursor/cli.json");
      held[".cursor/cli.json"] = normalizeLf(readFileSync(path.join(root, "payload", "files", ...entry.stored.split("/"))));
    }
    for (const [file, bytes] of Object.entries(held)) writePlain(tree, file, bytes);
    // An older copy's CLAUDE.md is its own reviewer's rules already, and stays as it is; a handed-over project's was
    // written with its ledger.
    if (!copy && !handover) {
      const devosText = devosClaude(tree, original);
      writePlain(tree, "CLAUDE.md", original !== null ? mergeAgentFile(original, devosText) : devosText);
    }
    // Everything the commit will hold is staged before the guards run, so they scan exactly that, ignored documents
    // included.
    const ignored = zList(treeGit(tree, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"], exec)?.stdout)
      .filter((file) => DOCUMENT_PATHS.test(file) && !kept.has(file) && !isLink(file));
    // SETUP.md lists the settings by name, unless the project has a SETUP.md of its own (the pull request lists them).
    // A handed-over project's SETUP.md is DEV_OS's, for this computer: the cycle's takes its place.
    const setupNamed = handover || !tracked.includes("SETUP.md");
    if (setupNamed) {
      const setup = JSON.parse(readFileSync(plainFile(tree, "devos/setup.json"), "utf8"));
      writePlain(tree, "SETUP.md", setupMarkdown(setupItems(setup, answers, tree), { name: brief.name, slug, appKeys: catalogueAppKeys(answers.modules ?? {}), by: "devos adopt" }));
    }
    // In an older copy, devos itself rewrote its tracked devos.config.json, and its devos/project.json; in a
    // handed-over project, its devos/project.json.
    const last = [...Object.keys(held), ...(copy ? ["devos.config.json", "devos/project.json"] : handover ? ["devos/project.json"] : ["CLAUDE.md"]), ...(setupNamed ? ["SETUP.md"] : []), ...ignored];
    if (!ok(treeGit(tree, ["add", "-A"], exec)) || !ok(treeGit(tree, ["add", "-f", "--", ...last], exec))) {
      return drop("devos: git could not stage the documents");
    }
    const engineChanged = changedEngineFiles(tree, root, placedAt);
    if (engineChanged.length > 0) return drop(`devos: ${command} changed DEV_OS's engine files: ${named(engineChanged)}`);
    const baseline = spawnSync(process.execPath, ["scripts/guards/run-all.mjs", "--write-baseline"], { cwd: tree, encoding: "utf8", windowsHide: true });
    const baselineLine = String(baseline.stdout ?? "").split(/\r?\n/)[0] ?? "";
    if (!baselineLine.startsWith(`${BASELINE}`)) return drop(`devos: the baseline could not be written:\n${`${baseline.stdout ?? ""}${baseline.stderr ?? ""}`.trim()}`);
    const guards = spawnSync(process.execPath, ["scripts/guards/run-all.mjs"], { cwd: tree, encoding: "utf8", windowsHide: true });
    if (guards.status !== 0) {
      const failing = String(guards.stdout ?? "").split(/\r?\n/).filter((line) => /^guard:\S+\s+FAIL/.test(line) || line.startsWith("    "));
      return drop(`devos: DEV_OS's checks fail on the project as it is, outside what a baseline may hold; fix these first:\n${failing.join("\n")}`);
    }

    // The commit holds exactly what was checked: DEV_OS's files, the documents, and what devos itself wrote last.
    last.push(BASELINE);
    if (!ok(treeGit(tree, ["add", "-A"], exec)) || !ok(treeGit(tree, ["add", "-f", "--", BASELINE], exec))) {
      return drop("devos: git could not stage the baseline");
    }
    const staged = treeGit(tree, ["diff", "--cached", "--name-only", "-z", "--no-renames", placedTree], exec);
    if (!ok(staged)) return drop("devos: git could not list the documents");
    const late = [...new Set([...strays(last), ...strayPaths(zList(staged.stdout), kept, { allow: last, isLink })])];
    if (late.length > 0) return drop(`devos: ${command} changed files outside DEV_OS's documents: ${named(late)}`);
    const engine = engineVersion(root);
    const title = String(brief.name).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 80);
    // The project's own git hooks do not run on DEV_OS's commit, which holds only what was checked.
    const committed = treeGit(tree, ["-c", `core.hooksPath=${hooks}`, "commit", "--no-verify", "-q", "-m", `DEV_OS adopt: ${title} (engine ${engine})`], exec);
    if (!ok(committed)) return drop(`devos: git could not commit on ${ADOPT_BRANCH}; check your git name and email (git config user.name, user.email)`);
    // The engine's paths are plain ASCII, so git's line output needs no unquoting.
    const forced = String(treeGit(tree, ["check-ignore", "--no-index", "--", ...ours, ...last], exec)?.stdout ?? "").split(/\r?\n/).filter(Boolean);
    // From here the branch is kept, whatever happens next.
    settled = true;
    branchKept = true;
    console.log(`devos: DEV_OS is on the branch ${ADOPT_BRANCH} of ${folder}, in ${moves.length > 0 ? "two commits (your files moved aside, then DEV_OS)" : "one commit"}. ${baselineLine.replace(`${BASELINE} written: `, "The baseline holds ")}.`);
    if (forced.length > 0) console.log(`devos: committed although your .gitignore leaves them out: ${named([...new Set(forced)].sort(compareText))}. Narrow your .gitignore, so later upgrades keep them too.`);
    // E80: the untracked files now committed in docs/before-adopt/ leave the checkout, so the pull of DEV_OS's merge
    // cannot overwrite them; they are kept on this computer.
    const loose = moves.filter((move) => move.untracked);
    if (loose.length > 0) {
      const base = keptAsideFolder(slug);
      const { kept: away, failed } = keepAside(folder, loose.map((move) => ({ from: move.from, sha256: copiedAside.get(move.from) })), base);
      if (away.length > 0) {
        console.log(`devos: your ${away.length === 1 ? "file" : "files"} that git did not track ${away.length === 1 ? "is" : "are"} out of ${folder} now, so the pull of DEV_OS's merge cannot overwrite ${away.length === 1 ? "it" : "them"}; ${away.length === 1 ? "it is" : "they are"} kept in ${base}:`);
        for (const item of away) console.log(`  ${item.from} → ${item.at}`);
        console.log(`devos: ${away.length === 1 ? "its" : "their"} content is also in ${ASIDE}/ on ${ADOPT_BRANCH}.`);
      }
      for (const item of failed) {
        console.log(`devos: ${item.from} stays in ${folder} (${item.why}); its copy is in ${ASIDE}/ on ${ADOPT_BRANCH}. Move it out of the folder before you pull DEV_OS's merge, or git will replace it with DEV_OS's file.`);
      }
    }
    console.log(`devos: your checkout is still on ${branch}, ${loose.length > 0 ? "and only the files that git did not track left it" : "unchanged"}.`);
    try {
      return await adoptPublish(folder, tree, { read, exec, slug, visibility: survey.repository.visibility, brief, md });
    } catch (error) {
      console.log(`devos: ${String(error?.message ?? error).replace(/^devos: /, "")}`);
      console.log(`devos: ${ADOPT_BRANCH} is kept; run devos adopt --publish ${folder} to finish`);
      return 1;
    } finally {
      removeTree();
      branchKept = false;
    }
  }
}

// ---------- E36c: the pull request and the setup ----------

const SECTION_LIMIT = 3000;

function clipped(text) {
  return text.length > SECTION_LIMIT ? `${text.slice(0, SECTION_LIMIT).trimEnd()} …` : text;
}

/**
 * Brief text fit for a pull request: no path of this computer (the tool worked in the staging folder), and no
 * `@name` that would notify someone on GitHub.
 */
export function publicText(text, homes = [devosHome(), homedir()]) {
  let out = String(text ?? "");
  // A home of one part (`/`, `C:\`) would turn every path into `~`: it is left alone. Case is ignored, as on Windows.
  const usable = [...new Set(homes.filter(Boolean))]
    .filter((home) => home.split(/[\\/]+/).filter(Boolean).length >= 2)
    .sort((a, b) => b.length - a.length);
  for (const home of usable) {
    for (const form of new Set([home, home.replaceAll("\\", "/")])) {
      out = out.replace(new RegExp(form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "~");
    }
  }
  return out.replace(/@(?=[A-Za-z0-9_-])/g, "@\u200b");
}

/** The pull request's title: one line, without characters a Windows shell would expand. */
function pullTitle(name) {
  return `DEV_OS adopt: ${String(name).replace(/[\u0000-\u001f\u007f%"]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)}`;
}

/**
 * The pull request's description: a summary of the brief (what it is, its stage, the open work, what DEV_OS adds),
 * what the branch holds and the settings by name. The brief's risks, personal data and questions are never posted
 * (the owner's answer of 2026-11-01: summary only).
 */
export function adoptPullBody(brief, md, { items = [], guards = [], ownSetup = false, deploy = "none", gated = 0, copy = null, handover = null, aside = null, plan = "" } = {}) {
  // E38: what an older copy's adoption changed, as recorded in devos/answers.json: lists of paths and a count only.
  const paths = (list) => (Array.isArray(list) ? list.filter((item) => typeof item === "string") : null);
  const copied = copy && paths(copy.replaced) && paths(copy.removed) && paths(copy.left ?? []) && paths(copy.settings) && paths(copy.setup ?? [])
    ? { replaced: paths(copy.replaced), removed: paths(copy.removed), left: paths(copy.left ?? []), settings: paths(copy.settings), setup: paths(copy.setup ?? []) }
    : null;
  // E58b: a handed-over project, as recorded in devos/answers.json: task ids only.
  const taskId = (value) => (typeof value === "string" && /^T\d{2}$/.test(value) ? value : "");
  const handed = !copied && isPlainObject(handover)
    ? { engine: printable(handover.engine ?? "").replaceAll("`", "'").slice(0, 20), accepted: (paths(handover.accepted) ?? []).map(taskId).filter(Boolean), resume: taskId(handover.resume) }
    : null;
  const named = (list) => `${list.slice(0, 20).map((item) => `\`${printable(item).replaceAll("`", "'")}\``).join(", ")}${list.length > 20 ? ` and ${list.length - 20} more` : ""}`;
  // E78: the files moved aside, as recorded in devos/answers.json: pairs of paths only.
  const code = (item) => `\`${printable(item).replaceAll("`", "'")}\``;
  const moved = (Array.isArray(aside) ? aside : []).filter((move) => isPlainObject(move) && typeof move.from === "string" && typeof move.to === "string");
  const settingsMoved = moved.find((move) => move.from === ".claude/settings.json");
  // E88 (PR-111): what DEV_OS plans, as recorded in devos/answers.json; an adoption before E88 planned the open work.
  const requestOnly = plan === "request-only";
  const part = (heading, title) => {
    const text = publicText(sectionText(md, `## ${heading}`));
    return text ? [`## ${title}`, "", clipped(text), ""] : [];
  };
  const lines = [
    `This pull request adds DEV_OS to \`${String(brief.name).replaceAll("`", "'")}\`, from the brief its developer confirmed with \`devos adopt\`. Nothing on \`main\` changes until it is merged.`,
    "",
    ...part("What it is", "What it is"),
    ...part("Stage", "Stage"),
    ...part("What is open", "The open work"),
    ...part("What DEV_OS will add", "What DEV_OS adds"),
    "## In this pull request",
    "",
    // E38: an older copy keeps its documents and its CLAUDE.md; its method files become the engine's.
    ...(copied ? [
      `- DEV_OS's engine files in place of the older copy's: ${copied.replaced.length} of its method files are now the engine's (the diff shows each)${copied.removed.length > 0 ? `, and these it no longer ships are removed: ${named(copied.removed)}` : ""}. Your documents, fences, reviews and carry-forwards stay as they are.`,
      `- \`devos/project.json\`: the ${copied.settings.length} setting${copied.settings.length === 1 ? "" : "s"} of your \`devos.config.json\` that differ from DEV_OS's defaults${copied.settings.length > 0 ? ` (${named(copied.settings)})` : ""}. \`devos.config.json\` is generated from it now.`,
      ...(copied.left.length > 0 ? [`- Left out of your \`devos.config.json\`: ${named(copied.left)}. The builder's and reviewer's surfaces are DEV_OS's.`] : []),
      ...(copied.setup.length > 0 ? [`- \`docs/setup-items.json\`: the ${copied.setup.length} setting${copied.setup.length === 1 ? "" : "s"} of your own from your \`devos/setup.json\` (${named(copied.setup)}), which DEV_OS's does not list. The setup check reads them with DEV_OS's (PR-97).`] : []),
      `- Your precedents file is kept at \`${COPY_PRECEDENTS}\` for reference. DEV_OS's rulings bind from now on, with your PR-01; carry over any ruling of your own you still need.`,
    ] : handed ? [
      `- DEV_OS's engine files, back in the project it handed over${handed.engine ? ` (engine ${handed.engine})` : ""}: its scripts, guards, workflows and agent settings, beside your own. \`docs/method/\` is the engine's again, with your PR-01.`,
      "- Your plan stays as it is: the documents in `docs/`, `devos/project.json` with the agents chosen at setup, and `devos/answers.json`, which keeps the handover as history. `SETUP.md` now lists what the cycle needs, and `README.md` says DEV_OS builds the project.",
      ...(handed.accepted.length > 0 ? [`- The tasks ticked as built after the handover: ${handed.accepted.map((task) => `\`${task}\``).join(", ")}. DEV_OS accepts them unreviewed (PR-84): each has \`docs/reviews/<task>-a0.md\`, and its row in \`docs/PHASES.md\` says \`PASS a0\`.`] : []),
    ] : [
      "- DEV_OS's engine files, beside your own. Your CI stays; when you have a `ci.yml`, DEV_OS's runs as `.github/workflows/devos-ci.yml`.",
      requestOnly
        ? "- DEV_OS's documents in `docs/`: the scope with what exists as its baseline and the open work under `## Open, not planned`, the phases with `T01` only, and fence `T01`, which makes DEV_OS's checks run on the code as it is."
        : "- DEV_OS's documents in `docs/`: the scope with what exists as its baseline, the phases of the open work, and fence `T01`, which makes DEV_OS's checks run on the code as it is.",
      requestOnly
        ? `- The plan: only what you ask for${brief.stage === "production" ? ", as for every project in production" : ""}. After \`T01\`, each task comes from your change request (the "Dev OS change request" form).`
        : "- The plan: the project's open work. After `T01`, the cycle builds the phases in `docs/PHASES.md`.",
    ]),
    ...(moved.length > 0 ? [
      `- Your files with DEV_OS's names, moved aside in this branch's first commit so nothing is lost: ${moved.slice(0, 20).map((move) => `${code(move.from)} → ${code(move.to)}${move.untracked === true ? " (it was not in git: this is the copy from the computer that adopted the project)" : typeof move.case === "string" ? ` (its name differed from DEV_OS's ${code(move.case)} only in letter case)` : ""}`).join(", ")}${moved.length > 20 ? ` and ${moved.length - 20} more` : ""}. ${handed ? "DEV_OS's own files take their places." : "DEV_OS's documents carry over what still holds from them."} \`${ASIDE}/\` stays for reference: delete it when you no longer need it.`,
      ...(moved.some((move) => move.untracked === true) ? ["- The files that were not in git left the adopting computer's checkout once this branch was committed, and are kept on that computer under `~/.devos/adopt/`, so pulling this merge cannot overwrite them."] : []),
      ...(settingsMoved ? [`- Your Claude Code settings are at ${code(settingsMoved.to)}. Copy what you still need into \`.claude/settings.local.json\`, which Claude Code reads beside DEV_OS's \`.claude/settings.json\`; leave out anything that loosens DEV_OS's permissions.`] : []),
    ] : []),
    `- \`devos/baseline.json\`: the guards' findings on the code as it is${guards.length > 0 ? ` (${guards.join(", ")})` : ""}. New or changed code must pass them.`,
    copied ? "- `CLAUDE.md` stays as it is."
      : handed ? "- `CLAUDE.md`: the reviewer's rules for this project, written from its plan, after your own text when you have one."
        : "- `CLAUDE.md`: your own text first, then DEV_OS's rules between marked lines.",
    ...(deploy === "own" ? ["- Your deploy stays as it is: DEV_OS never deploys."] : []),
    ...(deploy === "vercel" ? ["- DEV_OS deploys `main` to Vercel at the gates you sign (`devos-deploy.yml`). Turn off Vercel's own Git deploys of `main` before you merge, or both deploy it."] : []),
    ...(gated > 0 ? [`- In production, a task that changes your deploy, schema, sign-in or payment files stops for your review and merge (${gated} path${gated === 1 ? "" : "s"}, \`reviewer.human_gate_paths_extra\` in \`devos/project.json\`).`] : []),
    "",
    "## Before you merge",
    "",
    `The settings the cycle needs, by name only${ownSetup ? "" : " (`SETUP.md` has the steps)"}:`,
    "",
    ...items.map((item) => `- ${item.title}: ${item.names.map((name) => `\`${name}\``).join(", ")}`),
    "",
    ...(copied ? ["Merge it between tasks: with no task branch open and no `devos-cycle` run going. Until it is merged, the older copy's own runner still works on `main`, and its supervisor can start a cycle.", ""] : []),
    "## After you merge",
    "",
    copied ? "The cycle goes on with the next open task in `docs/PHASES.md`: the supervisor starts it within half an hour, or start it at once from the Actions tab (`devos-cycle`)."
      : handed ? (handed.resume
        ? `The cycle resumes from \`${handed.resume}\`, the first open task in \`docs/PHASES.md\`: the supervisor starts it within half an hour, or start it at once from the Actions tab (\`devos-cycle\`).`
        : "Every task in `docs/PHASES.md` is built: a change request (the \"Dev OS change request\" form) plans the next.")
        : `The supervisor starts \`T01\` within half an hour, or start it at once from the Actions tab (\`devos-cycle\`). ${requestOnly ? "After it, a change request (the \"Dev OS change request\" form) plans each next task." : "After it, the cycle goes on with the next open task in `docs/PHASES.md`."}`,
    "",
    "The full brief, with its risks and personal data, stays on the computer that ran `devos adopt`.",
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * Push `devos/adopt`, open its pull request into main, and set the repository up for the cycle, as devos init does
 * for a new one: the keys by name, the variables, the labels, and Actions allowed to create and approve pull
 * requests. The repository's own Wiki, Projects and default workflow permissions stay as they are, and no cycle is
 * started: it starts once the developer merges. `tree` is a worktree on `devos/adopt`. Run again, it only does what
 * is missing.
 */
export async function adoptPublish(folder, tree, { read = lineReader(process.stdin), exec = hubExec, slug, visibility, brief, md } = {}) {
  const keys = new Map();
  // E82: before any key is asked or anything pushed, GitHub's main as it is now is in devos/adopt.
  const caught = await catchUp(folder, tree, { read, exec });
  if (caught !== null) return caught;
  try {
    const answers = JSON.parse(readFileSync(plainFile(tree, "devos/answers.json"), "utf8"));
    const setup = JSON.parse(readFileSync(plainFile(tree, "devos/setup.json"), "utf8"));
    const items = setupItems(setup, answers, tree);
    const wanted = neededKeys(setup, answers, projectAgents(tree));
    // Keys and variables already on the repository keep their values: without their names, nothing goes on.
    const listed = secretNamesOnRepo(folder, slug);
    const variableRows = run("gh", ["variable", "list", "--repo", slug, "--json", "name"], { cwd: folder, timeout: 120000 });
    let existing = null;
    try {
      if (variableRows && variableRows.status === 0) existing = new Set(JSON.parse(variableRows.stdout).map((row) => row.name));
    } catch {
      existing = null;
    }
    if (!listed || !existing) {
      console.log(`devos: GitHub did not list the keys and variables already on ${slug}; check that your gh account administers it (devos doctor), then run devos adopt --publish ${folder}`);
      return 1;
    }
    const present = wanted.filter((key) => listed.has(key.name)).map((key) => key.name);
    const needed = wanted.filter((key) => !listed.has(key.name));
    const current = run("gh", ["api", `repos/${slug}/actions/permissions/workflow`, "--jq", ".default_workflow_permissions"], { cwd: folder, timeout: 120000 });
    const defaults = String(current?.stdout ?? "").trim();
    if (!current || current.status !== 0 || !["read", "write"].includes(defaults)) {
      console.log(`devos: GitHub did not show ${slug}'s workflow permissions; check that your gh account administers it (devos doctor), then run devos adopt --publish ${folder}`);
      return 1;
    }
    // E71: the page's Keys step lists every key the cycle needs, those already on GitHub too, and the values the
    // project's host keeps (Vercel's Production variables): names only, never a value.
    onStep(read, "keys");
    uiAt("keys", {
      keys: wanted.map((key) => ({ name: key.name, where: key.where ?? "", optional: Boolean(key.optional), present: listed.has(key.name) })),
      host: items.filter((item) => item.kind === "vercel").map((item) => ({ title: item.title, names: item.names, steps: item.steps ?? [] })),
    });
    if (interactive(read)) {
      console.log("Keys the cycle needs (typed once, hidden; they go only to GitHub):");
      for (const key of needed) console.log(`- ${key.name} — ${key.where}`);
      for (let index = 0; index < needed.length; index += 1) {
        const key = needed[index];
        uiAsk({
          kind: "key",
          name: key.name,
          where: key.where,
          optional: Boolean(key.optional),
          file: Boolean(key.file),
          index,
          total: needed.length,
          step: "keys",
        });
        const source = read.raw ?? read;
        const value = key.file ? await readFileKey(key.name, source, process.stdout) : await secret(source, process.stdout, `${key.name} (Enter to skip)`);
        if (value === null || value === undefined) return 1;
        if (value !== "") keys.set(key.name, value);
      }
    }
    const variables = [...items.filter((item) => item.kind === "variable").flatMap((item) => item.names), ...(answers.registry_link === true ? ["DEVOS_REPORTING"] : [])]
      .filter((name) => !existing.has(name));
    const upload = needed.filter((key) => keys.has(key.name)).map((key) => key.name);
    const later = needed.filter((key) => !keys.has(key.name)).map((key) => key.name);
    const ready = [
      `Ready to push ${ADOPT_BRANCH} to ${slug} (${visibility === "public" ? "public" : "private"}) and open its pull request into main.`,
      `On ${slug}: GitHub Actions may create and approve pull requests. The cycle needs it, and it applies to every workflow of the repository, yours too. Your workflows' default permissions stay ${defaults}.`,
      `Labels: ${FORM_LABELS.map(([name]) => name).join(", ")}. Variables: ${variables.length > 0 ? variables.join(", ") : "none"}.`,
      ...(present.length > 0 ? [`Keys already on ${slug}, which the cycle will use: ${present.join(", ")}.`] : []),
      `Keys to upload: ${upload.length > 0 ? upload.join(", ") : "none"}; to set later: ${later.length > 0 ? later.join(", ") : "none"}.`,
    ];
    for (const line of ready) console.log(line);
    // Only a yes typed now pushes: lines typed while the documents were written are dropped first.
    if (process.stdin.isTTY && typeof read.drain === "function") read.drain();
    onStep(read, "publish");
    // E72: the page draws the push as one card from these names and counts; the lines above stay the terminal's.
    const summary = { slug, visibility: visibility === "public" ? "public" : "private", branch: ADOPT_BRANCH, defaults, labels: FORM_LABELS.map(([name]) => name), variables, present, upload, later };
    showOnPage(read, { form: "confirm", title: "Push and open the pull request?", text: ready, summary, yes: "yes", no: "no", yesLabel: "Push and open the pull request", noLabel: "Keep the branch on this computer" });
    process.stdout.write("Type yes to push and open the pull request, or anything else to keep the branch on this computer: ");
    const go = await read();
    if (go === null) {
      console.log("devos: input ended; nothing was pushed");
      return 1;
    }
    if (go.trim().toLowerCase() !== "yes") {
      console.log(`devos: nothing was pushed; ${ADOPT_BRANCH} stays on this computer. Run devos adopt --publish ${folder} when ready.`);
      uiAt("finish", { result: { pushed: false, branch: ADOPT_BRANCH, command: `devos adopt --publish ${folder}` } });
      return 0;
    }
    uiAt("publish");

    const pushed = run("git", ["push", "-u", "origin", ADOPT_BRANCH], { cwd: folder, timeout: 120000 });
    if (!pushed || pushed.status !== 0) {
      const stderr = String(pushed?.stderr ?? "");
      if (stderr) process.stderr.write(stderr.endsWith("\n") ? stderr : `${stderr}\n`);
      console.log(/\[rejected\]|non-fast-forward|fetch first/i.test(stderr)
        ? `devos: ${slug} already has a branch ${ADOPT_BRANCH} with other commits; nothing was overwritten. Delete it on GitHub, then run devos adopt --publish ${folder}`
        : `devos: git could not push ${ADOPT_BRANCH} to ${slug}; run devos adopt --publish ${folder} once it can`);
      return 1;
    }
    // An open pull request from this repository's own devos/adopt, at the commit just pushed; a fork's is never it.
    const sha = exec("git", ["rev-parse", ADOPT_BRANCH], folder)?.stdout?.trim() ?? "";
    const open = run("gh", ["pr", "list", "--repo", slug, "--head", ADOPT_BRANCH, "--state", "open", "--json", "url,headRefOid,isCrossRepository"], { cwd: folder, timeout: 120000 });
    let url = "";
    try {
      url = JSON.parse(String(open?.stdout ?? "").trim() || "[]").find((pull) => pull.isCrossRepository === false && pull.headRefOid === sha)?.url ?? "";
    } catch {
      url = "";
    }
    if (!url) {
      let guards = [];
      try {
        guards = Object.keys(JSON.parse(readFileSync(plainFile(tree, BASELINE), "utf8")).guards ?? {});
      } catch {
        guards = [];
      }
      // A handed-over project's SETUP.md was DEV_OS's, and the branch's lists the cycle's settings.
      const ownSetup = !answers.adopted?.handover && ok(exec("git", ["cat-file", "-e", "HEAD:SETUP.md"], folder));
      const bodyFile = path.join(stagingFolder(slug), "pull-request.md");
      let gated = 0;
      try {
        const list = JSON.parse(readFileSync(plainFile(tree, "devos/project.json"), "utf8"))?.reviewer?.human_gate_paths_extra;
        gated = Array.isArray(list) ? list.length : 0;
      } catch {
        gated = 0;
      }
      writeFileSync(bodyFile, adoptPullBody(brief, md, { items, guards, ownSetup, deploy: answers.deploy, gated, copy: answers.adopted?.copy ?? null, handover: answers.adopted?.handover ?? null, aside: answers.adopted?.aside ?? null, plan: answers.adopted?.plan ?? "" }));
      const made = run("gh", ["pr", "create", "--repo", slug, "--base", "main", "--head", ADOPT_BRANCH, "--title", pullTitle(brief.name), "--body-file", bodyFile], { cwd: folder, timeout: 120000 });
      if (!made || made.status !== 0) {
        console.log(`devos: GitHub did not open the pull request for ${ADOPT_BRANCH}; it is pushed, so open it on GitHub or run devos adopt --publish ${folder}`);
        return 1;
      }
      url = String(made.stdout ?? "").trim().split(/\r?\n/).pop() ?? "";
    }
    console.log(`devos: the pull request is ${url}`);

    const allowed = run("gh", ["api", "-X", "PUT", `repos/${slug}/actions/permissions/workflow`, "-f", `default_workflow_permissions=${defaults}`, "-F", "can_approve_pull_request_reviews=true"], { cwd: folder, timeout: 120000 });
    if (!allowed || allowed.status !== 0) {
      console.log(`devos: GitHub did not let Actions create and approve pull requests on ${slug}; an organisation setting may forbid it (Settings → Actions → General → Workflow permissions). Allow it, then run devos adopt --publish ${folder}`);
      return 1;
    }
    for (const [name, color, description] of FORM_LABELS) {
      const label = run("gh", ["label", "create", name, "--color", color, "--description", description, "--force", "--repo", slug], { cwd: folder, timeout: 120000 });
      if (!label || label.status !== 0) {
        console.log(`devos: GitHub did not create the label ${name} on ${slug}; run devos adopt --publish ${folder}`);
        return 1;
      }
    }
    for (const item of items) {
      if (item.kind !== "variable") continue;
      for (const name of item.names) {
        if (existing.has(name)) continue;
        const set = run("gh", ["variable", "set", name, "--body", String(item.value), "--repo", slug], { cwd: folder, timeout: 120000 });
        if (!set || set.status !== 0) {
          console.log(`devos: GitHub did not set the variable ${name} on ${slug}; run devos adopt --publish ${folder}`);
          return 1;
        }
      }
    }
    for (const [name, value] of switchVariables(projectAgents(tree))) {
      if (existing.has(name)) continue;
      const set = run("gh", ["variable", "set", name, "--body", value, "--repo", slug], { cwd: folder, timeout: 120000 });
      if (!set || set.status !== 0) {
        console.log(`devos: GitHub did not set the variable ${name} on ${slug}; run devos adopt --publish ${folder}`);
        return 1;
      }
    }
    if (answers.registry_link === true && !existing.has("DEVOS_REPORTING")) {
      const set = run("gh", ["variable", "set", "DEVOS_REPORTING", "--body", "on", "--repo", slug], { cwd: folder, timeout: 120000 });
      if (!set || set.status !== 0) {
        console.log(`devos: GitHub did not set the variable DEVOS_REPORTING on ${slug}; run devos adopt --publish ${folder}`);
        return 1;
      }
    }
    if (answers.registry_link === true && !existing.has("DEVOS_STATE")) {
      const set = run("gh", ["variable", "set", "DEVOS_STATE", "--body", "on", "--repo", slug], { cwd: folder, timeout: 120000 });
      if (!set || set.status !== 0) {
        console.log(`devos: GitHub did not set the variable DEVOS_STATE on ${slug}; run devos adopt --publish ${folder}`);
        return 1;
      }
    }
    for (const key of needed) {
      if (keys.has(key.name)) continue;
      if (!key.optional) console.log(`gh secret set ${key.name} --repo ${slug}`);
    }
    for (const key of needed) {
      if (!keys.has(key.name)) continue;
      const value = keys.get(key.name);
      keys.delete(key.name);
      const set = run("gh", ["secret", "set", key.name, "--repo", slug], { cwd: folder, input: value, timeout: 120000 });
      if (!set || set.status !== 0) {
        console.log(`devos: GitHub did not take the key ${key.name}; set it with gh secret set ${key.name} --repo ${slug}`);
        return 1;
      }
      console.log(`uploaded ${key.name}`);
    }

    const secretList = run("gh", ["secret", "list", "--repo", slug, "--json", "name"], { cwd: folder, timeout: 120000 });
    const variableList = run("gh", ["variable", "list", "--repo", slug, "--json", "name,value"], { cwd: folder, timeout: 120000 });
    let names;
    let values;
    try {
      names = new Set(JSON.parse(secretList.stdout).map((row) => row.name));
      values = {};
      for (const row of JSON.parse(variableList.stdout)) values[row.name] = row.value;
    } catch {
      console.log(`devos: GitHub did not list ${slug}'s keys and variables; run devos adopt --publish ${folder}`);
      return 1;
    }
    const secretsJson = {};
    for (const name of secretNames(setup)) secretsJson[name] = names.has(name) ? "1" : "";
    const env = { ...process.env, SECRETS_JSON: JSON.stringify(secretsJson), VARS_JSON: JSON.stringify(values) };
    delete env.VERCEL_TOKEN;
    delete env.VERCEL_ORG_ID;
    delete env.VERCEL_PROJECT_ID;
    const check = spawnSync(process.execPath, ["scripts/devos/setup-check.mjs", "--for", "cycle"], { cwd: tree, encoding: "utf8", windowsHide: true, env });
    if (check.stdout) process.stdout.write(check.stdout);
    // E71: what the page's last step shows. Names only: setup-check prints no value.
    const host = items.filter((item) => item.kind === "vercel").map((item) => ({ title: item.title, names: item.names, steps: item.steps ?? [] }));
    if (check.status !== 0) {
      console.log(`devos: the cycle still needs settings (SETUP.md on ${ADOPT_BRANCH} names them); add them before you merge, then run devos adopt --publish ${folder} to check again`);
      const missing = String(check.stdout ?? "").split(/\r?\n/).filter((line) => line.startsWith("MISSING ")).map((line) => line.slice(8).trim());
      uiAt("finish", { result: { pushed: true, pr: url, slug, ready: false, missing, later, host, command: `devos adopt --publish ${folder}` } });
      return 1;
    }
    console.log(`devos: ${slug} is ready for DEV_OS. Review the pull request and merge it: ${url}`);
    const handed = answers.adopted?.handover;
    const first = answers.adopted?.copy ? "your next open task" : handed ? String(handed.resume ?? "") : "T01";
    console.log(first
      ? `devos: after the merge, the supervisor starts ${first} within half an hour, or start it at once with: gh workflow run devos-cycle.yml --repo ${slug}`
      : "devos: after the merge, every task in docs/PHASES.md is built; a change request (the Dev OS change request form) plans the next");
    // E88 (PR-111): what comes after T01, by the plan chosen.
    const plan = answers.adopted?.copy || handed ? "" : answers.adopted?.plan ?? "";
    if (plan === "request-only") console.log("devos: the plan is only what you ask for: after T01, each task comes from your change request (the Dev OS change request form)");
    if (plan === "open") console.log("devos: the plan is the project's open work: after T01, the cycle goes on with the next open task in docs/PHASES.md");
    uiAt("finish", { result: { pushed: true, pr: url, slug, ready: true, first, start: first ? `gh workflow run devos-cycle.yml --repo ${slug}` : "", later, host, ...(plan ? { plan } : {}) } });
    return 0;
  } finally {
    keys.clear();
  }
}

/** `devos adopt --publish [folder]`: the pull request and setup for a `devos/adopt` branch made earlier. */
export async function adoptPublishCommand(folder, { read = lineReader(process.stdin), exec = hubExec } = {}) {
  const top = gitTop(folder, exec);
  if (top.error) {
    console.log(top.error);
    return 1;
  }
  // E82: a main behind GitHub's does not stop the push: the branch takes GitHub's new commits first (catchUp).
  const survey = surveyProject(folder, { exec, behindStops: false });
  if (!survey.ready) {
    console.log(surveyLines(survey).join("\n"));
    return 1;
  }
  const slug = survey.repository.slug;
  if (!ok(exec("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${ADOPT_BRANCH}`], folder))) {
    console.log(`devos: ${folder} has no branch ${ADOPT_BRANCH}; run devos adopt ${folder} first`);
    return 1;
  }
  // E82: devos's commits are on the branch, past main; a merge of GitHub's main (or the developer's own fix) may follow
  // them, and the brief's commit is one the branch grew from (the files moved aside come first, when there are any).
  const subjects = lines(exec("git", ["log", "--first-parent", "--format=%s", `refs/heads/main..refs/heads/${ADOPT_BRANCH}`], folder)?.stdout);
  if (!subjects.some((subject) => subject.startsWith("DEV_OS adopt: "))) {
    console.log(`devos: ${ADOPT_BRANCH} in ${folder} was not made by devos adopt; delete it (git branch -D ${ADOPT_BRANCH}), then run devos adopt ${folder}`);
    return 1;
  }
  const staging = stagingFolder(slug);
  let brief = null;
  let md = "";
  try {
    const confirmed = JSON.parse(readFileSync(path.join(staging, "brief", "confirmed.json"), "utf8"));
    if (confirmed.repository === slug && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(String(confirmed.head)) && ok(exec("git", ["merge-base", "--is-ancestor", confirmed.head, `refs/heads/${ADOPT_BRANCH}`], folder))) {
      brief = JSON.parse(readFileSync(path.join(staging, "brief", "brief.json"), "utf8"));
      md = readFileSync(path.join(staging, "brief", "brief.md"), "utf8");
    }
  } catch {
    brief = null;
  }
  if (!brief) {
    console.log(`devos: the brief ${ADOPT_BRANCH} was made from is no longer on this computer; delete the branch (git branch -D ${ADOPT_BRANCH}), then run devos adopt ${folder}`);
    return 1;
  }
  const tree = path.join(staging, "tree");
  rmSync(tree, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  exec("git", ["worktree", "prune"], folder);
  if (!ok(exec("git", ["worktree", "add", "-q", tree, ADOPT_BRANCH], folder))) {
    console.log(`devos: git could not check out ${ADOPT_BRANCH} in ${tree}; is it checked out somewhere else?`);
    return 1;
  }
  // Ctrl-C at a question ends the process: the worktree goes, the branch stays.
  const removeTree = () => {
    exec("git", ["worktree", "remove", "--force", "--force", tree], folder);
    exec("git", ["worktree", "prune"], folder);
  };
  const onSignal = (signal) => process.exit(signal === "SIGINT" ? 130 : 143);
  process.on("exit", removeTree);
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  try {
    return await adoptPublish(folder, tree, { read, exec, slug, visibility: survey.repository.visibility, brief, md });
  } catch (error) {
    console.log(`devos: ${String(error?.message ?? error).replace(/^devos: /, "")}`);
    console.log(`devos: ${ADOPT_BRANCH} is kept; run devos adopt --publish ${folder} again`);
    return 1;
  } finally {
    process.off("exit", removeTree);
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    removeTree();
  }
}

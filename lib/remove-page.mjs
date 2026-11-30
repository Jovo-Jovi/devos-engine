// The project page's Remove DEV_OS (E90b): the button runs devos remove (E90) in the project's folder, in its two runs.
// 1. While DEV_OS is in the files: the plan (devos remove --plan --json), then, once the repository's name is typed,
//    devos remove --yes: a pull request, and the cycle paused. The documents stay unless the page asks for them too.
// 2. Once that pull request is merged on GitHub, this folder is brought up to date (git pull --ff-only), and the plan is
//    what DEV_OS left on this computer and on GitHub; the name typed again runs devos remove --yes, which keeps the keys
//    of the project's services (devos remove in a terminal asks about them).
// Each step reads the plan again and refuses when it is not the one the page showed. Names only: no key is read.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { engineRoot } from "./engine.mjs";
import { hubExec } from "./hub.mjs";
import { REMOVE_BRANCH, slugOf } from "./remove.mjs";

const PLAN_TIMEOUT = 120000;
const REMOVE_TIMEOUT = 600000;
export const REMOVE_PHASES = ["files", "github"];

function runNode(args, cwd, timeout) {
  return spawnSync(process.execPath, args, { cwd, encoding: "utf8", timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
}

function lastLines(result) {
  return `${result?.stdout ?? ""}\n${result?.stderr ?? ""}`.split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean).slice(-20);
}

/** The url of a pull request from `head` in the repository, in the state asked (open or merged), or "". */
function pullFrom(slug, head, state, exec) {
  const listed = exec("gh", ["pr", "list", "--repo", slug, "--head", head, "--state", state, "--json", "url", "--jq", ".[].url"]);
  if (!listed || listed.status !== 0) return "";
  return listed.stdout.split(/\r?\n/).map((line) => line.trim()).find((line) => /^https:\/\/github\.com\//.test(line)) ?? "";
}

/**
 * What removing DEV_OS from the folder would do now: devos remove's plan, the repository, and, when the removal's
 * branch is on this computer already (`pending`), its pull request on GitHub, open or merged; `notes` are what gh could
 * not read.
 */
export function removalPlan(folder, { documents = false } = {}, root = engineRoot(), node = runNode, exec = hubExec) {
  const result = node([path.join(root, "bin", "devos.mjs"), "remove", folder, "--plan", "--json", ...(documents ? ["--with-documents"] : [])], folder, PLAN_TIMEOUT);
  let plan = null;
  try {
    plan = result && result.status === 0 ? JSON.parse(result.stdout) : null;
  } catch {
    plan = null;
  }
  if (!plan || !REMOVE_PHASES.includes(plan.phase)) return { ok: false, error: lastLines(result).at(-1) ?? "devos remove could not read the project.", output: lastLines(result) };
  const repository = slugOf(folder);
  const branch = exec("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${REMOVE_BRANCH}`], folder);
  const pending = plan.phase === "files" && Boolean(branch && branch.status === 0);
  let pull = "";
  let merged = false;
  if (pending && repository) {
    pull = pullFrom(repository, REMOVE_BRANCH, "open", exec);
    if (!pull) {
      pull = pullFrom(repository, REMOVE_BRANCH, "merged", exec);
      merged = Boolean(pull);
    }
  }
  // What gh could not read (devos remove says it on stderr), for the page to show beside the plan.
  const notes = String(result.stderr ?? "").split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith("devos: "));
  return { ok: true, repository, plan, pending, pull, merged, notes };
}

/** devos remove --yes in the folder, after the repository's name is typed and the plan is still the one shown. */
export function removeFromPage(folder, { phase, name, documents = false }, root = engineRoot(), node = runNode, exec = hubExec) {
  const repository = slugOf(folder);
  if (!repository) return { ok: false, error: "This project has no GitHub repository (git remote origin). Remove DEV_OS in a terminal: devos remove --local." };
  if (String(name ?? "").trim().toLowerCase() !== repository.toLowerCase()) return { ok: false, error: `Type the repository's name, ${repository}, to say yes.` };
  const now = removalPlan(folder, { documents }, root, node, exec);
  if (!now.ok) return { ok: false, error: now.error, output: now.output };
  if (now.plan.phase !== phase) return { ok: false, error: "What removing DEV_OS does has changed since the page read it. Read it again." };
  if (now.pending) return { ok: false, error: "The pull request that removes DEV_OS is made already: merge it on GitHub, then bring this folder up to date." };
  const result = node([path.join(root, "bin", "devos.mjs"), "remove", folder, "--yes", ...(phase === "files" && documents ? ["--with-documents"] : [])], folder, REMOVE_TIMEOUT);
  const output = lastLines(result);
  if (!result || result.status !== 0) return { ok: false, error: output.at(-1) ?? "devos remove did not finish.", output };
  if (phase === "files") {
    return {
      ok: true,
      pull: pullFrom(repository, REMOVE_BRANCH, "open", exec),
      message: "The pull request that removes DEV_OS is open on GitHub, and the cycle is paused. Merge it there, then bring this folder up to date here: the page then shows what DEV_OS left.",
      output,
    };
  }
  const services = now.plan.github?.services ?? [];
  const kept = services.length > 0 ? ` The keys of your services stay (${services.join(", ")}): devos remove in a terminal asks about them.` : "";
  return { ok: true, pull: "", message: `What DEV_OS left on this computer and on ${repository} is deleted.${kept}`, output };
}

/** Once the removal's pull request is merged, this folder fast-forward only; DEV_OS's files then leave it. */
export function removalPull(folder, exec = hubExec) {
  const repository = slugOf(folder);
  if (!repository) return { ok: false, error: "This project has no GitHub repository (git remote origin)." };
  if (!pullFrom(repository, REMOVE_BRANCH, "merged", exec)) return { ok: false, error: "The pull request that removes DEV_OS is not merged yet: merge it on GitHub first." };
  const current = exec("git", ["branch", "--show-current"], folder);
  if (!current || current.status !== 0 || current.stdout.trim() === "" || current.stdout.trim() === REMOVE_BRANCH) {
    return { ok: false, error: `Switch this folder to its default branch first; it is on ${current?.stdout.trim() || "no branch"}.` };
  }
  const pulled = exec("git", ["pull", "--ff-only"], folder);
  if (!pulled || pulled.status !== 0) return { ok: false, error: "git pull --ff-only did not finish. The folder may have changes of its own: open it in a terminal and run git status." };
  return { ok: true, message: "This folder is up to date with GitHub, and DEV_OS's files are gone from it. Below is what DEV_OS left on this computer and on GitHub." };
}

// guard:scope — a task changes only what its fence's `- Paths:` line names (PR-58), plus its report,
// `docs/SESSION_CONTEXT.md`, `docs/DEVELOPMENT_JOURNAL.md` and a lockfile beside an allowed manifest.
// The change is the task branch against the base (`origin/<base>...HEAD`; the local loop sets
// DEVOS_SCOPE_BASE) plus the working tree, so every attempt and stage counts. Paths no builder may
// change are the surface guard's (guard-surfaces.mjs), and the runner's own files (docs/PHASES.md,
// reviews, fences, usage) are not the task's. N/A outside a task run (no TASK) and for a fence
// written before PR-58 (no Paths line). PR-77: a task never deletes the README.md its base has. PR-81: the files of
// the media its `- Media:` line names are the runner's. PR-119: a reissued fence never makes the branch's own work
// outside: a file an earlier version of the fence allowed, and that the branch changed before the reissue, stays
// allowed, even when the new `- Paths:` drops it. Only those exact files, never a glob's other files. The versions
// are read up to a trusted head only: publish's DEVOS_SCOPE_TRUSTED, or the work job's REMOTE_HEAD (the branch as it
// was on GitHub, before this run's builder). With neither, as in the local loop, nothing is kept.
import { execFileSync } from "node:child_process";
import { exists, read, result, ROOT } from "./lib.mjs";
import { changedPaths, config, matchesAny } from "../devos/lib.mjs";
import { fenceMedia, fencePaths, inScope, mediaItems } from "../devos/fence-check.mjs";
import { isMethodFence } from "../devos/skills.mjs";

/**
 * PR-119: the files a reissued fence keeps. Each commit up to the trusted head that changed the fence (oldest first) is
 * a reissue; a file the branch had changed just before it is kept when the version it replaced allowed it, or kept it.
 * The fence's versions there are the runner's own: publish refuses a bundle with any commit that changes docs/fences/,
 * even one a later commit undoes (verify (d)), and the bundle under check is past the trusted head.
 */
export function keptFiles(base, rel, task, trusted = process.env.DEVOS_SCOPE_TRUSTED || process.env.REMOTE_HEAD || "") {
  if (!trusted) return new Set();
  const git = (args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  let kept = new Set();
  try {
    const reissues = git(["log", "--format=%H", "--reverse", `${base}..${trusted}`, "--", rel]).split(/\s+/).filter(Boolean);
    for (const commit of reissues) {
      let before = "";
      try { before = git(["show", `${commit}^:${rel}`]); } catch { before = ""; }
      const allowed = fencePaths(before) ?? [];
      const changed = git(["diff", "--name-only", "--no-renames", "-z", `${base}...${commit}^`]).split("\0").filter(Boolean);
      kept = new Set(changed.filter((file) => kept.has(file) || inScope(file, allowed, task)));
    }
  } catch {
    return new Set();
  }
  return kept;
}

function baseHas(base, file) {
  try {
    execFileSync("git", ["cat-file", "-e", `${base}:${file}`], { cwd: ROOT, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export default function scope() {
  const task = process.env.TASK ?? "";
  if (!/^T\d{2}$/.test(task)) return result("N/A", [], "no task in this run");
  const rel = `docs/fences/${task}.md`;
  if (!exists(rel)) return result("N/A", [], `no ${rel}`);
  const text = read(rel);
  const paths = fencePaths(text);
  if (paths === null) return result("N/A", [], `${rel} has no - Paths: line`);
  const cfg = config();
  // The local loop compares with its local base branch (DEVOS_SCOPE_BASE); the cycle with origin/<base>.
  const base = process.env.DEVOS_SCOPE_BASE || `origin/${cfg.base_branch ?? "main"}`;
  let committed;
  try {
    // The paths as they are (-z) and both paths of a rename (--no-renames): a move out of the Paths is outside them.
    committed = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).split("\0").filter(Boolean);
  } catch {
    return result("FAIL", [`cannot compare the branch with ${base}: fetch it (git fetch origin ${cfg.base_branch ?? "main"})`]);
  }
  const surfaces = cfg.surfaces ?? {};
  const deny = (isMethodFence(text) ? surfaces.builder_method?.deny : surfaces.builder?.deny) ?? [];
  const skip = [...(surfaces.ignore ?? []), ...deny, "docs/PHASES.md"];
  const changed = [...new Set([...committed, ...changedPaths()])].filter((file) => !matchesAny(file, skip)).sort();
  // PR-81: the files of the media the fence names are made by the runner before the builder.
  const named = fenceMedia(text) ?? [];
  const made = (mediaItems() ?? []).filter((item) => named.includes(item.id)).map((item) => item.file);
  const beyond = changed.filter((file) => !inScope(file, paths, task) && !made.includes(file));
  const keep = beyond.length ? keptFiles(base, rel, task) : new Set();
  const kept = beyond.filter((file) => keep.has(file));
  const outside = beyond.filter((file) => !keep.has(file));
  const findings = outside.map((file) => `${file} — outside the Paths of ${rel}`);
  if (!exists("README.md") && baseHas(base, "README.md")) findings.push("README.md — deleted; the product README is never deleted (PR-77)");
  const list = kept.length > 20 ? `${kept.slice(0, 20).join(", ")} and ${kept.length - 20} more` : kept.join(", ");
  const note = `${changed.length} changed path(s), ${paths.length} Paths entr${paths.length === 1 ? "y" : "ies"} in ${rel}${kept.length ? `; kept from an earlier version of the fence (PR-119): ${list}` : ""}`;
  return result(findings.length ? "FAIL" : "PASS", findings, note);
}

// guard:deps — the dependency gate (PR-85), Node first. In a task run, the task branch against the base
// (`origin/<base>...HEAD`; the local loop sets DEVOS_SCOPE_BASE) plus the working tree:
// - every package a manifest (`package.json`) gains is named on the fence's `- Dependencies:` line; a fence without
//   the line names none. A manifest the task creates (the scaffold) holds the stack's packages, and is not named;
// - when a manifest or a lockfile changed, the audit of the project's own package manager (npm, pnpm, yarn 1, yarn 2+
//   or bun, PR-112) finds no high or critical advisory (PR-113). Each one's JSON is read into the same list. A waiver
//   is the owner's: an entry of `guards.audit_waivers` in devos/project.json, the advisory's id (GHSA-…) with the
//   owner's recorded decision. A manager's own ignore setting (pnpm's `pnpm.auditConfig`) still applies;
// - an added package under a copyleft licence is a warning in the note, for the reviewer: it never fails.
// N/A outside a task run (no TASK), without the task's fence, and for a project that is not Node.
// PR-94: with DEVOS_GUARDS_NO_AUDIT=1 (publish's own run of the guards) the audit is not run here: no package manager
// runs on a branch's files in a job that holds tokens, and the work job's run of this guard has the audit.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { exists, P, read, result, ROOT } from "./lib.mjs";
import { changedPaths, config } from "../devos/lib.mjs";
import { fenceDependencies } from "../devos/fence-check.mjs";
import { packageManager } from "../devos/package-manager.mjs";

const SECTIONS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
// SPDX ids of the copyleft licences, strong and weak (GPL-3.0-only, AGPL-3.0, LGPL-2.1, MPL-2.0, EPL-2.0, …).
export const COPYLEFT = /\b(?:A?GPL|LGPL|MPL|EPL|EUPL|CDDL|OSL|SSPL|CPAL|CC-BY-SA)\b/i;
const BLOCKING = ["critical", "high"];
const MANIFEST = /(^|\/)package\.json$/;
const LOCKFILE = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?)$/;
const GHSA = /GHSA(?:-[0-9a-z]{4}){3}/i;
const VENDORED = /(^|\/)node_modules\//;

/** The package names a package.json text lists in any of its dependency sections. */
export function manifestNames(text) {
  const pkg = JSON.parse(text);
  const names = new Set();
  for (const section of SECTIONS) {
    const list = pkg?.[section];
    if (list && typeof list === "object" && !Array.isArray(list)) for (const name of Object.keys(list)) names.add(name);
  }
  return names;
}

/** A package's licence as its package.json states it ("" when it states none). */
export function licenceOf(pkg) {
  const one = (value) => (typeof value === "string" ? value : typeof value?.type === "string" ? value.type : "");
  if (pkg?.license !== undefined) return one(pkg.license);
  return Array.isArray(pkg?.licenses) ? pkg.licenses.map(one).filter(Boolean).join(" OR ") : "";
}

/** One advisory, whichever manager reported it: { name, severity, title, id, ids }; id is its GHSA id when known. */
function advisory(name, severity, title, ...keys) {
  const all = keys.filter((key) => key !== undefined && key !== null && key !== "").map(String);
  const ghsa = all.map((key) => GHSA.exec(key)?.[0]).find(Boolean) ?? "";
  return { name: String(name ?? "?"), severity: String(severity ?? "").toLowerCase(), title: String(title ?? "").trim(), id: ghsa || all[0] || "", ids: [...new Set([ghsa, ...all].filter(Boolean))] };
}

/** Each JSON line of an NDJSON stream (yarn), or null when a line is not JSON. */
function lines(text) {
  const out = [];
  for (const line of text.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)) {
    try {
      out.push(JSON.parse(line));
    } catch {
      return null;
    }
  }
  return out;
}

/**
 * The high and critical advisories of a package manager's audit JSON (PR-113): { advisories } or { error } when the
 * output is not its audit report. npm prints `vulnerabilities` (its `via` entries), pnpm `advisories`, yarn 1 NDJSON
 * `auditAdvisory` lines, yarn 2+ NDJSON `{ value, children }` lines (nothing when it finds none) and bun an object of
 * package names, each with its advisories. `status` is the audit's exit code.
 */
export function blockingAdvisories(stdout, { manager = "pnpm", berry = false, status = 0 } = {}) {
  const text = String(stdout ?? "");
  let found;
  if (manager === "yarn") {
    const items = lines(text);
    if (items === null) return { error: "its output is not JSON" };
    if (berry) {
      if (items.length === 0 && status !== 0) return { error: "no report in its output" };
      found = items.filter((item) => item?.children).map((item) => advisory(item.value, item.children.Severity, item.children.Issue, item.children.URL, item.children.ID));
    } else {
      const failed = items.find((item) => item?.type === "error");
      if (failed) return { error: String(failed.data ?? "an error") };
      if (!items.some((item) => item?.type === "auditSummary")) return { error: "no audit summary in its output" };
      found = items.filter((item) => item?.type === "auditAdvisory").map(({ data }) => advisory(data?.advisory?.module_name, data?.advisory?.severity, data?.advisory?.title, data?.advisory?.github_advisory_id, data?.advisory?.url, data?.advisory?.id));
    }
  } else {
    let report;
    try {
      report = JSON.parse(text);
    } catch {
      return { error: "its output is not JSON" };
    }
    if (!report || typeof report !== "object" || Array.isArray(report)) return { error: "no advisories in its output" };
    const said = typeof report.error?.message === "string" ? report.error.message : typeof report.error?.summary === "string" ? report.error.summary : typeof report.error?.code === "string" ? report.error.code : "";
    if (manager === "npm") {
      if (typeof report.vulnerabilities !== "object" || report.vulnerabilities === null) return { error: said || "no vulnerabilities in its output" };
      found = Object.values(report.vulnerabilities).flatMap((item) => (Array.isArray(item?.via) ? item.via : [])).filter((via) => via && typeof via === "object").map((via) => advisory(via.name, via.severity, via.title, via.url, via.source));
    } else if (manager === "bun") {
      if (said) return { error: said };
      if (Object.values(report).some((list) => !Array.isArray(list))) return { error: "no advisories in its output" };
      found = Object.entries(report).flatMap(([name, list]) => list.map((item) => advisory(name, item?.severity, item?.title, item?.url, item?.id)));
    } else {
      if (typeof report.advisories !== "object" || report.advisories === null) return { error: said || "no advisories in its output" };
      found = Object.values(report.advisories).map((item) => advisory(item?.module_name, item?.severity, item?.title, item?.github_advisory_id, item?.url, item?.id));
    }
  }
  const seen = new Set();
  const advisories = found
    .filter((item) => BLOCKING.includes(item.severity))
    .filter((item) => {
      const key = `${item.name}\0${item.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => BLOCKING.indexOf(a.severity) - BLOCKING.indexOf(b.severity) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { advisories };
}

/** The owner's waivers (PR-113): each entry of guards.audit_waivers with an id and a recorded decision. */
export function auditWaivers(cfg = config()) {
  const list = cfg?.guards?.audit_waivers;
  if (!Array.isArray(list)) return [];
  return list.filter((item) => typeof item?.id === "string" && item.id.trim() && typeof item?.decision === "string" && item.decision.trim()).map((item) => ({ id: item.id.trim(), decision: item.decision.trim() }));
}

function atBase(base, file) {
  try {
    return execFileSync("git", ["show", `${base}:${file}`], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

/** The licence of an installed package: beside its manifest's node_modules, or the root's; null when not installed. */
function installedLicence(manifest, name) {
  for (const dir of [...new Set([path.posix.dirname(manifest), "."])]) {
    const file = P(...(dir === "." ? [] : dir.split("/")), "node_modules", ...name.split("/"), "package.json");
    if (!existsSync(file)) continue;
    try {
      return licenceOf(JSON.parse(readFileSync(file, "utf8")));
    } catch {
      return "";
    }
  }
  return null;
}

/**
 * The project's own package manager's audit (PR-112, PR-113): { label, lockfile, advisories, waived } or
 * { label, lockfile, error }; asked twice when it does not answer. An advisory the owner waived is left out.
 */
export function audit({ cfg = config() } = {}) {
  const pm = packageManager({ cfg });
  const label = pm.audit.slice(0, pm.audit.findIndex((arg) => arg.startsWith("-"))).join(" ");
  const base = { label, lockfile: pm.lockfile, manager: pm.name };
  let last = { error: "" };
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const run = spawnSync(pm.audit[0], pm.audit.slice(1), { cwd: ROOT, encoding: "utf8", windowsHide: true, timeout: 180000, shell: process.platform === "win32", maxBuffer: 64 * 1024 * 1024, env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" } });
    if (run.error) return { ...base, error: run.error.code === "ENOENT" ? `${pm.name} is not installed` : run.error.message };
    last = blockingAdvisories(run.stdout, { manager: pm.name, berry: pm.berry, status: run.status ?? 1 });
    if (!last.error) break;
  }
  if (last.error) return { ...base, error: last.error };
  const waivers = auditWaivers(cfg);
  const waivedBy = (item) => waivers.find((waiver) => item.ids.some((key) => key.toLowerCase() === waiver.id.toLowerCase()));
  return { ...base, advisories: last.advisories.filter((item) => !waivedBy(item)), waived: last.advisories.filter((item) => waivedBy(item)) };
}

export default function deps() {
  const task = process.env.TASK ?? "";
  if (!/^T\d{2}$/.test(task)) return result("N/A", [], "no task in this run");
  const rel = `docs/fences/${task}.md`;
  if (!exists(rel)) return result("N/A", [], `no ${rel}`);
  const cfg = config();
  const toolchain = cfg.stack?.toolchain || "node";
  if (toolchain !== "node") return result("N/A", [], `the dependency gate covers Node projects first, and this one is ${toolchain} (PR-85)`);
  const base = process.env.DEVOS_SCOPE_BASE || `origin/${cfg.base_branch ?? "main"}`;
  let committed;
  try {
    committed = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).split("\0").filter(Boolean);
  } catch {
    return result("FAIL", [`cannot compare the branch with ${base}: fetch it (git fetch origin ${cfg.base_branch ?? "main"})`]);
  }
  const changed = [...new Set([...committed, ...changedPaths()])].filter((file) => !VENDORED.test(file)).sort();
  const manifests = changed.filter((file) => MANIFEST.test(file) && exists(file));
  const locks = changed.filter((file) => LOCKFILE.test(file));
  if (manifests.length === 0 && locks.length === 0) return result("PASS", [], "no manifest or lockfile changed");

  const named = fenceDependencies(read(rel));
  const findings = [];
  const added = [];
  let created = 0;
  for (const file of manifests) {
    let now;
    try {
      now = manifestNames(read(file));
    } catch {
      findings.push(`${file} — not valid JSON`);
      continue;
    }
    const before = atBase(base, file);
    if (before === null) {
      // The task creates this manifest (the scaffold): its packages are the stack's, and their licences are read.
      created += 1;
      for (const name of [...now].sort()) added.push({ name, file });
      continue;
    }
    let then;
    try {
      then = manifestNames(before);
    } catch {
      then = new Set();
    }
    for (const name of [...now].sort()) {
      if (then.has(name)) continue;
      added.push({ name, file });
      if (!named.includes(name)) findings.push(`${name} — added to ${file}, and the \`- Dependencies:\` line of ${rel} does not name it (PR-85)`);
    }
  }

  // Copyleft licences are the reviewer's to judge: a warning in the note, never a failure.
  const copyleft = [];
  let unread = 0;
  for (const { name, file } of added) {
    const licence = installedLicence(file, name);
    if (licence === null) unread += 1;
    else if (COPYLEFT.test(licence)) copyleft.push(`${name} (${licence})`);
  }

  let audited = "";
  const pm = packageManager({ cfg });
  if (!existsSync(P(pm.lockfile))) {
    findings.push(`${pm.lockfile} — missing, and the audit reads it: run ${pm.name} install (PR-85)`);
  } else if (process.env.DEVOS_GUARDS_NO_AUDIT === "1") {
    // PR-94: publish runs no package manager on a branch's files; the audit is the work job's run of this guard.
    audited = "audit: not run here (DEVOS_GUARDS_NO_AUDIT); the work job's run of the guards has it";
  } else {
    const report = audit({ cfg });
    if (report.error) findings.push(`${report.label} — did not run (${report.error}); the gate needs its answer (PR-85)`);
    else {
      for (const item of report.advisories) {
        findings.push(`${item.name} — ${item.severity}: ${item.title || "an advisory"}${item.id ? ` (${item.id})` : ""}; upgrade it, or ask the owner to waive it in devos/project.json guards.audit_waivers with a recorded decision (PR-113)`);
      }
      audited = `audit: ${report.advisories.length} high or critical${report.waived.length > 0 ? `, ${report.waived.length} waived (guards.audit_waivers: ${report.waived.map((item) => item.id).join(", ")})` : ""}`;
    }
  }
  const note = [
    `${added.length} package(s) added${created > 0 ? `, ${created} manifest(s) created` : ""}`,
    audited,
    copyleft.length > 0 ? `copyleft licence warning: ${copyleft.join(", ")}` : "",
    unread > 0 ? `${unread} licence(s) not read (not installed)` : "",
  ].filter(Boolean).join("; ");
  return result(findings.length ? "FAIL" : "PASS", findings, note);
}

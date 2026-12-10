#!/usr/bin/env node
// Dev OS supervisor: notices when the automation has stopped or stalled, works out why, and fixes what
// is safe to fix on its own. Everything it does or proposes is one comment on the "Dev OS: supervisor"
// issue; a fix that changes the automation, a fence or a plan always goes through a pull request or an
// issue the owner approves. It never merges, never pushes to main, never touches a secret.
//
// Usage:
//   node scripts/devos/supervisor.mjs scan   [--dry-run]   → .devos/supervisor/{facts,incidents}.json
//   node scripts/devos/supervisor.mjs act    [--dry-run] [--opinion .devos/supervisor/opinion/opinion.json]
//   node scripts/devos/supervisor.mjs approve --comment-id <id> --body "<comment>"
// Env: GH_TOKEN (the workflow's built-in token: reads and reports), OWNER_TOKEN (DEVOS_PAT, only in the steps that act:
// a dispatch, a re-run, a `/devos revise`, an issue the owner approved, a rescue), REPO, EVENT_NAME, WF_NAME, WF_RUN_ID,
// WF_CONCLUSION.
//
// PR-95: a run whose title names no task ("devos next") takes it from its artifacts (devos-T28-a1); the evidence is the
// failed steps' own log (gh run view --log-failed), or the reason no log could be read. What the second opinion wrote is
// shown only inside a fenced block under a fixed heading: no link, image or mention renders from it.
//
// E87b (PR-110): the second opinion is the project's reviewer agent's, whatever its tool, run in its own job
// (devos-second-opinion.yml); act reads its answer from the agent output contract (--opinion).
//
// PR-94: what the second opinion diagnoses is data. An action it chooses that writes text (an issue, a `/devos revise`) is only
// proposed: the report shows its exact text and nothing is posted until you reply `/devos approve <id>`. Its text never
// carries HTML, so it cannot hide a marker; only this workflow's own comments are read as the supervisor's history, and
// of each, only its last marker.
//
// E101 (PR-122): every report that stops with you names its cause and one to three choices from the fixed menu
// (remedies.mjs), never a dead end with no choice after it. A rule names its choices; the second opinion
// answers menu ids only (`options`). When the incident has a task pull request, the same cause and choices are posted
// there once, and it is labelled devos:needs-you.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { P, config, parsePhases, nextOpenTask, isMethodRow, emit } from "./lib.mjs";
import { choose, optionsBlock, aiOptions } from "./remedies.mjs";

const argv = process.argv.slice(2);
const cmd = argv[0] || "scan";
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d = "") => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] ?? d : d; };
const DRY = flag("dry-run");
const REPO = process.env.REPO || process.env.GITHUB_REPOSITORY || "";
const DIR = P(".devos/supervisor");
mkdirSync(DIR, { recursive: true });

const cfg = config();
const S = {
  max_auto_per_key: 2, max_ai_per_day: 6, idle_minutes: 20, overdue_park_minutes: 45,
  issue_title: "Dev OS: supervisor", issue_label: "devos:supervisor", bot_login: "github-actions[bot]", ...(cfg.supervisor ?? {}),
};
const CYCLE = "devos-cycle.yml";

// ---------- GitHub helpers ----------
// Reads and reports go out with the workflow's built-in token (GH_TOKEN, REPORT_TOKEN): its comments start no workflow,
// so the supervisor can never wake itself up through its own issue. Only what must start a workflow or count as yours
// (a dispatch, a re-run, a `/devos revise`, an issue you approved) uses OWNER_TOKEN, which only the steps that act hold.
function gh(args, { input, allowFail = false, report = false, owner = false } = {}) {
  const token = owner ? process.env.OWNER_TOKEN : report ? process.env.REPORT_TOKEN : "";
  const env = token ? { ...process.env, GH_TOKEN: token } : process.env;
  try {
    return execFileSync("gh", args, { encoding: "utf8", input, env, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    if (allowFail) return "";
    throw new Error(`gh ${args.join(" ")} failed: ${String(e.stderr || e.message).slice(0, 400)}`);
  }
}
const api = (path, extra = []) => {
  const out = gh(["api", path, ...extra], { allowFail: true });
  try { return out ? JSON.parse(out) : null; } catch { return out; }
};
const minutesSince = (iso) => (Date.now() - new Date(iso).getTime()) / 60000;
const today = () => new Date().toISOString().slice(0, 10);

// ---------- facts ----------
function collect() {
  const rows = parsePhases().rows;
  // PR-91: the open unit's progress is on its branch until your merge (unit.mjs open, as the cycle reads it). A unit
  // that is complete waits for your acceptance, whether its pull request is open or closed: nothing is idle then.
  let unitComplete = false;
  try {
    const dir = P(".devos/supervisor/unit");
    execFileSync(process.execPath, [P("scripts/devos/unit.mjs"), "open", "--repo", REPO, "--out", dir], { stdio: "ignore", env: { ...process.env, GITHUB_OUTPUT: "" } });
    const open = JSON.parse(readFileSync(`${dir}/open.json`, "utf8"));
    if (open) {
      const unitRows = parsePhases(readFileSync(`${dir}/PHASES.md`, "utf8")).rows;
      for (const r of rows) {
        const u = isMethodRow(r) ? null : unitRows.find((x) => x.task === r.task);
        if (u?.done) r.done = true;
      }
      unitComplete = open.tasks.every((t) => rows.find((r) => r.task === t)?.done);
    }
  } catch { /* no unit, or GitHub did not answer: main's view */ }
  const next = nextOpenTask(rows);
  const runsJson = api(`repos/${REPO}/actions/workflows/${CYCLE}/runs?per_page=25`) || { workflow_runs: [] };
  const runs = (runsJson.workflow_runs || []).map((r) => ({
    id: r.id, title: r.display_title, status: r.status, conclusion: r.conclusion,
    created: r.created_at, updated: r.updated_at, url: r.html_url,
  }));
  const active = runs.filter((r) => ["queued", "in_progress", "waiting", "requested", "pending"].includes(r.status));
  // E93 (PR-115): a change request or a revision being planned holds the next task back: its plan may change that task.
  const intakeJson = api(`repos/${REPO}/actions/workflows/devos-intake.yml/runs?per_page=10`) || { workflow_runs: [] };
  const planning = (intakeJson.workflow_runs || []).filter((r) => ["queued", "in_progress", "waiting", "requested", "pending"].includes(r.status)).map((r) => r.id);
  const prsJson = api(`repos/${REPO}/pulls?state=open&per_page=50`) || [];
  const prs = (Array.isArray(prsJson) ? prsJson : []).map((p) => ({
    number: p.number, head: p.head.ref, title: p.title, labels: p.labels.map((l) => l.name), updated: p.updated_at,
  }));
  const taskPrs = prs.filter((p) => /^task\/T\d\d$/.test(p.head));
  const intakePrs = prs.filter((p) => p.head.startsWith("intake/"));
  const rescueRefs = api(`repos/${REPO}/git/matching-refs/heads/rescue/`) || [];
  const rescues = (Array.isArray(rescueRefs) ? rescueRefs : []).map((r) => ({ ref: r.ref.replace("refs/heads/", ""), sha: r.object.sha }));
  // Open change requests and method fixes (closed by rule 5 once every task their plan added is done).
  const reqJson = api(`repos/${REPO}/issues?state=open&per_page=100`) || [];
  const requests = (Array.isArray(reqJson) ? reqJson : [])
    .filter((i) => !i.pull_request && i.labels.some((l) => ["devos:request", "devos:method"].includes(l.name)))
    .map((i) => ({ number: i.number, title: i.title, labels: i.labels.map((l) => l.name) }));
  const facts = {
    at: new Date().toISOString(), repo: REPO, requests,
    event: { name: process.env.EVENT_NAME || "", workflow: (process.env.WF_PATH || "").split("/").pop().replace(/\.ya?ml$/, "") || process.env.WF_NAME || "", run: process.env.WF_RUN_ID || "", conclusion: process.env.WF_CONCLUSION || "" },
    next_task: next ? { task: next.task, name: next.name, phase: next.phase } : null,
    runs, active: active.map((r) => r.id), planning, task_prs: taskPrs, intake_prs: intakePrs.map((p) => p.number), rescues,
    // PR-91: a unit's acceptance pull request waits for your merge; nothing is idle meanwhile.
    acceptance_prs: prs.filter((p) => p.labels.includes("devos:acceptance")).map((p) => p.number),
    unit_complete: unitComplete,
  };
  writeFileSync(`${DIR}/facts.json`, JSON.stringify(facts, null, 2));
  return facts;
}

/** gh's output, or the first line of why it failed (PR-95: an empty log is never silent). */
function ghText(args) {
  try {
    return { out: execFileSync("gh", args, { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }), why: "" };
  } catch (e) {
    return { out: "", why: String(e.stderr || e.message).split("\n").find((l) => l.trim()) || "gh failed" };
  }
}
/** The lines that matter: up to the last error line (not the clean-up after it), plus outside failures further up. */
function tailOf(log, keep = 160) {
  const lines = String(log).replace(/\x1b\[[0-9;]*m/g, "").split("\n");
  let end = lines.length;
  for (let k = lines.length - 1; k >= 0; k -= 1) if (/##\[error\]/.test(lines[k])) { end = Math.min(lines.length, k + 6); break; }
  const shown = lines.slice(Math.max(0, end - keep), end);
  const hits = lines.slice(0, Math.max(0, end - keep)).filter((l) => ENV_RE.test(l) || FONTS_RE.test(l)).slice(-10);
  return [...hits, ...shown].join("\n");
}
function failingStep(runId) {
  const jobs = api(`repos/${REPO}/actions/runs/${runId}/jobs`)?.jobs || [];
  for (const j of jobs) {
    const step = (j.steps || []).find((s) => s.conclusion === "failure" || s.conclusion === "timed_out" || s.conclusion === "cancelled");
    if (j.conclusion === "failure" || step) {
      // PR-95: the failed steps' log first (gh's own reader of the run's logs), then the job's; if neither can be read,
      // the evidence says why instead of being empty.
      const failed = ghText(["run", "view", String(runId), "--repo", REPO, "--log-failed"]);
      const whole = failed.out.trim() ? failed : ghText(["api", `repos/${REPO}/actions/jobs/${j.id}/logs`]);
      const tail = whole.out.trim() ? tailOf(whole.out) : `(the run's log could not be read: ${failed.why || "empty"}; ${whole.why || "empty"})`;
      return { job: j.name, step: step?.name || "", tail };
    }
  }
  return { job: "", step: "", tail: "" };
}

// PR-94: a comment counts only when a bot (the cycle's own token) or the owners, members and collaborators wrote it: on a
// public repository anyone may comment, and a comment that only looks like the runner's would choose the fix.
const TRUSTED_AUTHORS = ["OWNER", "MEMBER", "COLLABORATOR"];
const trustedComment = (c) => Boolean(c) && (c.user?.type === "Bot" || TRUSTED_AUTHORS.includes(c.author_association));
function lastBotComment(pr) {
  const cs = api(`repos/${REPO}/issues/${pr}/comments?per_page=100`) || [];
  return (Array.isArray(cs) ? cs : []).filter((c) => trustedComment(c) && /^### Dev OS |Dev OS runner stopped/.test(c.body || "")).pop() || null;
}
// The owner (or an approved proposal) already answered this stop: a revision was asked for after it.
function answeredAfter(pr, since) {
  const cs = api(`repos/${REPO}/issues/${pr}/comments?per_page=100`) || [];
  return (Array.isArray(cs) ? cs : []).some((c) => trustedComment(c) && c.created_at > since && /^(\/devos revise|Dev OS: revising)/.test(c.body || ""));
}

// PR-70: GitHub ends a run that passes its time limit as "cancelled", with a note on the job that it "exceeded
// the maximum execution time". That run stopped; a run someone cancelled did not. `saved`: the builder's work was
// pushed before the limit, so only the checks and the review need to run again.
// The annotations are read with the workflow's own token (`checks: read`), since DEVOS_PAT has no Checks access. If
// they cannot be read, a job that ran its whole limit (its `timeout-minutes`) counts as stopped.
// PR-90: an attempt runs in two jobs, `work` (devos-work.yml, listed as "work / work") and `publish`; a run from before
// has one job, `cycle`. The builder's work is pushed by publish's "Push the builder's work" (before: "Commit and push
// the builder's work"), so a `work` job stopped at its limit has saved nothing. E85 (PR-101): the review runs in its
// own job, `review` (devos-review.yml, "review / review"), before publish.
const LIMITED = {
  cycle: ["devos-cycle.yml", "cycle", 150],
  work: ["devos-work.yml", "work", 150],
  "work / work": ["devos-work.yml", "work", 150],
  publish: ["devos-cycle.yml", "publish", 120],
  review: ["devos-review.yml", "review", 135],
  "review / review": ["devos-review.yml", "review", 135],
};
function jobMinutes(name) {
  const [file, job, fallback] = LIMITED[name];
  try {
    const text = readFileSync(P(`.github/workflows/${file}`), "utf8");
    const at = text.search(new RegExp(`^ {2}${job}:\\s*$`, "m"));
    if (at < 0) return fallback;
    const m = text.slice(at).match(/^ {4}timeout-minutes:\s*(\d+)/m);
    return m ? Number(m[1]) : fallback;
  } catch {
    return fallback;
  }
}
function timeLimit(runId) {
  const jobs = api(`repos/${REPO}/actions/runs/${runId}/jobs`)?.jobs || [];
  for (const j of jobs) {
    // Only the attempt's own jobs: cancelling `wait-and-resume` is how the owner stops a wait.
    if (!Object.hasOwn(LIMITED, j.name) || j.conclusion !== "cancelled") continue;
    let notes = null;
    try { notes = JSON.parse(gh(["api", `repos/${REPO}/check-runs/${j.id}/annotations`], { allowFail: true, report: true }) || "null"); } catch { notes = null; }
    const limit = jobMinutes(j.name);
    const ran = (new Date(j.completed_at).getTime() - new Date(j.started_at).getTime()) / 60000;
    const hit = Array.isArray(notes)
      ? notes.some((a) => /exceeded the maximum execution time/i.test(a.message || ""))
      : limit > 0 && ran >= limit - 1;
    if (hit) {
      const saved = (j.steps || []).some((st) => /^(Commit and push the builder's work|Push the builder's work)/.test(st.name || "") && st.conclusion === "success");
      return { hit: true, saved, job: j.name };
    }
  }
  return { hit: false, saved: false, job: "" };
}
const stoppedRun = (conclusion, runId) => conclusion === "failure" || (conclusion === "cancelled" && timeLimit(runId).hit);

const taskOf = (s) => (String(s).match(/\bT\d\d\b/) || [""])[0];
const attemptOf = (s) => Number((String(s).match(/attempt (\d+)/) || [0, 0])[1]) || 0;
/** PR-95 (C5): a run's task and attempt from its title, or else from its artifacts' names (devos-T28-a1, devos-T28-a1-work). */
function runTask(title, artifactNames = []) {
  const task = taskOf(title);
  if (task) return { task, attempt: attemptOf(title) };
  for (const n of artifactNames) {
    const m = /^devos-(T\d\d)-a(\d+)(?:-|$)/.exec(String(n));
    if (m) return { task: m[1], attempt: Number(m[2]) };
  }
  return { task: "", attempt: attemptOf(title) };
}
const taskOfRun = (r) => {
  if (taskOf(r.title)) return runTask(r.title);
  const a = api(`repos/${REPO}/actions/runs/${r.id}/artifacts?per_page=20`);
  return runTask(r.title, (a?.artifacts ?? []).map((x) => x.name));
};

// ---------- incident rules (cheap first; the second opinion only for what no rule explains) ----------
const ENV_RE = /ECONNRESET|ETIMEDOUT|EAI_AGAIN|Could not resolve host|50[234] (Bad Gateway|Service Unavailable|Gateway Timeout)|rate limit exceeded|toomanyrequests|failed to pull|registry\.npmjs\.org.*(timeout|ECONN)|The operation was canceled|runner has received a shutdown signal|lost communication with the server/i;

// E85e (PR-104): GitHub's own server error, as gh prints it ("HTTP 502: Bad Gateway (https://api.github.com/…)"), or as
// main's gh stand-in reports it when its retries ran out (gh-retry.sh). ENV_RE's "502 Bad Gateway" never matched it.
const GITHUB_5XX_RE = /\bHTTP 5\d\d\b|gh-retry: GitHub answered|push: GitHub answered with a server error/;
// PR-120: the work job's missing fence (the 1.14.x wording, and E99's).
const NO_FENCE_RE = /docs\/fences\/(T\d{2})\.md does not exist: (?:the reviewer has not issued this fence|no reviewer has written it)/;
// E85e (PR-104): the checks stop at install because the package manager they use finds no lockfile: set-up, not code.
const LOCKFILE_RE = /ERR_PNPM_NO_LOCKFILE|can only install with an existing package-lock\.json|The lockfile would have been created by this install, which is explicitly forbidden/;
// E93 (PR-115): run-checks.mjs's summary names a required check whose script package.json does not have (MISSING), and
// the checks that failed (FAIL). An adopted project's checks stay red until a task adds them (PR-100): set-up, no AI.
const CHECK_LINE_RE = /\b(MISSING|FAIL)\s{2,}(guards|typecheck|lint|test|build|e2e)\b/g;
const checkLines = (tail, status) => [...new Set([...String(tail).matchAll(CHECK_LINE_RE)].filter((m) => m[1] === status).map((m) => m[2]))];

const FONTS_RE = /Google Fonts download failed|could not download the Google Fonts|next\/font\/google queries|fonts\.(googleapis|gstatic)\.com|Failed to fetch .*Google Fonts/i;

function detect(facts) {
  const inc = [];
  const add = (o) => inc.push({ id: `${o.kind}-${o.task || "x"}-${Date.now().toString(36)}-${inc.length}`, ...o });
  const busy = facts.active.length > 0;

  // 1. A cycle run that just failed (the event) or the latest finished run for an open task that failed.
  const failedRuns = [];
  if (facts.event.workflow === "devos-cycle" && facts.event.run && stoppedRun(facts.event.conclusion, facts.event.run)) {
    const r = facts.runs.find((x) => String(x.id) === String(facts.event.run));
    if (r) failedRuns.push(r);
  }
  // Every scan: the latest finished cycle run failed and nothing came after it. A run dispatched with
  // the built-in token (the wait and resume jobs) fires no workflow_run event, so its failure is only
  // ever seen here; so is a run GitHub stopped at its time limit, since a cancelled run wakes no supervisor.
  const latest = facts.runs.find((x) => x.status === "completed");
  if (latest && minutesSince(latest.updated) < 24 * 60 && !failedRuns.some((x) => x.id === latest.id) && stoppedRun(latest.conclusion, latest.id)) failedRuns.push(latest);
  // 1b. The checks (ci) or the production deploy failed on main. An outside failure of ci (network,
  // Google Fonts) is re-run. A deploy is re-run only when an outside service failed it **and** the
  // site was not deployed (the build failed before the upload; migrations are idempotent); every other
  // deploy failure is only reported.
  if (["ci", "devos-deploy"].includes(facts.event.workflow) && facts.event.conclusion === "failure" && facts.event.run) {
    const run = Number(facts.event.run), f = failingStep(run);
    const outside = ENV_RE.test(f.tail) || FONTS_RE.test(f.tail) || GITHUB_5XX_RE.test(f.tail);
    const base = { kind: "main-failure", task: "", attempt: 0, run, url: `https://github.com/${REPO}/actions/runs/${run}`, step: f.step, evidence: f.tail.slice(-6000) };
    if (facts.event.workflow === "ci" && !outside && LOCKFILE_RE.test(f.tail)) {
      add({ ...base, key: `main:ci:${run}`, action: "report",
        cause: `the checks on main stop at install: the package manager they use finds no lockfile in the repository (${f.tail.match(LOCKFILE_RE)[0]}). This is set-up, not code`,
        options: [{ id: "manual", arg: "If an open task adds the lockfile, its merge makes main green: nothing to do. Otherwise commit the lockfile of the package manager the checks use (`stack.package_manager` in devos/project.json; npm: package-lock.json, pnpm: pnpm-lock.yaml, yarn: yarn.lock, bun: bun.lock), on a branch with a pull request." }] });
    } else if (facts.event.workflow === "ci" && !outside && checkLines(f.tail, "MISSING").length) {
      const missing = checkLines(f.tail, "MISSING"), failing = checkLines(f.tail, "FAIL");
      add({ ...base, key: `main:ci:${run}`, action: "report",
        cause: `the checks on main need ${missing.length === 1 ? "a script" : "scripts"} package.json does not have (${missing.join(", ")})${failing.length ? `, and ${failing.join(", ")} ${failing.length === 1 ? "fails" : "fail"}` : ""}. An adopted project's checks stay red until a task adds them (PR-100). This is set-up, not a run to diagnose`,
        options: [{ id: "request", arg: "the scripts the checks need, and the fixes that make them pass" }, { id: "manual", arg: "If an open task or plan adds them, its merge makes main green: nothing to do." }] });
    } else if (facts.event.workflow === "ci") {
      add({ ...base, key: `main:ci:${run}`, cause: outside ? `the checks on main failed on an outside service (${FONTS_RE.test(f.tail) ? "the Google Fonts download" : "the network"}), not on the code` : "", action: outside ? "rerun-failed" : "ask-opinion" });
    } else {
      const untouched = /site was not deployed|the app did not move|before the app moves/i.test(f.tail);
      add({ ...base, key: `main:deploy:${run}`, safe_deploy: outside && untouched, action: outside && untouched ? "rerun-failed" : "report",
        options: [{ id: "rerun", arg: "devos-deploy (production) once the cause is fixed: the deploy doctor's comment and the run's log say what failed" }],
        cause: `the production deploy failed at "${f.step || f.job || "?"}"${outside ? ` on an outside service (${FONTS_RE.test(f.tail) ? "the Google Fonts download" : "the network"})` : ""}${untouched ? "; the site was not deployed" : ""}` });
    }
  }

  for (const r of failedRuns) {
    const { task, attempt } = taskOfRun(r);
    const later = facts.runs.find((x) => (taskOf(x.title) === task || (!taskOf(x.title) && task)) && new Date(x.created) > new Date(r.created));
    if (later) continue;
    const f = failingStep(r.id);
    const base = { kind: "runner-failure", task, attempt, run: r.id, url: r.url, step: f.step, evidence: f.tail.slice(-6000), review_only: /review only/i.test(r.title) };
    if (r.conclusion === "cancelled") {
      // Only a run stopped at its time limit gets here (stoppedRun). Its attempt runs again, from the branch.
      const limit = timeLimit(r.id);
      // E93 (PR-115): a review stopped at its limit runs again once per attempt, as a review the review job did not give.
      if (/^review\b/.test(limit.job)) {
        add({ ...base, key: `${task}:a${attempt}:review-rerun`, max: 1, review_only: true, action: "redispatch",
          cause: `GitHub stopped the review at its time limit, in "${f.step || f.job || "?"}"; the builder's work is on the branch, so only the checks and the review run again, once` });
        continue;
      }
      add({ ...base, key: `${task}:a${attempt}:time-limit`, review_only: base.review_only || limit.saved, action: "redispatch",
        cause: `GitHub stopped the run at its time limit, in "${f.step || f.job || "?"}"${limit.saved ? "; the builder's work is on the branch, so only the checks and the review run again" : ""}` });
      continue;
    }
    if (/exceeds max_attempts/.test(f.tail)) {
      // A resume that lost its revision flag (fixed in next-task.mjs; kept as a rule for old runs).
      add({ ...base, key: `${task}:a${attempt}:attempt-limit:${r.id}`, cause: "the resumed run lost its revision flag and was refused as an attempt over max_attempts", action: "redispatch" });
      continue;
    }
    // PR-120: a task with no fence never gets one by running again (learn-coptic's T07, 2026-12-07: two re-runs of
    // "Check out the task branch"). Reported with its remedy; nothing is re-run and no AI is asked.
    const noFence = NO_FENCE_RE.exec(f.tail);
    if (noFence) {
      const t = noFence[1];
      let rows = [];
      try { ({ rows } = parsePhases()); } catch { rows = []; }
      const k = rows.findIndex((x) => x.task === t);
      const prev = k > 0 ? rows.slice(0, k).reverse().find((x) => !isMethodRow(x))?.task ?? "" : "";
      let pr = "";
      try { pr = prev ? String(JSON.parse(gh(["pr", "list", "--repo", REPO, "--head", `task/${prev}`, "--state", "all", "--json", "number", "--jq", "[.[].number]"], { allowFail: true }) || "[]")[0] ?? "") : ""; } catch { pr = ""; }
      if (!/^\d*$/.test(pr)) pr = "";
      const where = prev ? `the pull request of ${prev}${pr ? ` (#${pr})` : ""}, open or merged` : "the pull request of the task before it, open or merged";
      add({ ...base, key: `${t}:no-fence`, action: "report", report_note: "nothing re-run and no AI asked: running again never writes a missing fence",
        cause: `${t} has no fence (docs/fences/${t}.md): no review wrote it, because the task before it was accepted with \`/devos accept\` or passed without writing it`,
        options: [{ id: "fence", arg: where }, { id: "manual", arg: `Add \`docs/fences/${t}.md\` yourself on the branch ${t} is built from, then run devos-cycle with task=${t}.` }] });
      continue;
    }
    const rescue = (f.tail.match(/saved on branch (rescue\/\S+?)[ .(]/) || [])[1];
    if (/conflicts with this task's work/.test(f.tail)) {
      add({ ...base, key: `${task}:a${attempt}:push-conflict`, cause: "main changed during the run and the push conflicted", action: rescue ? "recover-rescue" : "redispatch", rescue });
    } else if (/the review job ended .* the review runs again \(review only\)/.test(f.tail)) {
      // E85 (PR-101): publish pushed the builder's work and stopped, as the review job gave no review of it.
      // E93 (PR-115): once per attempt, whatever stopped it (a stuck or over-budget reviewer, a time limit); a second stop
      // waits for you (devos:needs-you).
      add({ ...base, key: `${task}:a${attempt}:review-rerun`, max: 1, review_only: true, action: "redispatch", cause: "the review job ended with no review of this attempt; the builder's work is on the branch, so only the checks and the review run again, once" });
    } else if (GITHUB_5XX_RE.test(f.tail)) {
      // E85e (PR-104): a GitHub server error that outlasted publish's retries. The failed jobs run again; the review job
      // succeeded, and its artifact stays with the run, so no AI runs again.
      add({ ...base, key: `${task}:a${attempt}:github-5xx:${f.step}`, action: "rerun-failed",
        cause: `GitHub answered with a server error (${(f.tail.match(/HTTP 5\d\d/) || ["HTTP 5xx"])[0]}) in "${f.step || f.job || "?"}"; the failed jobs run again, and the review is kept` });
    } else if (/has timed out/.test(f.tail)) {
      add({ ...base, key: `${task}:a${attempt}:step-timeout`, cause: `step "${f.step}" timed out`, action: "redispatch" });
    } else if (ENV_RE.test(f.tail) || /^(Install|Set up|Run actions\/|Supabase CLI|Firebase CLI|Local module services|Check out)/.test(f.step)) {
      add({ ...base, key: `${task}:a${attempt}:env:${f.step}`, cause: `an environment failure in "${f.step}"`, action: "rerun-failed" });
    } else if (/no Cursor key|no Claude|set secret|Setup needed|permission/i.test(f.tail)) {
      add({ ...base, key: `${task}:setup`, cause: "a missing secret, variable or permission", action: "setup", options: ["setup"] });
    } else {
      add({ ...base, key: `${task}:a${attempt}:unknown:${f.step}`, cause: "", action: "ask-opinion" });
    }
  }

  // 2. Task PRs the cycle left halted or parked.
  for (const pr of facts.task_prs) {
    const task = pr.head.slice(5);
    if (pr.labels.includes("devos:halted")) {
      const c = lastBotComment(pr.number);
      if (c && answeredAfter(pr.number, c.created_at)) continue;
      const body = c?.body || "";
      const attempt = attemptOf(body);
      const base = { kind: "halted", task, attempt, pr: pr.number, evidence: body.slice(0, 4000) };
      if (/time slice|time budget used up|builder budget|used all \d+ time slices/i.test(body)) {
        add({ ...base, key: `${task}:a${attempt}:budget`, cause: "the builder ran out of time with work saved on the branch", action: "revise-continue" });
      } else if (/builder stuck/i.test(body)) {
        add({ ...base, key: `${task}:a${attempt}:stuck`, cause: "the builder stopped changing anything twice", action: "redispatch" });
      } else if (/Dev OS runner stopped on a failure/.test(body)) {
        // Covered by rule 1 when the event arrives; on a scheduled scan, look at the run it names.
        const runId = (body.match(/actions\/runs\/(\d+)/) || [])[1];
        if (runId && !failedRuns.some((r) => String(r.id) === runId)) {
          const f = failingStep(runId);
          const rescue = (f.tail.match(/saved on branch (rescue\/\S+?)[ .(]/) || [])[1];
          const conflict = /conflicts with this task's work/.test(f.tail);
          add({ ...base, run: Number(runId), step: f.step, evidence: f.tail.slice(-6000),
            key: `${task}:a${attempt}:runner:${f.step}`, cause: conflict ? "main changed during the run and the push conflicted" : "",
            action: conflict ? (rescue ? "recover-rescue" : "redispatch") : ENV_RE.test(f.tail) ? "redispatch" : "ask-opinion", rescue });
        }
      } else {
        add({ ...base, key: `${task}:a${attempt}:halt`, cause: "", action: "ask-opinion" });
      }
    }
    if (pr.labels.includes("devos:quota-wait") && !busy) {
      const c = lastBotComment(pr.number);
      const nb = (c?.body?.match(/not_before=(\S+?) /) || [])[1];
      if (nb && minutesSince(nb) > S.overdue_park_minutes) {
        add({ kind: "parked-overdue", task, attempt: attemptOf(c.body), pr: pr.number, key: `${task}:park-overdue:${nb}`,
          cause: `parked until ${nb}, still not resumed`, action: "redispatch" });
      }
    }
  }

  // 3. Rescue branches nobody recovered.
  for (const r of facts.rescues) {
    const task = taskOf(r.ref);
    if (!inc.some((i) => i.rescue === r.ref)) {
      add({ kind: "rescue", task, attempt: 0, key: `${task}:rescue:${r.ref}`, cause: `the work of a failed push is waiting on ${r.ref}`, action: "recover-rescue", rescue: r.ref });
    }
  }

  // 4. Nothing moving although work is waiting.
  const lastRun = facts.runs[0];
  const waitingForOwner = facts.task_prs.some((p) => p.labels.some((l) => ["devos:human-gate", "devos:quota-wait", "devos:halted", "devos:needs-you"].includes(l))) ||
    (facts.acceptance_prs ?? []).length > 0 || facts.unit_complete === true;
  // PR-100: red checks on main do not hold the next task back: a task is how main gets fixed (an adopted project's
  // checks stay red until its first task, T01, adds what they need).
  if (!busy && !waitingForOwner && !inc.some((i) => i.kind !== "main-failure") && facts.next_task && facts.intake_prs.length === 0 &&
      (facts.planning ?? []).length === 0 &&
      (!lastRun || minutesSince(lastRun.updated) > S.idle_minutes) &&
      !facts.task_prs.some((p) => p.head === `task/${facts.next_task.task}`)) {
    add({ kind: "idle", task: facts.next_task.task, attempt: 1, key: `${facts.next_task.task}:idle`,
      cause: `nothing has run for ${lastRun ? Math.round(minutesSince(lastRun.updated)) : "?"} min and ${facts.next_task.task} is waiting`, action: "dispatch-next" });
  }
  // 5. Requests that are finished: the plan PR (intake/issue-N) is merged and every task row it added to
  //    docs/PHASES.md is ticked PASS on main (a task's PASS reaches main only through its merge).
  const doneNow = new Set(parsePhases().rows.filter((r) => r.done).map((r) => r.task));
  for (const req of facts.requests || []) {
    if (req.labels.includes("devos:quota-wait")) continue;
    const plan = plannedTasks(req.number);
    if (!plan) continue;
    const open = plan.tasks.filter((t) => !doneNow.has(t));
    if (open.length) continue;
    add({ kind: "request-done", task: "", attempt: 0, issue: req.number, plan_pr: plan.pr, tasks: plan.tasks, key: `issue-${req.number}:done`,
      cause: `request #${req.number} is finished: its plan (PR #${plan.pr}) ${plan.tasks.length ? `added ${plan.tasks.join(", ")}, and every one is PASS and merged` : "added no task, and it is merged"}`,
      action: "close-request" });
  }
  return inc;
}

// The task rows a request's merged plan PR added: PHASES.md at the merge commit minus at its first parent.
function plannedTasks(issue) {
  const owner = REPO.split("/")[0];
  const prs = api(`repos/${REPO}/pulls?state=closed&head=${owner}:intake/issue-${issue}&per_page=10`) || [];
  const merged = (Array.isArray(prs) ? prs : []).filter((p) => p.merged_at).pop();
  if (!merged?.merge_commit_sha) return null;
  const parent = api(`repos/${REPO}/commits/${merged.merge_commit_sha}`)?.parents?.[0]?.sha;
  if (!parent) return null;
  const ids = (sha) => {
    const f = api(`repos/${REPO}/contents/docs/PHASES.md?ref=${sha}`);
    const text = f?.content ? Buffer.from(f.content, "base64").toString("utf8") : "";
    return new Set([...text.matchAll(/^\| (T\d{2}) \|/gm)].map((m) => m[1]));
  };
  const before = ids(parent), after = ids(merged.merge_commit_sha);
  if (!after.size) return null;
  return { pr: merged.number, tasks: [...after].filter((t) => !before.has(t)) };
}

// ---------- the supervisor issue: one comment per incident, with a machine-readable marker ----------
// PR-100: one issue. The scan's issue is the act's (--issue): GitHub's list by label can miss an issue made seconds
// before, so the act no longer asks it again (learn-coptic got #6 from the scan and #7 from the act of one run). The
// oldest open one is the issue; a later one is closed with a line that names it.
let knownIssue = 0;
function supervisorIssue(given = 0) {
  if (knownIssue) return knownIssue;
  if (Number.isInteger(given) && given > 0) {
    const one = api(`repos/${REPO}/issues/${given}`);
    if (one && one.state === "open" && !one.pull_request && (one.labels ?? []).some((l) => (l?.name ?? l) === S.issue_label)) return (knownIssue = given);
  }
  const listed = api(`repos/${REPO}/issues?labels=${encodeURIComponent(S.issue_label)}&state=open&sort=created&direction=asc&per_page=20`);
  const found = Array.isArray(listed) ? listed.filter((i) => i && !i.pull_request && Number.isInteger(i.number)) : [];
  if (found[0]) {
    knownIssue = found[0].number;
    if (!DRY) {
      for (const extra of found.slice(1)) {
        gh(["api", `repos/${REPO}/issues/${extra.number}/comments`, "-f", `body=The Dev OS supervisor reports on #${knownIssue}; this second issue is closed.`], { allowFail: true });
        gh(["api", "-X", "PATCH", `repos/${REPO}/issues/${extra.number}`, "-f", "state=closed", "-f", "state_reason=not_planned"], { allowFail: true });
      }
    }
    return knownIssue;
  }
  if (DRY) return 0;
  gh(["api", `repos/${REPO}/labels`, "-f", `name=${S.issue_label}`, "-f", "color=5319e7", "-f", "description=Dev OS supervisor reports"], { allowFail: true });
  const body = "The Dev OS supervisor reports here: one comment per incident, with what happened, what it did, and what needs you.\n\nApprove a proposal by replying `/devos approve <id>`, or decline it with `/devos reject <id>`. Turn the supervisor off with the repository variable `DEVOS_SUPERVISOR=off`.";
  const created = JSON.parse(gh(["api", `repos/${REPO}/issues`, "-f", `title=${S.issue_title}`, "-f", `body=${body}`, "-f", `labels[]=${S.issue_label}`], { report: true }));
  return (knownIssue = created.number);
}
// Every page of the issue's comments: the counts per cause (`max_auto_per_key`) must see them all (PR-70).
function allComments(issue) {
  const out = gh(["api", "--paginate", "--slurp", `repos/${REPO}/issues/${issue}/comments?per_page=100`], { allowFail: true });
  try {
    const pages = JSON.parse(out);
    if (Array.isArray(pages)) return pages.flat();
  } catch {
    /* a gh without --slurp: the first page only */
  }
  const one = api(`repos/${REPO}/issues/${issue}/comments?per_page=100`);
  return Array.isArray(one) ? one : [];
}
// PR-94: only this workflow's own comments (its built-in token's account), and of each only the last marker: the text
// before it may quote a diagnosis, never a marker of its own (aiText), but the last one is always the supervisor's.
const MARKER_RE = /<!-- devos-supervisor (\{.*?\}) -->/g;
function markerOf(body) {
  const all = [...String(body ?? "").matchAll(MARKER_RE)];
  if (!all.length) return null;
  try { return JSON.parse(all[all.length - 1][1]); } catch { return null; }
}
/** A marker that no text can close early: < and > travel as JSON escapes. */
const marker = (obj) => `<!-- devos-supervisor ${JSON.stringify(obj).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")} -->`;
function historyOf(comments, bot = S.bot_login) {
  return (Array.isArray(comments) ? comments : []).flatMap((c) => {
    if (c?.user?.login !== bot) return [];
    const m = markerOf(c.body);
    return m && typeof m === "object" && !Array.isArray(m) ? [{ ...m, comment: c.id }] : [];
  });
}
function history(issue) {
  if (!issue) return [];
  return historyOf(allComments(issue));
}

// ---------- what the second opinion wrote: data, never markup or a command ----------
const AI_ACTIONS = ["redispatch", "rerun-failed", "revise-continue", "revise-with-note", "method-issue", "request-issue", "setup", "none"];
/** Plain text from the diagnosis: no HTML (so no hidden marker), no NUL, at most `max` characters. */
function aiText(value, max = 2000) {
  return String(value ?? "").replace(/\u0000/g, "").slice(0, max).replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
/** A fenced block that shows `text` exactly: its fence is longer than any run of backticks inside. */
function fenced(text) {
  const longest = Math.max(2, ...[...String(text).matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}
/** The fixed words of a continuation; the diagnosis adds none of its own. */
const continueText = (by) => `/devos revise continue from the work on this branch: finish only what is still missing or failing against the Done-when list, never redo it. (${by}.)`;

// ---------- actions (the only things the supervisor ever does) ----------
function dispatch(fields) {
  const args = ["workflow", "run", CYCLE, "--repo", REPO, "--ref", "main"];
  for (const [k, v] of Object.entries(fields)) args.push("-f", `${k}=${v}`);
  if (DRY) return `dry-run: gh ${args.join(" ")}`;
  gh(args, { owner: true });
  return `dispatched ${CYCLE} ${Object.entries(fields).map(([k, v]) => `${k}=${v}`).join(" ")}`;
}
const AUTO = {
  "close-request": (i) => {
    const body = `Dev OS: done. ${i.cause}. Closing this request; reopen it if something is missing.`;
    if (DRY) return { done: true, note: `dry-run: comment on #${i.issue} and close it as completed` };
    gh(["api", `repos/${REPO}/issues/${i.issue}/comments`, "-f", `body=${body}`], { report: true });
    gh(["api", "-X", "PATCH", `repos/${REPO}/issues/${i.issue}`, "-f", "state=closed", "-f", "state_reason=completed"], { report: true });
    return { done: true, note: `closed #${i.issue} as completed` };
  },
  "redispatch": (i, facts) => {
    if (facts.active.length) return { done: false, note: "a cycle run is active; it will be re-checked on the next scan" };
    return { done: true, note: dispatch({ task: i.task, attempt: String(i.attempt || 1), revision: "true", ...(i.review_only ? { review_only: "true" } : {}) }) };
  },
  "dispatch-next": (i) => ({ done: true, note: dispatch({ task: i.task, attempt: "1" }) }),
  "rerun-failed": (i) => {
    if (DRY) return { done: true, note: `dry-run: gh run rerun ${i.run} --failed` };
    gh(["run", "rerun", String(i.run), "--failed", "--repo", REPO], { owner: true });
    return { done: true, note: `re-ran the failed job of run ${i.run}` };
  },
  "revise-continue": (i) => {
    const body = continueText(`Started by the Dev OS supervisor: ${i.cause}`);
    if (DRY) return { done: true, note: `dry-run: comment on PR #${i.pr}: ${body}` };
    gh(["api", `repos/${REPO}/issues/${i.pr}/comments`, "-f", `body=${body}`], { owner: true });
    return { done: true, note: `asked for a continuation on PR #${i.pr} (\`/devos revise\`)` };
  },
  "recover-rescue": (i, facts) => {
    if (facts.active.length) return { done: false, note: "a cycle run is active; recovery waits for the next scan" };
    if (DRY) return { done: true, note: `dry-run: merge main into ${i.rescue}, push it to task/${i.task}, delete ${i.rescue}, dispatch review_only` };
    // The workflow runs the git part (it has the checkout and the credentials): see scripts/devos/rescue.sh.
    execFileSync("bash", [P("scripts/devos/rescue.sh"), i.rescue, `task/${i.task}`], { stdio: "inherit", env: { ...process.env, GH_TOKEN: process.env.OWNER_TOKEN || process.env.GH_TOKEN || "" } });
    const attempt = i.attempt || attemptFromBranch(i.task);
    return { done: true, note: `recovered ${i.rescue} onto task/${i.task}; ${dispatch({ task: i.task, attempt: String(attempt), review_only: "true", revision: "true" })}` };
  },
};
function attemptFromBranch(task) {
  const commits = api(`repos/${REPO}/commits?sha=task/${task}&per_page=30`) || [];
  for (const c of Array.isArray(commits) ? commits : []) {
    const m = (c.commit?.message || "").match(new RegExp(`^${task} a(\\d+): builder`));
    if (m) return Number(m[1]);
  }
  return 1;
}

// ---------- report ----------
function report(issue, i, outcome) {
  const mark = { key: i.key, kind: i.kind, task: i.task, action: i.action, done: outcome.done, ai: !!i.ai, day: today(), id: i.id, pending: outcome.pending || null };
  const icon = outcome.pending ? "🟠" : outcome.done ? "🟢" : outcome.escalate ? "🔴" : "🟡";
  const p = outcome.pending;
  const opts = outcome.options ?? [];
  const proposal = !p ? "" : p.kind === "issue"
    ? `\n**Proposed issue (${p.label}), exactly as it would be opened:**\n\n${fenced(`Title: ${p.title}\n\n${p.body}`)}`
    : `\n**Proposed comment on PR #${p.pr}, exactly as it would be posted:**\n\n${fenced(p.kind === "continue" ? p.text : `/devos revise ${p.note} (Approved by the owner from the Dev OS supervisor, ${i.id}.)`)}`;
  const lines = [
    `### ${icon} Dev OS supervisor · ${i.task || "—"}${i.attempt ? ` · attempt ${i.attempt}` : ""} · ${i.kind}`,
    "",
    // PR-95 (F1): what the second opinion wrote stays inside one fenced block, so nothing in it renders or notifies anyone.
    `**Cause:** ${i.ai ? "no fixed rule explains it; see the reviewer agent's reading below" : i.cause || "unknown"}${i.url ? ` ([run](${i.url}))` : ""}${i.pr ? ` · PR #${i.pr}` : ""}`,
    i.ai ? `\n**The reviewer agent's reading of the logs** (\`${i.ai_by}\`; unverified: the logs include text the builder wrote):\n\n${fenced([
      i.cause ? `Cause: ${i.cause}` : "", i.explanation, i.owner_steps ? `Steps it suggests:\n${i.owner_steps}` : "",
    ].filter(Boolean).join("\n\n"))}` : "",
    `\n**What I did:** ${outcome.note}`,
    proposal,
    opts.length ? `\n${optionsBlock(opts)}` : "",
    !i.ai && i.owner_steps && !opts.length ? `\n**Steps for you:**\n${i.owner_steps}` : "",
    "",
    marker(mark),
  ].filter((l) => l !== "");
  const body = lines.join("\n");
  if (DRY || !issue) { console.log(`\n--- report (dry-run) ---\n${body}`); return; }
  gh(["api", `repos/${REPO}/issues/${issue}/comments`, "-f", `body=${body}`], { report: true });
  // E101 (PR-122): where you look. The task's pull request gets the cause and the choices once (this key is reported
  // once) and the label devos:needs-you; never the second opinion's reading (a revision it worded stays fenced).
  if (opts.length && Number.isInteger(Number(i.pr)) && Number(i.pr) > 0) {
    const cause = i.ai ? "no fixed rule explains it; the reviewer agent's reading is on the supervisor issue" : i.cause || "unknown";
    const short = [`### ${icon} Dev OS supervisor · ${i.task || "—"}${i.attempt ? ` · attempt ${i.attempt}` : ""}`, "",
      `**Cause:** ${cause}${i.url ? ` ([run](${i.url}))` : ""}`, "", optionsBlock(opts), "", `The supervisor's report: #${issue}.`].join("\n");
    gh(["api", `repos/${REPO}/issues/${Number(i.pr)}/comments`, "-f", `body=${short}`], { report: true, allowFail: true });
    gh(["api", `repos/${REPO}/issues/${Number(i.pr)}/labels`, "-f", "labels[]=devos:needs-you"], { report: true, allowFail: true });
  }
}
// Keys already reported and not acted on (a proposal, an escalation, a diagnosis, setup steps): never
// reported again. Keys whose fix ran (done) stay open, so a fix that did not work is retried up to
// max_auto_per_key times and then escalated once.
const reportedKeys = (hist) => new Set(hist.filter((h) => h.key && !h.done).map((h) => h.key));

// ---------- commands ----------
if (cmd === "scan") {
  const facts = collect();
  const issue = supervisorIssue();
  const hist = history(issue);
  const old = reportedKeys(hist);
  const incidents = detect(facts).filter((i) => !old.has(i.key));
  writeFileSync(`${DIR}/incidents.json`, JSON.stringify(incidents, null, 2));
  const aiToday = hist.filter((h) => h.ai && h.day === today()).length;
  const needAi = incidents.some((i) => i.action === "ask-opinion") && aiToday < S.max_ai_per_day;
  console.log(`supervisor: ${incidents.length} incident(s); active cycle runs: ${facts.active.length}; AI today: ${aiToday}/${S.max_ai_per_day}`);
  for (const i of incidents) console.log(`  - ${i.kind} ${i.task} → ${i.action}${i.cause ? ` (${i.cause})` : ""}`);
  emit({ incidents: String(incidents.length), ask_opinion: needAi ? "true" : "false", issue: String(issue || "") });
} else if (cmd === "act") {
  const facts = existsSync(`${DIR}/facts.json`) ? JSON.parse(readFileSync(`${DIR}/facts.json`, "utf8")) : collect();
  const incidents = existsSync(`${DIR}/incidents.json`) ? JSON.parse(readFileSync(`${DIR}/incidents.json`, "utf8")) : detect(facts);
  // E87b (PR-110): the second opinion's run in the agent output contract; its answer is structured_output.
  let cl = null;
  try { cl = opt("opinion") && existsSync(opt("opinion")) ? JSON.parse(readFileSync(opt("opinion"), "utf8")) : null; } catch { cl = null; }
  const ai = Array.isArray(cl?.structured_output?.incidents) ? cl.structured_output.incidents : [];
  // Its tool and model, as a code span of plain characters: nothing in them renders a link or a mention.
  const by = String(`${cl?.agent ?? ""} ${cl?.model ?? ""}`).replace(/[^A-Za-z0-9 ._/+-]/g, "").trim().slice(0, 80) || "unnamed";
  const issue = supervisorIssue(Number(opt("issue")) || 0);
  const hist = history(issue);
  const old = reportedKeys(hist);
  // E101 (PR-122): the choices of a stop: the rule's, then the second opinion's ids, then the fallback; never none.
  const server = process.env.GITHUB_SERVER_URL || "https://github.com";
  const ctxOf = (i) => ({ pr: i.pr, issue, run: i.url, task: i.task, attempt: i.attempt, review_only: i.review_only, server, repo: REPO });
  const fallbackOf = (i) => (i.kind === "halted" ? ["accept", "revise"] : i.pr ? ["revise", "rerun"] : ["rerun"]);
  const choices = (i, first = []) => choose([...first, ...(i.options ?? []), ...(i.ai_options ?? [])], ctxOf(i), fallbackOf(i));
  for (const i of incidents) {
    if (old.has(i.key)) { console.log(`already reported: ${i.key}`); continue; }
    old.add(i.key);
    if (!i.pr && i.task) i.pr = (facts.task_prs || []).find((p) => p.head === `task/${i.task}`)?.number;
    if (i.action === "ask-opinion") {
      const d = ai.find((a) => a.id === i.id);
      if (!d) { report(issue, i, { done: false, escalate: true, note: "no rule explains this and no diagnosis was available", options: choices(i) }); continue; }
      // PR-94: the diagnosis is data: plain text, bounded, and an action from the fixed list or none.
      Object.assign(i, { ai: true, ai_by: by, cause: aiText(d.cause, 300), explanation: aiText(d.explanation, 2000), owner_steps: aiText(d.owner_steps, 2000),
        action: AI_ACTIONS.includes(d.action) ? d.action : "escalate", note: aiText(d.note, 1500), issue_title: aiText(d.issue_title, 120), issue_body: aiText(d.issue_body, 6000),
        // E101 (PR-122): its choices are menu ids, and only those; `revise` takes its note as words, in a fenced block.
        ai_options: aiOptions(d.options).map((o) => (o.id === "revise" && d.note ? { ...o, arg: d.note } : o)) });
    }
    const seen = hist.filter((h) => h.key === i.key && h.done).length;
    // E85e (PR-104): a set-up cause on main is reported with its steps; nothing is re-run and no AI is asked.
    if (i.action === "report" && !/:deploy:/.test(i.key)) {
      report(issue, i, { done: false, note: i.report_note || "nothing re-run and no AI asked: this is set-up, not code (the choices below)", options: choices(i) });
      continue;
    }
    if (i.action === "report") {
      report(issue, i, { done: false, escalate: true, note: "I never re-run a production deploy; the deploy doctor's comment and the run log say what failed", options: choices(i) });
      continue;
    }
    if (i.action === "rerun-failed" && i.kind === "main-failure" && /:deploy:/.test(i.key) && !i.safe_deploy) {
      report(issue, i, { done: false, escalate: true, note: "a deploy is never re-run by the supervisor", options: choices(i, [{ id: "rerun", arg: "devos-deploy (production) once the cause is fixed" }]) });
      continue;
    }
    if (i.action === "setup" || i.action === "none") {
      report(issue, i, i.action === "setup"
        ? { done: false, note: "nothing I can change: a secret, variable or permission is missing (see the \"Dev OS: setup needed\" issue)", options: choices(i, ["setup"]) }
        : { done: false, note: "no action needed" });
      continue;
    }
    if (["method-issue", "request-issue"].includes(i.action)) {
      // PR-94: only the second opinion chooses these, and an issue it would open is a proposal until you approve its exact text.
      if (hist.some((h) => h.key === i.key && h.action === i.action && h.day === today())) continue;
      const label = i.action === "method-issue" ? "devos:method" : "devos:request";
      const title = (i.issue_title || `${i.action === "method-issue" ? "Method fix" : "Request"}: ${i.cause}`).slice(0, 120);
      const body = `${i.issue_body || i.explanation || i.cause}\n\n_Proposed by the Dev OS supervisor (${i.kind}, ${i.task || "no task"}) and approved by the owner. The plan it starts still needs your merge._`;
      report(issue, i, { done: false, pending: { kind: "issue", label, title, body }, note: `proposed an issue (${label}); nothing is opened until you approve it`, options: choices(i, [{ id: "approve", arg: i.id }]) });
      continue;
    }
    if (i.action === "escalate") {
      report(issue, i, { done: false, escalate: true, note: "the diagnosis named no action the supervisor knows", options: choices(i) });
      continue;
    }
    if (["revise-with-note", "revise-continue"].includes(i.action) && !i.pr) {
      report(issue, i, { done: false, escalate: true, note: `wanted "${i.action}" but task/${i.task} has no open pull request`, options: choices(i) });
      continue;
    }
    if (i.action === "revise-with-note") {
      report(issue, i, { done: false, pending: { kind: "revise", pr: i.pr, note: i.note }, note: `proposed a revision of PR #${i.pr}`, options: choices(i, [{ id: "approve", arg: i.id }]) });
      continue;
    }
    // PR-94: a continuation the second opinion chose posts a command as you: it waits for your approval too, with fixed words.
    if (i.action === "revise-continue" && i.ai) {
      report(issue, i, { done: false, pending: { kind: "continue", pr: i.pr, text: continueText(`Approved by the owner from the Dev OS supervisor, ${i.id}`) }, note: `proposed a continuation of PR #${i.pr}`, options: choices(i, [{ id: "approve", arg: i.id }]) });
      continue;
    }
    if (seen >= (i.max ?? S.max_auto_per_key)) {
      report(issue, i, { done: false, escalate: true, note: `the same fix ("${i.action}") already ran ${seen} time(s) for this; I stopped`, options: choices(i) });
      continue;
    }
    const fn = AUTO[i.action];
    if (!fn) { report(issue, i, { done: false, escalate: true, note: `no automatic action "${i.action}"`, options: choices(i) }); continue; }
    let out;
    try { out = fn(i, facts); } catch (e) { out = { done: false, escalate: true, note: `the fix failed: ${String(e.message).slice(0, 300)}`, options: choices(i) }; }
    if (out.done || out.escalate) report(issue, i, out);
    else console.log(`deferred: ${i.key}: ${out.note}`);
  }
} else if (cmd === "classify") {
  // Diagnostics: how the rules read one past run (no action, nothing posted): a cycle run, or (E85e) with --workflow ci
  // or devos-deploy, a run of main's checks or deploy.
  const runId = opt("run");
  const workflow = opt("workflow") || "devos-cycle";
  const r = api(`repos/${REPO}/actions/runs/${runId}`);
  const facts = { event: { workflow, conclusion: r.conclusion, run: String(runId) }, active: [], task_prs: [], intake_prs: [], rescues: [], next_task: null,
    runs: workflow === "devos-cycle" ? [{ id: r.id, title: r.display_title, status: r.status, conclusion: r.conclusion, created: r.created_at, updated: r.updated_at, url: r.html_url }] : [] };
  for (const i of detect(facts)) console.log(JSON.stringify({ kind: i.kind, task: i.task, attempt: i.attempt, step: i.step, key: i.key, cause: i.cause, action: i.action, rescue: i.rescue || null, review_only: Boolean(i.review_only), ...(i.max ? { max: i.max } : {}), ...(i.owner_steps ? { owner_steps: i.owner_steps } : {}), ...(i.options ? { options: i.options } : {}), ...(i.report_note ? { report_note: i.report_note } : {}) }));
} else if (cmd === "approve") {
  const body = opt("body"); const m = body.match(/^\/devos (approve|reject) ([A-Za-z0-9-]{1,80})(\s|$)/);
  if (!m) process.exit(0);
  const issue = supervisorIssue();
  const hist = history(issue);
  const target = hist.find((h) => h.id === m[2] && h.pending && !hist.some((x) => x.decided === m[2]));
  if (!target) { gh(["api", `repos/${REPO}/issues/${issue}/comments`, "-f", `body=Dev OS supervisor: no pending proposal with id \`${m[2]}\`.`], { report: true }); process.exit(0); }
  const decided = `\n\n${marker({ decided: m[2], key: target.key, day: today() })}`;
  if (m[1] === "reject") { gh(["api", `repos/${REPO}/issues/${issue}/comments`, "-f", `body=Dev OS supervisor: \`${m[2]}\` rejected; nothing done.${decided}`], { report: true }); process.exit(0); }
  const p = target.pending;
  const pr = Number(p.pr);
  let done = "";
  if (p.kind === "issue") {
    const label = ["devos:method", "devos:request"].includes(p.label) ? p.label : "devos:request";
    const made = JSON.parse(gh(["api", `repos/${REPO}/issues`, "-f", `title=${String(p.title ?? "").slice(0, 120)}`, "-f", `body=${String(p.body ?? "")}`, "-f", `labels[]=${label}`], { owner: true }));
    done = `opened #${made.number} (${label}); its plan PR waits for your merge`;
  } else if (Number.isInteger(pr) && pr > 0) {
    const text = p.kind === "continue" ? String(p.text ?? "") : `/devos revise ${p.note} (Approved by the owner from the Dev OS supervisor, ${m[2]}.)`;
    gh(["api", `repos/${REPO}/issues/${pr}/comments`, "-f", `body=${text}`], { owner: true });
    done = `the ${p.kind === "continue" ? "continuation" : "revision"} is posted on PR #${pr}`;
  } else {
    done = "the proposal names no pull request; nothing posted";
  }
  gh(["api", `repos/${REPO}/issues/${issue}/comments`, "-f", `body=Dev OS supervisor: \`${m[2]}\` approved; ${done}.${decided}`], { report: true });
}

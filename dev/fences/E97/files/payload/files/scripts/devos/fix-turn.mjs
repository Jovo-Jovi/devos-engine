#!/usr/bin/env node
// E97 (PR-121): the runner's one fix turn, the same for every builder tool. After a builder run that finished the last
// stage with STATUS: DONE, the guards run. When they are red, the same tool, model and account get one more run
// (run-agent.sh with DEVOS_ONE_RUN=1: no other account or model, no restart in place, no retry, 15 minutes) with the
// failing lines; then the guards run again. Exactly once: nothing here loops, and nothing calls it a second time. The
// outcome is a record (.devos/fix-turn.json, the evidence's "## Fix turn", a run note), never a decision input: the
// checks and the review that follow are the same as without it. It never fails the step (exit 0); a wrong call exits 2.
//   node scripts/devos/fix-turn.mjs --task T01 --attempt 1 --tool cursor --model M --effort high --account 1 \
//     --code 0 --outcome ran --stage 1 --stages 1 --review-only false --left 40
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { P } from "./lib.mjs";

export const RUN_MINUTES = 15;
// The run's 15 minutes, and 5 for the guards around it and the rest of the Builder step (its timeout is 80 minutes).
export const NEEDED_MINUTES = 20;
const DIR = ".devos/fix-turn";

/** The last STATUS line of this attempt's last report section ("DONE", "HALT" or ""). */
export function reportStatus(text, attempt) {
  const heads = [...String(text).matchAll(new RegExp(`^## Attempt ${attempt}\\b.*$`, "gm"))];
  if (!heads.length) return "";
  return (String(text).slice(heads.at(-1).index).match(/^STATUS: (DONE|HALT)\b/gm) || []).pop()?.slice(8) || "";
}

/** "" when the fix turn may run; otherwise why not. */
export function notEligible(a, report) {
  if (a.reviewOnly) return "review-only";
  if (a.outcome !== "ran" || a.code !== "0") return `the builder run did not finish (exit ${a.code || "unknown"}${a.outcome && a.outcome !== "ran" ? `, ${a.outcome}` : ""})`;
  if (a.stage < a.stages) return `stage ${a.stage} of ${a.stages}, not the last`;
  const status = reportStatus(report, a.attempt);
  if (status !== "DONE") return status ? `the report says STATUS: ${status}` : `the report has no STATUS line for attempt ${a.attempt}`;
  return "";
}

/** The guards' failing lines, as the Cursor stop hook takes them: 40 at most. */
export const failing = (stdout) => String(stdout || "").split(/\r?\n/).filter((l) => /FAIL|^\s{4}/.test(l)).slice(0, 40);

function guards() {
  const r = spawnSync(process.execPath, ["scripts/guards/run-all.mjs"], { cwd: P(), encoding: "utf8", maxBuffer: 64 << 20 });
  return { ok: r.status === 0, lines: failing(r.stdout) };
}

function why(code, env) {
  if (env.outcome === "limited") return "usage limit (no other account or model is tried)";
  if (env.outcome === "unavailable") return "the model is not available on this account";
  if (code === "124") return `time (${RUN_MINUTES} minutes)`;
  if (code === "125" || code === "126") return "stalled";
  if (code === "137" || code === "143") return "stopped by a signal";
  const server = spawnSync(process.execPath, ["scripts/devos/limit-check.mjs", "--server", "--json", `${DIR}/builder.json`, "--err", `${DIR}/builder.err`, "--exit", code], { cwd: P(), encoding: "utf8" });
  return server.status === 0 ? "a temporary server error (not retried)" : `exit ${code}`;
}

function main() {
  const arg = (n, d = "") => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] ?? d : d; };
  const a = {
    task: arg("task"), attempt: Number(arg("attempt", "1")) || 1, tool: arg("tool"), model: arg("model"), effort: arg("effort"),
    account: arg("account"), code: arg("code"), outcome: arg("outcome"), stage: Number(arg("stage", "1")) || 1,
    stages: Number(arg("stages", "1")) || 1, reviewOnly: arg("review-only") === "true", left: Number(arg("left", "0")) || 0,
  };
  if (!a.task || !a.tool || !a.model) { console.error("fix-turn: --task, --tool and --model are required"); process.exit(2); }
  mkdirSync(P(DIR), { recursive: true });
  const record = { v: 1, state: "", reason: "", red_before: [], red_after: [], tool: a.tool, model: a.model, account: a.account, minutes: 0 };
  const finish = () => {
    writeFileSync(P(".devos/fix-turn.json"), `${JSON.stringify(record, null, 2)}\n`);
    const line = `Fix turn (PR-121): ${record.state}${record.reason ? `: ${record.reason}` : ""}.`;
    appendFileSync(P(".devos/accounts.md"), `- ${line}\n`);
    console.log(`::notice title=Dev OS::${line}`);
    process.exit(0);
  };
  const reportFile = P(`docs/reports/${a.task}.md`);
  const report = existsSync(reportFile) ? readFileSync(reportFile, "utf8") : "";
  const no = notEligible(a, report);
  if (no) { record.state = "not eligible"; record.reason = no; finish(); }
  const before = guards();
  if (before.ok) { record.state = "not needed"; finish(); }
  record.red_before = before.lines;
  if (a.left < NEEDED_MINUTES) { record.state = "stopped"; record.reason = `budget (${a.left} of the ${NEEDED_MINUTES} minutes it needs are left)`; finish(); }

  const prompt = existsSync(P(".devos/builder-prompt.md")) ? readFileSync(P(".devos/builder-prompt.md"), "utf8") : "";
  writeFileSync(P(`${DIR}/prompt.md`), [
    prompt.trimEnd(),
    "",
    "**The runner's fix turn (PR-121).** This attempt is already built: your earlier run finished with `STATUS: DONE`, and its work is in the working tree (`git status`, `git diff`). Do not redo, restart or extend it. After that run the guards are red:",
    "",
    "```",
    ...before.lines,
    "```",
    "",
    `Fix only these findings, inside the fence's \`- Paths:\`. Then run \`node scripts/guards/run-all.mjs\` again. Then update this attempt's section of \`docs/reports/${a.task}.md\` (\`## Attempt ${a.attempt}\`): add a line \`Fix turn:\` with what you fixed, and keep its \`STATUS: DONE\`; or, if a fix needs a path the fence protects or forbids, change it to \`STATUS: HALT\` with the reason, as the fence's STOP block says. This is the only fix turn: you have ${RUN_MINUTES} minutes, and only the checks and the review run after you.`,
    "",
  ].join("\n"));
  const t0 = Date.now();
  const env = { ...process.env, DEVOS_ONE_RUN: "1", DEVOS_ONE_ACCOUNT: a.account, DEVOS_BUDGET_MIN: String(RUN_MINUTES), DEVOS_RUN_BASE: `${DIR}/builder`, DEVOS_USAGE_STAGE: "builder-fix" };
  const run = spawnSync("bash", ["scripts/devos/run-agent.sh", "builder", a.tool, a.model, a.effort, `${DIR}/prompt.md`], { cwd: P(), env, stdio: "inherit" });
  record.minutes = Math.round((Date.now() - t0) / 6000) / 10;
  const envText = existsSync(P(`${DIR}/builder-run.env`)) ? readFileSync(P(`${DIR}/builder-run.env`), "utf8") : "";
  const ran = Object.fromEntries([...envText.matchAll(/^(\w+)="?([^"\n]*)"?$/gm)].map((m) => [m[1], m[2]]));
  const after = guards();
  record.red_after = after.lines;
  if (run.status !== 0 || !envText) { record.state = "stopped"; record.reason = `the run could not start (run-agent exit ${run.status})`; finish(); }
  if (ran.outcome !== "ran" || ran.code !== "0") { record.state = "stopped"; record.reason = why(ran.code, ran); finish(); }
  const now = existsSync(reportFile) ? readFileSync(reportFile, "utf8") : "";
  record.state = reportStatus(now, a.attempt) === "HALT" ? "halted" : after.ok ? "fixed" : "still red";
  finish();
}

if (process.argv[1] && process.argv[1].endsWith("fix-turn.mjs")) main();

// E93 (PR-115): no agent run loops or waits until its job's time limit. Every review, plan, revision and second opinion
// runs under the builder's watchdog; a review that gave no review runs again once; a halt with nothing but its report is
// reviewed light; the supervisor waits for a plan and reports a red main for missing scripts with no AI; and no prompt
// repeats a check without a limit.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cleanup } from "./harness.mjs";
import { reviewPlan } from "../payload/files/scripts/devos/review-mode.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = path.join(root, "bin", "devos.mjs");
const payload = path.join(root, "payload", "files");
const read = (file) => readFileSync(file, "utf8");
const windows = process.platform === "win32";
const FAST = { DEVOS_WATCHDOG_UNIT: "1", DEVOS_WATCHDOG_TICK: "1", DEVOS_IDLE_STOP: "3", DEVOS_PROGRESS_EVERY: "1", DEVOS_PROGRESS_UNIT: "1" };

// A project as devos install writes it, its reviewer on Cursor, and a stand-in `agent` that runs `body`.
function project(body) {
  const dir = mkdtempSync(path.join(tmpdir(), "devos-runaway-"));
  const installed = spawnSync(process.execPath, [bin, "install", dir, "--key", "DEMO"], { encoding: "utf8", windowsHide: true });
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  const configPath = path.join(dir, "devos.config.json");
  const cfg = JSON.parse(read(configPath));
  cfg.agents = { reviewer: { id: "rev", tool: "cursor", model: "grok-4.7-high" }, pool: [{ id: "b", tool: "cursor", model: "grok-4.7", default: true, note: "default builder", effort: "fence" }], policy: "always-default", raise_on_retry: false };
  writeFileSync(configPath, `${JSON.stringify(cfg, null, 2)}\n`);
  const fakes = path.join(dir, "fakes");
  mkdirSync(fakes);
  writeFileSync(path.join(fakes, "agent"), `#!/usr/bin/env node\n${body}\n`);
  chmodSync(path.join(fakes, "agent"), 0o755);
  mkdirSync(path.join(dir, ".devos", "supervisor"), { recursive: true });
  writeFileSync(path.join(dir, ".devos", "reviewer-prompt.md"), "Review T01, attempt 1.\n");
  return { dir, fakes };
}
function planAgent({ dir, fakes }, args, extra = {}) {
  const started = Date.now();
  const r = spawnSync("bash", ["scripts/devos/plan-agent.sh", ...args], {
    cwd: dir, encoding: "utf8", windowsHide: true,
    env: { PATH: `${fakes}${path.delimiter}${process.env.PATH ?? ""}`, HOME: dir, DEVOS_AGENT_MODE: "deep", CURSOR_KEY_1: "cursor-key", ...extra },
  });
  return { ...r, ms: Date.now() - started };
}
const REVIEW = ["reviewer", ".devos/reviewer-prompt.md", "devos/schemas/verdict.schema.json", ".devos/reviewer.json", "", "80"];
const OPINION = ["supervisor", "devos/prompts/supervisor.md", "devos/schemas/supervisor.schema.json", ".devos/supervisor/opinion.json", "", "40"];

test("no-runaway.test.mjs (a) a reviewer that does nothing is stopped by the watchdog, and the stop is named in the log", { skip: windows && "bash and a stand-in CLI" }, () => {
  const p = project("setTimeout(() => {}, 120000);");
  try {
    const r = planAgent(p, REVIEW, FAST);
    // DEVOS_IDLE_STOP 3 with a one-second minute: about 3 s, never the stand-in's 120.
    assert.ok(r.ms < 30000, `${r.ms} ms\n${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /^::notice title=Dev OS::reviewer: devos-stuck: nothing changed in the tree, the CLI output or the CPU use for 3 minutes/m);
    assert.match(r.stdout, /^reviewer exit code: 126 \(cursor grok-4\.7-high, account 1\)$/m);
  } finally {
    cleanup(p.dir);
  }
});

test("no-runaway.test.mjs (b) a second opinion that keeps working stops at its stage's budget, and its line names the last action", { skip: windows && "bash and a stand-in CLI" }, () => {
  const call = JSON.stringify({ type: "tool_call", subtype: "started", call_id: "c1", tool_call: { readToolCall: { args: { path: "docs/SCOPE.md" } } } });
  const p = project(`setInterval(() => process.stdout.write(${JSON.stringify(call + "\n")}), 400);`);
  try {
    const r = planAgent(p, OPINION, FAST);
    // A second opinion's budget is 20 minutes: 20 one-second minutes here.
    assert.ok(r.ms >= 18000 && r.ms < 60000, `${r.ms} ms\n${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /^::notice title=Dev OS::supervisor: devos-watchdog: stopped after the 20-minute supervisor budget$/m);
    assert.match(r.stdout, /^supervisor exit code: 124 /m);
    assert.ok(r.stdout.split("\n").some((line) => /^supervisor · cursor grok-4\.7-high · .* min · no answer yet · last action: running read: docs\/SCOPE\.md$/.test(line)), r.stdout);
    // The watchdog's own lines go to its log, not the step's: one line a minute in the step's log.
    assert.equal(r.stdout.split("\n").some((line) => / file\(s\) changed/.test(line)), false, r.stdout);
    assert.match(read(path.join(p.dir, ".devos", "supervisor", "opinion-watchdog.log")), / file\(s\) changed/);
  } finally {
    cleanup(p.dir);
  }
});

test("no-runaway.test.mjs (c) a run that ends is not held for the rest of the watchdog's tick", { skip: windows && "bash and a stand-in CLI" }, () => {
  const result = JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Reviewed.", duration_ms: 1 });
  const p = project(`process.stdout.write(${JSON.stringify(result + "\n")});`);
  try {
    // The default tick is 20 s; the wait now ends with the CLI.
    const r = planAgent(p, REVIEW);
    assert.match(r.stdout, /^reviewer exit code: 0 /m, r.stdout + r.stderr);
    assert.ok(r.ms < 12000, `${r.ms} ms`);
  } finally {
    cleanup(p.dir);
  }
});

test("no-runaway.test.mjs (d) a halt that changed only its report is reviewed light; the report's word alone never is", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "devos-runaway-"));
  try {
    const installed = spawnSync(process.execPath, [bin, "install", dir, "--key", "DEMO"], { encoding: "utf8", windowsHide: true });
    assert.equal(installed.status, 0, installed.stdout + installed.stderr);
    const cfg = JSON.parse(read(path.join(dir, "devos.config.json")));
    cfg.agents = { reviewer: { id: "rev", tool: "claude", model: "claude-opus-5-5", effort: "xhigh", gate_effort: "xhigh", light_effort: "low" }, pool: [{ id: "b", tool: "cursor", model: "grok-4.7", default: true, note: "default builder", effort: "fence" }], policy: "always-default", raise_on_retry: false };
    const row = { task: "T01", risk: 3, gate: "G-Checks", verdict: "—" };
    const halt = reviewPlan(row, ["docs/reports/T01.md"], 1, cfg, { halted: true });
    assert.deepEqual([halt.mode, halt.effort, halt.reasons], ["light", "low", ["the builder halted and changed only its report"]]);
    assert.equal(reviewPlan(row, ["docs/reports/T01.md", "package.json"], 1, cfg, { halted: true }).mode, "deep");
    assert.equal(reviewPlan(row, ["docs/reports/T01.md"], 1, cfg).mode, "deep");
    assert.equal(reviewPlan(row, [], 1, cfg, { halted: true }).mode, "deep");
    // The latest attempt's STATUS decides.
    const halted = (text) => {
      mkdirSync(path.join(dir, "docs", "reports"), { recursive: true });
      writeFileSync(path.join(dir, "docs", "reports", "T01.md"), text);
      const url = pathToFileURL(path.join(payload, "scripts", "devos", "review-mode.mjs")).href;
      const r = spawnSync(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(url)}); console.log(m.reportHalted("T01"));`], { encoding: "utf8", env: { ...process.env, DEVOS_ROOT: dir } });
      return r.stdout.trim();
    };
    assert.equal(halted("# T01\n\n## Attempt 1\n\nSTATUS: HALT\n"), "true");
    assert.equal(halted("# T01\n\n## Attempt 1\n\nSTATUS: HALT\n\n## Attempt 2\n\nSTATUS: DONE\n"), "false");
  } finally {
    cleanup(dir);
  }
});

function ruleGh(dir, rules) {
  writeFileSync(path.join(dir, "rules.json"), JSON.stringify(rules));
  writeFileSync(path.join(dir, "gh"), `#!/usr/bin/env node
const fs = require("fs"), p = require("path");
const line = process.argv.slice(2).join(" ");
for (const [re, out] of JSON.parse(fs.readFileSync(p.join(${JSON.stringify(dir)}, "rules.json"), "utf8"))) {
  if (new RegExp(re).test(line)) { process.stdout.write(out); process.exit(0); }
}
process.stdout.write("null");
`);
  chmodSync(path.join(dir, "gh"), 0o755);
}
function staged() {
  const dir = mkdtempSync(path.join(tmpdir(), "devos-runaway-sup-"));
  assert.equal(spawnSync(process.execPath, [path.join(root, "tools", "stage.mjs"), dir], { encoding: "utf8", windowsHide: true }).status, 0);
  spawnSync("git", ["init", "-q"], { cwd: dir });
  const tpl = read(path.join(root, "payload", "templates", "devos", "project.json")).replaceAll("__PROJECT_KEY__", "DEMO");
  writeFileSync(path.join(dir, "devos", "project.json"), `${JSON.stringify(JSON.parse(tpl), null, 2)}\n`);
  assert.equal(spawnSync(process.execPath, ["scripts/devos/config.mjs", "--write"], { cwd: dir, encoding: "utf8", windowsHide: true }).status, 0);
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "PHASES.md"), "# Phases\n\n| Task | Phase | Station | Name | Risk | Gate | Done | Verdict |\n|---|---|---|---|---|---|---|---|\n| T01 | P0 | setup | The scripts | 3 | — | [ ] | — |\n");
  return dir;
}

test("no-runaway.test.mjs (e) a red main for missing scripts is reported with no AI, and nothing starts while a plan is made", { skip: windows && "a stand-in gh" }, () => {
  const dir = staged();
  const fakes = mkdtempSync(path.join(tmpdir(), "devos-runaway-gh-"));
  try {
    // run-checks.mjs's summary, as learn-coptic's main printed it on 2026-12-01.
    const log = ["MISSING            guards", "MISSING            typecheck", "FAIL               lint", "MISSING            test", "PASS               build", "required checks failed: guards, typecheck, lint, test", "##[error]Process completed with exit code 1."]
      .map((l) => `checks\tGuards, typecheck, lint, test, build\t2026-12-01T10:21:04Z ${l}`).join("\n");
    const rules = [
      ["^run view 901 --repo devtest/demo --log-failed$", log],
      ["actions/runs/901/jobs", JSON.stringify({ jobs: [{ id: 78, name: "checks", conclusion: "failure", steps: [{ name: "Guards, typecheck, lint, test, build (+ e2e when present)", conclusion: "failure" }] }] })],
      ["issues\\?labels=", '[{"number":50}]'],
      ["--paginate", "[[]]"],
    ];
    const env = { ...process.env, PATH: `${fakes}${path.delimiter}${process.env.PATH}`, REPO: "devtest/demo", GH_TOKEN: "t", REPORT_TOKEN: "t", EVENT_NAME: "workflow_run", WF_NAME: "ci", WF_PATH: ".github/workflows/ci.yml", WF_RUN_ID: "901", WF_CONCLUSION: "failure" };
    const scan = () => {
      const r = spawnSync(process.execPath, ["scripts/devos/supervisor.mjs", "scan", "--dry-run"], { cwd: dir, encoding: "utf8", env, windowsHide: true });
      assert.equal(r.status, 0, r.stderr || r.stdout);
      return JSON.parse(read(path.join(dir, ".devos", "supervisor", "incidents.json")));
    };
    ruleGh(fakes, rules);
    const first = scan();
    assert.deepEqual(first.map((i) => [i.kind, i.task, i.action]), [["main-failure", "", "report"], ["idle", "T01", "dispatch-next"]]);
    assert.match(first[0].cause, /^the checks on main need scripts package\.json does not have \(guards, typecheck, test\), and lint fails\./);
    // A change request being planned: the next task waits for its plan.
    ruleGh(fakes, [["actions/workflows/devos-intake\\.yml/runs", JSON.stringify({ workflow_runs: [{ id: 7, status: "in_progress" }] })], ...rules]);
    assert.deepEqual(scan().map((i) => [i.kind, i.action]), [["main-failure", "report"]]);
  } finally {
    cleanup(dir);
    cleanup(fakes);
  }
});

test("no-runaway.test.mjs (f) a review that gave no review runs again once per attempt", { skip: windows && "a stand-in gh" }, () => {
  const dir = staged();
  const fakes = mkdtempSync(path.join(tmpdir(), "devos-runaway-gh-"));
  try {
    const log = "publish\tThe review\t2026-12-01T12:57:00Z ::error title=Dev OS::the review job ended failure with no review of this attempt; the builder's work is on the branch, so the review runs again (review only)\npublish\tThe review\t2026-12-01T12:57:01Z ##[error]Process completed with exit code 1.";
    ruleGh(fakes, [
      ["^run view 77 --repo devtest/demo --log-failed$", log],
      ["actions/runs/77/jobs", JSON.stringify({ jobs: [{ id: 9, name: "publish", conclusion: "failure", steps: [{ name: "The review", conclusion: "failure" }] }] })],
      ["actions/runs/77$", JSON.stringify({ id: 77, display_title: "devos T01 · attempt 1", status: "completed", conclusion: "failure", created_at: "2026-12-01T12:38:45Z", updated_at: "2026-12-01T12:58:00Z", html_url: "https://example.test/77" })],
    ]);
    const r = spawnSync(process.execPath, ["scripts/devos/supervisor.mjs", "classify", "--run", "77"], { cwd: dir, encoding: "utf8", windowsHide: true, env: { ...process.env, PATH: `${fakes}${path.delimiter}${process.env.PATH}`, REPO: "devtest/demo", GH_TOKEN: "t" } });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const found = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(found.map((i) => [i.key, i.action, i.review_only, i.max]), [["T01:a1:review-rerun", "redispatch", true, 1]]);
    // The cap reads each incident's own limit before the default.
    assert.match(read(path.join(payload, "scripts", "devos", "supervisor.mjs")), /if \(seen >= \(i\.max \?\? S\.max_auto_per_key\)\) \{/);
  } finally {
    cleanup(dir);
    cleanup(fakes);
  }
});

test("no-runaway.test.mjs (g) no prompt repeats a check without a limit; a planner asks a deciding question at once", () => {
  const files = ["devos/prompts/reviewer.md", "devos/prompts/intake.md", "devos/prompts/method.md", "devos/prompts/revise.md", "devos/prompts/blueprint.md", "dot-claude/skills/devos-fence-writing/SKILL.md"];
  for (const rel of files) {
    const text = read(path.join(payload, rel)).replace(/\s+/g, " ");
    assert.equal(/until it (prints|says) OK|until none is left|run it again until/i.test(text), false, rel);
    assert.match(text, /fix its findings and run it again: three runs at most/, rel);
  }
  const skill = read(path.join(payload, "dot-claude/skills/devos-fence-writing/SKILL.md")).replace(/\s+/g, " ");
  assert.match(skill, /Run the `fence-auditor` agent on it once; fix every BLOCKER and DEFECT it reports\. Do not run it again \(PR-115\)\./);
  assert.match(read(path.join(payload, "devos/prompts/reviewer.md")).replace(/\s+/g, " "), /run the `fence-auditor` agent once and fix every BLOCKER and DEFECT it reports; do not run it again\./);
  assert.match(read(path.join(payload, "devos/prompts/intake.md")).replace(/\s+/g, " "), /\*\*Answer B as soon as you find such a question \(PR-115\):\*\*/);
  // The precedent, its live maximum and the changelog say so.
  const precedents = read(path.join(payload, "docs/method/PRECEDENTS.md"));
  assert.equal(precedents.split("\n").filter((l) => l.startsWith("| PR-115 | **No agent run loops or waits until its job's time limit.**")).length, 1);
  assert.ok(Number(precedents.match(/\*\*Live maximum: PR-(\d+)\.\*\*/)?.[1]) >= 115);
  assert.match(read(path.join(root, "CHANGELOG.md")).split("\n## ").find((s) => s.startsWith("1.14.2 — ")) ?? "", /No agent run loops or waits until its job's time limit \(PR-115\)/);
});

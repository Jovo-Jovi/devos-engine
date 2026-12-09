// E97 (PR-121): the runner's one fix turn. The step's own scripts (fix-turn.mjs, run-agent.sh, the guards) run in an
// installed project with a stand-in Codex CLI, so every tool's path is the same one (the registry's command line).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = process.platform === "win32" && "bash scripts";
const git = (args, cwd) => spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
// Built at run time, so no file of the engine holds the pattern guard:secrets and gitleaks look for.
const SECRET = `VERCEL_TOKEN=${"a1".repeat(12)}\n`;

function project({ report = "## Attempt 1\n\nSTATUS: DONE\n", red = true } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "devos-fix-"));
  assert.equal(git(["init", "-q"], dir).status, 0);
  const installed = spawnSync(process.execPath, [path.join(root, "bin", "devos.mjs"), "install", dir, "--key", "DEMO"], { encoding: "utf8", windowsHide: true });
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  cpSync(path.join(root, "test", "fixtures", "docs"), path.join(dir, "docs"), { recursive: true });
  for (const [k, v] of [["user.email", "devos@example.com"], ["user.name", "devos"], ["core.autocrlf", "false"], ["gc.auto", "0"]]) git(["config", k, v], dir);
  assert.equal(git(["add", "-A"], dir).status, 0);
  assert.equal(git(["commit", "-q", "-m", "init"], dir).status, 0);
  mkdirSync(path.join(dir, "docs", "reports"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "reports", "T01.md"), report);
  if (red) writeFileSync(path.join(dir, "notes.txt"), SECRET);
  mkdirSync(path.join(dir, ".devos"), { recursive: true });
  writeFileSync(path.join(dir, ".devos", "builder-prompt.md"), "Execute docs/fences/T01.md exactly — attempt 1.\n");
  // The builder's own run, which the fix turn must leave as it was.
  writeFileSync(path.join(dir, ".devos", "builder.json"), '{"result":"main run"}\n');
  writeFileSync(path.join(dir, ".devos", "builder-run.env"), "code=0\nused=1\naccounts=\"1 2\"\nmodel=M\noutcome=ran\n");
  // The stand-in CLI: every call is counted, its prompt kept, and $FIX says what it does.
  const bin = path.join(dir, ".bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "codex"), [
    "#!/bin/sh",
    "echo \"$CODEX_API_KEY\" >> \"$CALLS\"",
    "cat > \"$PROMPT_SEEN\"",
    "prev=''; last=''",
    "for arg in \"$@\"; do if [ \"$prev\" = '-o' ]; then last=$arg; fi; prev=$arg; done",
    "case \"$FIX\" in",
    "  fix) rm -f notes.txt; printf 'Fix turn: removed notes.txt\\n' >> docs/reports/T01.md ;;",
    "  halt) printf '\\nSTATUS: HALT\\n' >> docs/reports/T01.md ;;",
    "  limit) echo \"You've hit your usage limit\" >&2; exit 1 ;;",
    "  server) echo 'unexpected status 503 Service Unavailable' >&2; exit 1 ;;",
    "esac",
    "printf '%s\\n' DONE > \"$last\"",
    "exit 0",
    "",
  ].join("\n"), { mode: 0o755 });
  return dir;
}

function turn(dir, fix, extra = [], env = {}) {
  const opts = { task: "T01", attempt: "1", tool: "codex", model: "M", effort: "high", account: "1", code: "0", outcome: "ran", stage: "1", stages: "1", "review-only": "false", left: "60" };
  for (let i = 0; i < extra.length; i += 2) opts[extra[i].slice(2)] = extra[i + 1];
  const r = spawnSync(process.execPath, ["scripts/devos/fix-turn.mjs", ...Object.entries(opts).flatMap(([k, v]) => [`--${k}`, v])], {
    cwd: dir, encoding: "utf8", windowsHide: true,
    env: { ...process.env, PATH: `${path.join(dir, ".bin")}${path.delimiter}${process.env.PATH ?? ""}`, CODEX_KEY_1: "key-one", CODEX_KEY_2: "key-two",
      FIX: fix, CALLS: path.join(dir, ".calls"), PROMPT_SEEN: path.join(dir, ".prompt"), DEVOS_WATCHDOG_TICK: "1", ...env },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const record = JSON.parse(readFileSync(path.join(dir, ".devos", "fix-turn.json"), "utf8"));
  const calls = existsSync(path.join(dir, ".calls")) ? readFileSync(path.join(dir, ".calls"), "utf8").trim().split("\n").filter(Boolean) : [];
  return { record, calls, out: r.stdout };
}

const done = (dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

test("fix-turn.test.mjs (a) green guards: not needed, and no agent runs", { skip }, () => {
  const dir = project({ red: false });
  try {
    const { record, calls, out } = turn(dir, "fix");
    assert.deepEqual([record.state, calls.length], ["not needed", 0]);
    assert.match(out, /::notice title=Dev OS::Fix turn \(PR-121\): not needed\./);
  } finally { done(dir); }
});

test("fix-turn.test.mjs (b) red, then fixed: exactly one run, on the same account, recorded as builder-fix", { skip }, () => {
  const dir = project();
  try {
    const { record, calls } = turn(dir, "fix");
    assert.deepEqual([record.state, calls], ["fixed", ["key-one"]]);
    assert.equal(record.red_before.some((l) => /guard:secrets\s+FAIL/.test(l)), true, record.red_before.join("\n"));
    assert.deepEqual(record.red_after, []);
    const prompt = readFileSync(path.join(dir, ".prompt"), "utf8");
    assert.match(prompt, /^Execute docs\/fences\/T01\.md exactly — attempt 1\.\n\n\*\*The runner's fix turn \(PR-121\)\.\*\*/);
    assert.match(prompt, /guard:secrets\s+FAIL/);
    assert.equal(prompt.includes("a1a1a1a1"), false, "the prompt holds the findings, not the secret");
    const usage = readFileSync(path.join(dir, ".devos", "usage", "pending.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(usage.map((u) => u.stage), ["builder-fix"]);
    // The builder's own run is untouched: the fix turn's files are its own.
    assert.equal(readFileSync(path.join(dir, ".devos", "builder.json"), "utf8"), '{"result":"main run"}\n');
    assert.match(readFileSync(path.join(dir, ".devos", "builder-run.env"), "utf8"), /^used=1\naccounts="1 2"\nmodel=M\noutcome=ran$/m);
    assert.equal(existsSync(path.join(dir, ".devos", "fix-turn", "builder-run.env")), true);
    assert.match(readFileSync(path.join(dir, ".devos", "accounts.md"), "utf8"), /^- Fix turn \(PR-121\): fixed\.$/m);
  } finally { done(dir); }
});

test("fix-turn.test.mjs (c) still red after its one run, or halted by the builder: never a second run", { skip }, () => {
  for (const [fix, state] of [["none", "still red"], ["halt", "halted"]]) {
    const dir = project();
    try {
      const { record, calls } = turn(dir, fix);
      assert.deepEqual([record.state, calls.length], [state, 1], fix);
      assert.equal(record.red_after.some((l) => /guard:secrets\s+FAIL/.test(l)), true);
    } finally { done(dir); }
  }
});

test("fix-turn.test.mjs (d) not eligible: no guards spent on it and no run", { skip }, () => {
  const cases = [
    [{ report: "## Attempt 1\n\nSTATUS: HALT\n" }, [], "the report says STATUS: HALT"],
    [{ report: "## Attempt 1\n\nSTATUS: DONE\n\n## Attempt 2\n\nnothing yet\n" }, ["--attempt", "2"], "the report has no STATUS line for attempt 2"],
    [{}, ["--stage", "1", "--stages", "2"], "stage 1 of 2, not the last"],
    [{}, ["--code", "124"], "the builder run did not finish (exit 124)"],
    [{}, ["--outcome", "limited", "--code", "1"], "the builder run did not finish (exit 1, limited)"],
    [{}, ["--review-only", "true"], "review-only"],
  ];
  for (const [opts, extra, reason] of cases) {
    const dir = project(opts);
    try {
      const { record, calls } = turn(dir, "fix", extra);
      assert.deepEqual([record.state, record.reason, calls.length, record.red_before], ["not eligible", reason, 0, []]);
    } finally { done(dir); }
  }
});

test("fix-turn.test.mjs (e) under 20 minutes left: stopped, budget, and no run", { skip }, () => {
  const dir = project();
  try {
    const { record, calls } = turn(dir, "fix", ["--left", "19"]);
    assert.deepEqual([record.state, record.reason, calls.length], ["stopped", "budget (19 of the 20 minutes it needs are left)", 0]);
  } finally { done(dir); }
});

test("fix-turn.test.mjs (f) one run only: a limit or a server error stops it, with no other account, no retry and nothing parked", { skip }, () => {
  for (const [fix, reason] of [["limit", "usage limit (no other account or model is tried)"], ["server", "a temporary server error (not retried)"]]) {
    const dir = project();
    try {
      const { record, calls } = turn(dir, fix);
      assert.deepEqual([record.state, record.reason, calls], ["stopped", reason, ["key-one"]], fix);
      assert.equal(existsSync(path.join(dir, ".devos", "limits")), false, "no limit file: nothing is parked");
    } finally { done(dir); }
  }
});

test("fix-turn.test.mjs (g) Cursor's stop hook steps aside for the runner, and only there", { skip }, () => {
  const dir = project();
  try {
    const hook = (env) => spawnSync(process.execPath, [".cursor/hooks/stop-guards.mjs"], { cwd: dir, encoding: "utf8", input: '{"status":"completed"}', env: { ...process.env, ...env } }).stdout;
    assert.equal(hook({ DEVOS_FIX_TURN: "runner" }), "{}");
    assert.match(JSON.parse(hook({ DEVOS_FIX_TURN: "" })).followup_message, /^Dev OS guards failed:\n.*guard:secrets\s+FAIL/s);
  } finally { done(dir); }
});

test("fix-turn.test.mjs (h) the work job runs it once, in the Builder step, after the builder's run", () => {
  const work = readFileSync(path.join(root, "payload", "files", "dot-github", "workflows", "devos-work.yml"), "utf8");
  const step = work.slice(work.indexOf("      - name: Builder (the project's builder agent)"), work.indexOf("      - name: Guard — builder surface"));
  assert.equal(step.includes("          DEVOS_FIX_TURN: runner\n"), true);
  assert.equal(work.split("scripts/devos/fix-turn.mjs").length - 1, 1);
  assert.equal(step.indexOf("bash scripts/devos/run-agent.sh builder") < step.indexOf("node scripts/devos/fix-turn.mjs"), true);
  assert.match(step, /--left \$\(\( 80 - \(\$\(date \+%s\) - step_t0\) \/ 60 \)\)/);
  assert.match(step, /^ {8}timeout-minutes: 80$/m);
  const evidence = readFileSync(path.join(root, "payload", "files", "scripts", "devos", "evidence.mjs"), "utf8");
  assert.equal(evidence.includes('existsSync(P(".devos/fix-turn.json"))'), true);
  assert.equal(evidence.includes('"## Fix turn (PR-121)"'), true);
});

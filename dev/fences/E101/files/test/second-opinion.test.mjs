// E87b (PR-110): the supervisor's and the doctor's second opinions run on any tool, in a job of their own, and the local
// loop runs any tool.
//   (a) the second opinions' workflow reads only, holds only the four keys its caller passes, and hands back only the
//       contract; its callers give it a read-only token, and the jobs that act run no agent; review-user.sh is gone;
//   (b) the doctor's second opinion on a tool that answers in a file (Cursor), run as written: its key under its own
//       name, its progress line, its answer in the contract, scrubbed of the key, and the report the doctor posts;
//   (c) a pull request from a fork gets the fixed rules only, and its report says why;
//   (d) the tool and the names of its secrets come from main's config and registry, by the steps as written;
//   (e) the local loop builds and reviews with the registry's command lines (Claude Code on its standard input, Cursor
//       answering in a file) and reads the review into the agent output contract;
//   (f) on Windows, a .cmd shim gets every argument exactly, a JSON schema included.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cleanup } from "./harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = path.join(root, "bin", "devos.mjs");
const PAYLOAD = path.join(root, "payload", "files");
const SCRIPTS = path.join(PAYLOAD, "scripts", "devos");
const WORKFLOWS = path.join(PAYLOAD, "dot-github", "workflows");
const windows = process.platform === "win32";
const read = (name) => readFileSync(path.join(WORKFLOWS, name), "utf8").replaceAll("\r\n", "\n");
const FAST = { DEVOS_PROGRESS_EVERY: "1", DEVOS_PROGRESS_UNIT: "1" };
const { fromFork } = await import(pathToFileURL(path.join(SCRIPTS, "doctor.mjs")).href);
const { launch, unstream, answerSection } = await import(pathToFileURL(path.join(SCRIPTS, "loop.mjs")).href);

function job(text, name) {
  const at = text.search(new RegExp(`^ {2}${name}:\\s*$`, "m"));
  assert.notEqual(at, -1, `job ${name}`);
  const rest = text.slice(at + 1);
  const end = rest.search(/^ {2}[a-z][a-z0-9-]*:\s*$/m);
  return end === -1 ? text.slice(at) : text.slice(at, at + 1 + end);
}
function stepRun(text, name) {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => line.trim() === `- name: ${name}`);
  assert.notEqual(at, -1, `no step named ${name}`);
  const n = lines.findIndex((line, i) => i > at && /^\s+run: (\|)?/.test(line));
  if (!lines[n].trim().endsWith("|")) return lines[n].trim().slice(5);
  const indent = lines[n].indexOf("run:") + 2;
  const body = [];
  for (let i = n + 1; i < lines.length && (lines[i].trim() === "" || lines[i].search(/\S/) >= indent); i += 1) body.push(lines[i].slice(indent));
  return body.join("\n");
}
const code = (text) => text.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");
function fake(dir, name, body) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(path.join(dir, name), 0o755);
}
/** An installed project whose agents are these (its config written as devos install writes it). */
function project(agents) {
  const parent = mkdtempSync(path.join(tmpdir(), "devos-opinion-"));
  const dir = path.join(parent, "project");
  const installed = spawnSync(process.execPath, [bin, "install", dir, "--key", "DEMO"], { encoding: "utf8", windowsHide: true });
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  const file = path.join(dir, "devos.config.json");
  const cfg = JSON.parse(readFileSync(file, "utf8"));
  cfg.agents = agents;
  writeFileSync(file, `${JSON.stringify(cfg, null, 2)}\n`);
  return { parent, dir };
}
const CURSOR_REVIEWS = { reviewer: { id: "rev", tool: "cursor", model: "grok-4.7-high" },
  pool: [{ id: "b", tool: "claude", model: "claude-opus-5-5", default: true, note: "builder", effort: "fence" }], policy: "always-default", raise_on_retry: false };

test("second-opinion.test.mjs (a) the second opinions' job reads only and holds only its caller's four keys; the jobs that act run no agent", () => {
  const opinion = read("devos-second-opinion.yml");
  assert.match(opinion, /^on:\n {2}workflow_call:\n/m);
  assert.match(opinion, /^permissions:\n {2}contents: read\n\njobs:\n/m);
  assert.match(job(opinion, "opinion"), /^ {4}permissions:\n {6}contents: read\n {4}env:/m);
  assert.equal(/: write|id-token|DEVOS_PAT|OWNER_TOKEN|VERCEL|SUPABASE|FIREBASE|toJSON\(secrets\)|secrets\[|GH_TOKEN|github\.token/.test(code(opinion)), false);
  for (const line of code(opinion).split("\n")) assert.equal(/\bgh (pr|issue|api|workflow|run)\b|git push|statuses\//.test(line), false, line.trim());
  for (const m of opinion.matchAll(/uses: actions\/checkout@[0-9a-f]{40} # v6\.0\.2\n\s+with:\n(?:\s+\w[\w-]*: .*\n)*/g)) assert.match(m[0], /persist-credentials: false/);
  // Main's scripts check the tool against main's config, install its CLI, and run it through plan-agent.sh.
  const tree = stepRun(opinion, "The tree it reads, under main's method files");
  assert.match(tree, /\[ "\$tool" = "\$TOOL" \] \|\| \{ echo "::error title=Dev OS::the reviewer agent is \$\{tool:-none\} now, but this job holds the keys of \$TOOL; run it again"; exit 1; \}/);
  assert.match(tree, /for p in \.github scripts\/devos scripts\/guards devos devos\.config\.json CLAUDE\.md CLAUDE\.local\.md \.claude \.cursor \.mcp\.json; do/);
  assert.match(tree, /tar --exclude=\.\/\.git -C "\$src" -cf - \. \| tar -xf - -C "\$TREE"/);
  assert.equal(stepRun(opinion, "The reviewer agent's CLI, at its pin (PR-93)"), 'bash scripts/devos/install-agent.sh "$TOOL"');
  // Each caller: a read-only token, the inputs the workflow declares, and the acting job downloads only the contract.
  for (const [file, caller, acting, stage, facts] of [
    ["devos-supervisor.yml", "supervise", "act", "supervisor", "devos-supervisor-${{ github.run_id }}"],
    ["devos-doctor.yml", "doctor", "report", "doctor", "devos-doctor-facts-pr${{ needs.doctor.outputs.pr }}"],
  ]) {
    const text = read(file);
    const call = job(text, "opinion");
    assert.match(call, new RegExp(`^ {4}needs: ${caller}\\n {4}if: needs\\.${caller}\\.outputs\\.ask_opinion == 'true' && needs\\.${caller}\\.outputs\\.tool != ''\\n {4}permissions:\\n {6}contents: read\\n {4}uses: \\./\\.github/workflows/devos-second-opinion\\.yml\\n`, "m"), file);
    assert.ok(call.includes(`      stage: ${stage}\n      tool: \${{ needs.${caller}.outputs.tool }}\n      facts: ${facts}\n`), file);
    const act = job(text, acting);
    assert.match(act, new RegExp(`^ {4}needs: \\[${caller}, opinion\\]\\n {4}if: always\\(\\) && needs\\.${caller}\\.result == 'success'`, "m"), file);
    assert.ok(act.includes(`          name: ${facts}-opinion\n          path: .devos/${stage}/opinion\n`), file);
    for (const block of act.matchAll(/run: \|?\n?((?: {10}.*\n)+| .*\n)/g)) assert.equal(/plan-agent\.sh|run-agent\.sh|\bclaude -p|\bagent -p|codex exec|gemini -p/.test(block[1]), false, `${file}: ${block[1]}`);
    assert.equal(/review-user\.sh|scrub\.mjs|claude\.json/.test(text), false, file);
  }
  // review-user.sh, and the MCP server only it used, are gone from the payload and its manifest.
  for (const gone of ["review-user.sh", "mcp-devos.mjs"]) {
    assert.equal(existsSync(path.join(SCRIPTS, gone)), false, gone);
    assert.equal(readFileSync(path.join(root, "payload", "manifest.json"), "utf8").includes(`scripts/devos/${gone}`), false, gone);
  }
  for (const file of readdirSync(WORKFLOWS)) assert.equal(/review-user\.sh|mcp-devos/.test(read(file)), false, file);
});

test("second-opinion.test.mjs (b) the doctor's second opinion on Cursor, run as written: its key, its line, its answer in the contract, scrubbed, and the report", { skip: windows && "bash" }, () => {
  const p = project(CURSOR_REVIEWS);
  try {
    const doctor = path.join(p.dir, ".devos", "doctor");
    mkdirSync(doctor, { recursive: true });
    writeFileSync(path.join(doctor, "findings.json"), JSON.stringify({ pr: 7, sha: "abc1234def", short: "abc1234", branch: "task/T05", task: "T05", state: "open", labels: [], items: [{ key: "ci", label: "Checks", level: "block", state: "failed", todo: [] }], ask_opinion: true, fork: false, evidence: [] }));
    writeFileSync(path.join(doctor, "ci-failure.log"), "src/a.ts(3,1): error TS2322\n");
    const fakes = path.join(p.parent, "fakes");
    // Cursor reads its prompt from the file its last argument names, and writes its answer where the prompt says.
    fake(fakes, "agent", [
      'prompt=$(printf "%s" "${@: -1}" | sed -n "s/.*in the file \\([^ ]*\\)\\. Read.*/\\1/p")',
      "answer=$(sed -n 's/.*write your answer to `\\([^`]*\\)`.*/\\1/p' \"$prompt\" | head -1)",
      'printf "%s\\n" "$*" > "$PWD/.devos/agent-args.txt"',
      "sleep 2.5",
      'printf "%s\\n" \'{"category":"code","cause":"a type error in src/a.ts:3","evidence":"src/a.ts(3,1): error TS2322","revise_note":"Fix the type of x in src/a.ts.","human_action":"none"}\' > "$answer"',
      'echo "{\\"type\\":\\"result\\",\\"subtype\\":\\"success\\",\\"is_error\\":false,\\"result\\":\\"done with $CURSOR_API_KEY\\"}"',
    ].join("\n"));
    const text = read("devos-second-opinion.yml");
    const env = { ...process.env, ...FAST, PATH: `${fakes}${path.delimiter}${process.env.PATH}`, STAGE: "doctor", DEVOS_ROOT: p.dir, DEVOS_AGENT_MODE: "deep", DEVOS_KEY_1: "ck-test-one", GITHUB_STEP_SUMMARY: path.join(p.parent, "summary.md") };
    const run = spawnSync("bash", ["-e", "-c", stepRun(text, "Second opinion (the project's reviewer agent, its own job, no write token)")], { cwd: p.dir, encoding: "utf8", env });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.ok(run.stdout.split("\n").some((line) => /^doctor · cursor grok-4\.7-high · effort high, from the model name · \d+ min · (answer written|no answer yet)$/.test(line)), run.stdout);
    assert.match(readFileSync(path.join(p.dir, ".devos", "agent-args.txt"), "utf8"), /^-p --force --trust --model grok-4\.7-high --output-format stream-json Your instructions for this run are in the file \.devos\/doctor\/opinion-answer-prompt\.md\./);
    // Back to the caller: only the contract, with no key in it.
    const out = path.join(p.parent, "runner-temp");
    mkdirSync(out, { recursive: true });
    const hand = spawnSync("bash", ["-e", "-c", stepRun(text, "Hand the second opinion back")], { cwd: p.dir, encoding: "utf8", env: { ...process.env, STAGE: "doctor", TREE: p.dir, TRUSTED: p.dir, RUNNER_TEMP: out, SCRUB_K1: "ck-test-one", SCRUB_K2: "", SCRUB_A1: "", SCRUB_A2: "" } });
    assert.equal(hand.status, 0, hand.stdout + hand.stderr);
    assert.match(hand.stdout, /^second opinion: cursor grok-4\.7-high, exit 0, limited false, answer given$/m);
    assert.deepEqual(readdirSync(path.join(out, "opinion-out")), ["opinion.json"]);
    const handed = readFileSync(path.join(out, "opinion-out", "opinion.json"), "utf8");
    assert.equal(handed.includes("ck-test-one"), false);
    const contract = JSON.parse(handed);
    assert.deepEqual([contract.role, contract.agent, contract.model, contract.structured_output.category], ["doctor", "cursor", "grok-4.7-high", "code"]);
    // The report the doctor's report job posts reads it as data.
    const report = spawnSync(process.execPath, ["scripts/devos/doctor.mjs", "publish", "--dry-run", "--opinion", path.join(out, "opinion-out", "opinion.json")], { cwd: p.dir, encoding: "utf8", env: { ...process.env, GITHUB_REPOSITORY: "devtest/demo" } });
    assert.equal(report.status, 0, report.stderr);
    for (const line of ["#### Second opinion (the reviewer agent, `cursor grok-4.7-high`)", "Category: code\nCause: a type error in src/a.ts:3", "/devos revise Fix the type of x in src/a.ts."]) assert.ok(report.stdout.includes(line), line);
  } finally {
    cleanup(p.parent);
  }
});

test("second-opinion.test.mjs (c) a pull request from a fork gets the fixed rules only, and its report says why", () => {
  assert.equal(fromFork({ head: { repo: { full_name: "DevTest/Demo" } } }, "devtest/demo"), false);
  assert.equal(fromFork({ head: { repo: { full_name: "someone/demo" } } }, "devtest/demo"), true);
  assert.equal(fromFork({ head: { repo: null } }, "devtest/demo"), true);
  const doctor = readFileSync(path.join(SCRIPTS, "doctor.mjs"), "utf8");
  assert.ok(doctor.includes('emit({ ask_opinion: f.ask_opinion && !f.fork ? "true" : "false", sha: f.sha,'));
  assert.ok(doctor.includes("items: [], ask_opinion: false, fork: fromFork(pr, REPO), rerun: null, evidence: [] };"));
  const dir = mkdtempSync(path.join(tmpdir(), "devos-fork-"));
  try {
    mkdirSync(path.join(dir, ".devos", "doctor"), { recursive: true });
    const findings = (fork) => writeFileSync(path.join(dir, ".devos", "doctor", "findings.json"), JSON.stringify({ pr: 9, sha: "abc", short: "abc", task: "", state: "open", labels: [], items: [{ key: "ci", label: "Checks", level: "block", state: "failed", todo: [] }], ask_opinion: true, fork, evidence: [] }));
    const publish = () => spawnSync(process.execPath, [path.join(SCRIPTS, "doctor.mjs"), "publish", "--dry-run"], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_REPOSITORY: "devtest/demo", DEVOS_ROOT: dir } });
    findings(true);
    let r = publish();
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes("_No second opinion: this pull request comes from a fork, so only the fixed rules check it (PR-110)._"), r.stdout);
    findings(false);
    r = publish();
    assert.ok(r.stdout.includes("_No second opinion for this run: the reviewer agent gave none (no key, a usage limit or no effort chosen; the doctor run's log says which)._"), r.stdout);
  } finally {
    cleanup(dir);
  }
});

test("second-opinion.test.mjs (d) the reviewer agent's tool and its secrets' names are main's, from the steps as written", { skip: windows && "bash" }, () => {
  const p = project(CURSOR_REVIEWS);
  try {
    for (const file of ["devos-supervisor.yml", "devos-doctor.yml"]) {
      const out = path.join(p.parent, `${file}.out`);
      writeFileSync(out, "");
      const r = spawnSync("bash", ["-e", "-c", stepRun(read(file), "The reviewer agent's tool, and the names of its secrets")], { cwd: p.dir, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: out } });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.equal(readFileSync(out, "utf8"), "tool=cursor\nopinion_key=CURSOR_API_KEY\nopinion_alt=\n", file);
    }
    // The scan names when an opinion is wanted; the prompt asks about those incidents.
    assert.ok(readFileSync(path.join(SCRIPTS, "supervisor.mjs"), "utf8").includes('emit({ incidents: String(incidents.length), ask_opinion: needAi ? "true" : "false", issue: String(issue || "") });'));
    assert.ok(readFileSync(path.join(PAYLOAD, "devos", "prompts", "supervisor.md"), "utf8").includes("for each incident whose `action` is `ask-opinion`"));
  } finally {
    cleanup(p.parent);
  }
});

test("second-opinion.test.mjs (e) the local loop builds and reviews with the registry's command lines, and reads the review into the contract", { skip: windows && "the stand-in CLIs are bash" }, () => {
  const p = project(CURSOR_REVIEWS);
  const git = (args) => spawnSync("git", args, { cwd: p.dir, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  try {
    mkdirSync(path.join(p.dir, "docs", "fences"), { recursive: true });
    cpSync(path.join(root, "test", "fixtures", "docs"), path.join(p.dir, "docs"), { recursive: true });
    writeFileSync(path.join(p.dir, "docs", "fences", "T01.md"), "## T01 — First task\n\n- Builder: b · Effort: high · Fast: no\n- Layers: backend\n\n### Done when\n- D1\n\n### Do NOT\n- x\n");
    const fakes = path.join(p.parent, "fakes");
    const log = path.join(p.parent, "calls.log");
    // Claude Code builds from its standard input; Cursor reviews and answers in the file its prompt names.
    fake(fakes, "claude", [
      `{ printf 'claude %s\\n' "$*"; printf 'stdin %s\\n' "$(head -c 40)"; } >> "${log}"`,
      "mkdir -p src && echo 'export const x = 1;' > src/x.ts",
      `echo '{"type":"system","subtype":"init"}'`,
      `echo '{"type":"result","subtype":"success","is_error":false,"result":"built"}'`,
    ].join("\n"));
    fake(fakes, "agent", [
      `printf 'agent %s\\n' "$*" >> "${log}"`,
      `printf 'kit %s\\n' "$(ls .cursor/rules 2>/dev/null | tr '\\n' ' ')" >> "${log}"`,
      "answer=$(sed -n 's/.*write your answer to `\\([^`]*\\)`.*/\\1/p' .devos/reviewer-prompt.md | head -1)",
      "mkdir -p docs/reviews && printf 'VERDICT: FAIL\\n\\nClassification of non-PASS items: SETUP\\n' > docs/reviews/T01-a1.md",
      `echo '{"verdict":"FAIL","task":"T01","attempt":1,"review_file":"docs/reviews/T01-a1.md","classification":["SETUP"],"fence_defect":false,"fence_written":null,"summary":"a secret is missing"}' > "$answer"`,
      `echo '{"type":"result","subtype":"success","is_error":false,"result":"reviewed"}'`,
    ].join("\n"));
    for (const args of [["init", "-q", "-b", "main", "."], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"]]) assert.equal(git(args).status, 0);
    const run = spawnSync(process.execPath, ["scripts/devos/loop.mjs", "--task", "T01", "--max-tasks", "1"], { cwd: p.dir, encoding: "utf8",
      env: { ...process.env, PATH: `${fakes}${path.delimiter}${process.env.PATH}`, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    // A SETUP verdict stops the loop at once (setup_wait): the attempt ran once, end to end.
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, /^HALT on T01\. Read the verdict and decide/m, run.stderr);
    const calls = readFileSync(log, "utf8").split("\n");
    assert.match(calls[0], /^claude -p --model claude-opus-5-5 --effort high --output-format stream-json --verbose --permission-mode dontAsk --allowedTools Read,Glob,Grep,Write,Edit,MultiEdit,Bash,Task,Agent,Skill,mcp__context7 --disallowedTools /);
    assert.match(calls[1], /^stdin \S/);
    assert.equal(calls[2], "agent -p --force --trust --model grok-4.7-high --output-format stream-json Your instructions for this run are in the file .devos/reviewer-prompt.md. Read all of it first, then follow it exactly: it is your whole task.");
    assert.match(calls[3], /^kit \S/);
    // The builder's stream is kept and its final object is the result; the review is the contract, from the answer file.
    assert.equal(JSON.parse(readFileSync(path.join(p.dir, ".devos", "builder.json"), "utf8")).result, "built");
    assert.equal(readFileSync(path.join(p.dir, ".devos", "builder.json.stream.jsonl"), "utf8").split("\n").filter(Boolean).length, 2);
    const contract = JSON.parse(readFileSync(path.join(p.dir, ".devos", "reviewer.json"), "utf8"));
    assert.deepEqual([contract.contract, contract.agent, contract.model, contract.structured_output.verdict, contract.structured_output.classification], [1, "cursor", "grok-4.7-high", "FAIL", ["SETUP"]]);
    assert.equal(readFileSync(path.join(p.dir, ".devos", "reviewer-run.env"), "utf8"), "code=0\nused=1\naccounts=\"1\"\ntool=cursor\nmodel=grok-4.7-high\n");
    assert.ok(readFileSync(path.join(p.dir, ".devos", "reviewer-prompt.md"), "utf8").includes(answerSection(".devos/reviewer-answer.json", readFileSync(path.join(p.dir, "devos", "schemas", "verdict.schema.json"), "utf8").replace(/\n+$/, ""))));
    // Each kit was put back: the project's own .cursor files are as they were.
    assert.equal(git(["status", "--porcelain", "--", ".cursor", ".claude", "CLAUDE.md"]).stdout, "");
    assert.match(git(["log", "--format=%s", "-3"]).stdout, /^T01 a1: review — FAIL \(setup_wait\)\nT01 a1: builder \(claude-opus-5-5\)\nbase\n$/);
  } finally {
    cleanup(p.parent);
  }
});

test("second-opinion.test.mjs (f) Windows: an .exe runs directly, and a .cmd shim through cmd.exe gets every argument exactly", () => {
  assert.deepEqual(launch("claude", ["-p", "x y"], { platform: "linux" }), { file: "claude", args: ["-p", "x y"], options: {} });
  assert.deepEqual(launch("git", ["status"], { platform: "win32", found: "C:\\Git\\cmd\\git.exe" }), { file: "C:\\Git\\cmd\\git.exe", args: ["status"], options: {} });
  const shim = launch("claude", ["--json-schema", '{"a":"b & c"}', "x\\"], { platform: "win32", found: "C:\\npm\\claude.cmd", env: { ComSpec: "C:\\Windows\\system32\\cmd.exe" } });
  assert.deepEqual(shim, { file: "C:\\Windows\\system32\\cmd.exe", args: ["/d", "/s", "/c", '"C:\\npm\\claude.cmd ^^^"--json-schema^^^" ^^^"{\\^^^"a\\^^^":\\^^^"b^^^ ^^^&^^^ c\\^^^"}^^^" ^^^"x\\\\^^^""'], options: { windowsVerbatimArguments: true } });
  assert.equal(unstream('{"type":"system"}\n{"type":"result","result":"a"}\n{"type":"result","result":"b"}\n'), '{"type":"result","result":"b"}\n');
  assert.equal(unstream('{"result":"plain"}'), '{"result":"plain"}');
  if (!windows) return;
  // The real thing: a shim as npm writes one, and an argument with every character cmd.exe reads.
  const dir = mkdtempSync(path.join(tmpdir(), "devos-shim-"));
  try {
    writeFileSync(path.join(dir, "echo-args.mjs"), 'import { writeFileSync } from "node:fs";\nwriteFileSync(process.env.ARGS_OUT, JSON.stringify(process.argv.slice(2)));\n');
    writeFileSync(path.join(dir, "echo-args.cmd"), '@node "%~dp0echo-args.mjs" %*\r\n');
    const args = [JSON.stringify(JSON.parse(readFileSync(path.join(PAYLOAD, "devos", "schemas", "verdict.schema.json"), "utf8"))), "a b", 'say "hi"', "p&q|r<s>t^u(v)w!", "back\\slash\\", ""];
    const out = path.join(dir, "args.json");
    const env = { ...process.env, ARGS_OUT: out, PATH: `${dir}${path.delimiter}${process.env.PATH}` };
    const run = launch("echo-args", args, { env });
    const r = spawnSync(run.file, run.args, { encoding: "utf8", env, ...run.options, windowsHide: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(out, "utf8")), args);
  } finally {
    cleanup(dir);
  }
});

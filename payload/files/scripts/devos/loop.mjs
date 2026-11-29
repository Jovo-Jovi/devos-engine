#!/usr/bin/env node
// Local Dev OS cycle: the same steps as .github/workflows/devos-cycle.yml, on your machine, with the tools the project
// chose and your own sign-in to each. Branches and merges stay local unless --push is given. Human gates stop the loop
// exactly as in CI.
// E87b (PR-110): the builder and the reviewer run with their tools' command lines from the registry
// (devos/agents/<id>.json, tools.mjs), whatever the tools, with their role kits, and on Windows too. The reviewer's run
// is read into the agent output contract (agent-result.mjs), as the cycle reads it.
//
// Usage: node scripts/devos/loop.mjs [--task T01] [--attempt 1] [--max-tasks 10] [--push] [--dry-run]
//   --dry-run  render prompts and print the commands without calling the agents
import { spawnSync } from "node:child_process";
import { writeFileSync, existsSync, copyFileSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { P, git, config, parsePhases, nextOpenTask, isHumanGate, runChoice, rowKind, changedPaths } from "./lib.mjs";
import { validate, pick } from "./agents.mjs";
import { resolve as resolveBuilder, readFenceChoice } from "./builder-model.mjs";
import { renderPrompt } from "./render-prompt.mjs";
import { render, tool as toolFile } from "./tools.mjs";
import { agentResult } from "./agent-result.mjs";
import { packageManager } from "./package-manager.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const flag = (n) => argv.includes(`--${n}`);

// cmd.exe's characters, as cross-spawn escapes them.
const META = /([()\][%!^"`<>&|;, *?])/g;

/** A command's file on PATH (on Windows with PATHEXT), or null. */
function onPath(command, env, platform) {
  if (/[\\/]/.test(command)) return command;
  const exts = platform === "win32" ? (env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
  for (const dir of String(env.PATH || env.Path || "").split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const file = path.join(dir, command + ext);
      try { if (statSync(file).isFile()) return file; } catch { /* not here */ }
    }
  }
  return null;
}

/**
 * E87b (PR-110): how to start a command with these arguments, each passed exactly. On Windows an .exe runs directly; any
 * other command (an npm .cmd shim, a .bat) runs through cmd.exe, which reads its arguments twice (its command line, then
 * the shim's %*): each one is quoted as the program reads it, and cmd.exe's characters are escaped for both reads. An
 * argument cannot hold a line break there, so a schema is passed on one line.
 */
export function launch(command, args, { platform = process.platform, env = process.env, found } = {}) {
  if (platform !== "win32") return { file: command, args, options: {} };
  const where = found ?? onPath(command, env, platform) ?? command;
  if (/\.exe$/i.test(where)) return { file: where, args, options: {} };
  const twice = /\.(cmd|bat)$/i.test(where);
  const quote = (a) => {
    const quoted = `"${String(a).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1")}"`.replace(META, "^$1");
    return twice ? quoted.replace(META, "^$1") : quoted;
  };
  const line = [String(where).replace(META, "^$1"), ...args.map(quote)].join(" ");
  return { file: env.ComSpec || env.COMSPEC || "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], options: { windowsVerbatimArguments: true } };
}

/** The final result object of a stream-json run (its last "result" line), as the watchdog leaves it; else the text. */
export function unstream(text) {
  const results = String(text ?? "").split(/\r?\n/).filter((line) => line.includes('"type":"result"'));
  return results.length ? `${results.at(-1)}\n` : String(text ?? "");
}

/** The answer section a tool that takes no schema is given (plan-agent.sh's words): its answer goes in a file. */
export function answerSection(answerFile, schemaText) {
  return `\n\n## Your answer\n\nWhen you have finished, write your answer to \`${answerFile}\` as one JSON object that matches this schema, and nothing else in that file:\n\n\`\`\`json\n${schemaText}\n\`\`\`\n`;
}

function sh(cmd, args, { capture, allowFail, env, input, agent } = {}) {
  console.log(`\n$ ${cmd} ${args.map((a) => (a.length > 80 ? a.slice(0, 77) + "..." : a)).join(" ")}`);
  if (agent && flag("dry-run")) return { status: 0, stdout: "{}" };
  const run = launch(cmd, args);
  const r = spawnSync(run.file, run.args, {
    cwd: P(), encoding: "utf8", env: { ...process.env, ...env }, ...run.options, input,
    stdio: [input === undefined ? "ignore" : "pipe", capture ? "pipe" : "inherit", "inherit"], maxBuffer: 256 * 1024 * 1024,
  });
  if (r.error) throw r.error;
  if (r.status !== 0 && !allowFail) throw new Error(`${cmd} exited ${r.status}`);
  return r;
}
const node = (script, ...args) => sh(process.execPath, [P(script), ...args], { allowFail: true });

/** One run of a tool in a role: its kit swapped in, its command line from the registry, its kit restored. */
function runTool(id, role, vars) {
  const t = toolFile(id);
  if (!t) throw new Error(`no tool ${id} in devos/agents/`);
  if (node("scripts/devos/role-env.mjs", "swap", id, role).status !== 0) throw new Error(`the ${t.label} ${role} kit could not be swapped in`);
  try {
    // Its environment from the registry; the files it puts in a runner's home (setup.home) are not put in yours.
    const [command, ...args] = render(id, role, vars);
    return sh(command, args, { capture: true, allowFail: true, agent: true, env: { DEVOS_AUTOMATED: "1", ...t.setup.env }, input: t.stdin ? readFileSync(P(vars.prompt), "utf8") : undefined });
  } finally {
    node("scripts/devos/role-env.mjs", "restore");
  }
}

function cycleOnce(task, attempt, cfg) {
  const BASE = cfg.base_branch;
  // PR-58: guard:fences and guard:scope read the task; scope compares with the local base branch.
  process.env.TASK = task;
  process.env.DEVOS_SCOPE_BASE = BASE;
  const { rows } = parsePhases();
  const row = rows.find((r) => r.task === task);
  const br = `${cfg.branch_prefix}${task}`;
  mkdirSync(P(".devos/logs"), { recursive: true });

  // Branch (PR-03): a reissue continues the same branch.
  const exists = spawnSync("git", ["rev-parse", "--verify", "--quiet", br], { cwd: P() }).status === 0;
  if (exists) { sh("git", ["checkout", br]); sh("git", ["merge", "--no-edit", BASE], { allowFail: true }); }
  else sh("git", ["checkout", "-b", br, BASE]);
  if (!existsSync(P(`docs/fences/${task}.md`))) throw new Error(`docs/fences/${task}.md does not exist`);
  if (!existsSync(P(".cursor/mcp.json")) && existsSync(P(".cursor/mcp.example.json"))) copyFileSync(P(".cursor/mcp.example.json"), P(".cursor/mcp.json"));

  // Builder: the fence's pool builder (agents.mjs pick), at the fence's effort, or the one its model's name carries
  // (PR-99), as the work job resolves it. The prompt goes through a file so no shell ever has to quote it.
  const { item } = pick(task, cfg.agents);
  const bt = toolFile(item.tool);
  if (!bt) throw new Error(`the builder ${item.id} names the tool ${item.tool}, which devos/agents/ does not have`);
  let model = item.model;
  let effort = "";
  if (bt.effort === "model") {
    process.env.DEVOS_BUILDER_FAMILY = item.model;
    ({ model, effort } = resolveBuilder({ task }));
  } else {
    effort = readFenceChoice(task).effort ?? "";
    if (!effort && bt.effort === "flag") throw new Error(`the fence of ${task} names no builder effort; the reviewer writes "- Builder: <pool id> · Effort: <low|medium|high|xhigh> · Fast: <yes|no>" (PR-99)`);
  }
  writeFileSync(P(".devos/builder-prompt.md"), renderPrompt("builder", task, attempt));
  const b = runTool(item.tool, "builder", { model, effort, prompt: ".devos/builder-prompt.md", last: ".devos/builder-last.md" });
  // As run-agent.sh leaves it: a stream kept beside the final result object, in the runner's result shape (PR-45).
  const stream = String(b.stdout ?? "");
  if (stream.includes('"type":"result"') && stream.trim().split(/\r?\n/).length > 1) writeFileSync(P(".devos/builder.json.stream.jsonl"), stream);
  writeFileSync(P(".devos/builder.json"), unstream(stream));
  writeFileSync(P(".devos/builder.err"), "");
  if (!flag("dry-run")) node("scripts/devos/agent-cli.mjs", "normalize", "--tool", item.tool, "--raw", ".devos/builder.json", "--last", ".devos/builder-last.md", "--out", ".devos/builder.json");

  if (node("scripts/devos/guard-surfaces.mjs", "builder").status !== 0) throw new Error("builder surface guard failed: HALT");
  sh("git", ["add", "-A"]);
  sh("git", ["commit", "--allow-empty", "-m", `${task} a${attempt}: builder (${model})`]);
  if (flag("push")) sh("git", ["push", "origin", `HEAD:refs/heads/${br}`]);
  writeFileSync(P(".devos/runner-evidence.md"),
    `# Runner evidence — ${task} attempt ${attempt} (local)\n\n- Branch: \`${br}\`\n- HEAD: \`${git(["rev-parse", "HEAD"])}\`\n- Remote comparison: ${flag("push") ? "pushed" : "local run, not pushed"}\n\n## Changed files vs ${BASE}\n\`\`\`\n${git(["diff", "--stat", `${BASE}...HEAD`])}\n\`\`\`\n`);

  // PR-12: do not spend a review on a builder that hit a usage limit or crashed.
  const bs = spawnSync(process.execPath, [P("scripts/devos/builder-status.mjs"), "--task", task, "--attempt", String(attempt), "--exit", String(b.status ?? ""), "--tool", item.tool], { cwd: P(), encoding: "utf8" });
  const state = /state=(\w+)/.exec(bs.stdout ?? "")?.[1] ?? "error";
  if (state !== "ok" && !flag("dry-run")) {
    console.log("\n" + readFileSync(P(".devos/builder-summary.md"), "utf8"));
    return { action: state === "quota" ? "quota_wait" : "halt", br, gate: isHumanGate(row) };
  }

  // Checks, then the reviewer: the row's kind of review (PR-53, PR-99), on the tool, model and effort chosen for it.
  // PR-112: the project's own package manager's frozen install.
  if (existsSync(P("package.json"))) {
    const [cmd, ...args] = packageManager().install;
    sh(cmd, args, { allowFail: true });
  }
  node("scripts/devos/run-checks.mjs");
  const review = runChoice(rowKind(row), cfg);
  const rt = toolFile(review.tool);
  if (!rt) throw new Error(`the reviewer names the tool ${review.tool}, which devos/agents/ does not have`);
  const schemaText = readFileSync(P("devos/schemas/verdict.schema.json"), "utf8");
  // On one line, as a Windows command line can carry it; the same schema.
  writeFileSync(P(".devos/verdict.schema.json"), `${JSON.stringify(JSON.parse(schemaText))}\n`);
  const answer = ".devos/reviewer-answer.json";
  let reviewerPrompt = renderPrompt("reviewer", task, attempt).replaceAll(`origin/${BASE}`, BASE);
  if (rt.answer === "file") reviewerPrompt += answerSection(answer, schemaText.replace(/\n+$/, ""));
  writeFileSync(P(".devos/reviewer-prompt.md"), reviewerPrompt);
  for (const file of [answer, ".devos/reviewer.last"]) writeFileSync(P(file), "");
  const rv = runTool(review.tool, "reviewer", { model: review.model, effort: review.effort, turns: String(cfg.reviewer.max_turns), schema: P(".devos/verdict.schema.json"), last: ".devos/reviewer.last", prompt: ".devos/reviewer-prompt.md" });
  writeFileSync(P(".devos/reviewer.raw"), rv.stdout ?? "");
  const contract = agentResult({ role: "reviewer", tool: review.tool, model: review.model, provider: review.agent?.provider ?? "",
    rawText: rv.stdout ?? "", lastText: readFileSync(P(".devos/reviewer.last"), "utf8"), answerText: readFileSync(P(answer), "utf8") || null, code: String(rv.status ?? "") });
  writeFileSync(P(".devos/reviewer.json"), `${JSON.stringify(contract, null, 2)}\n`);
  writeFileSync(P(".devos/reviewer-run.env"), `code=${rv.status ?? ""}\nused=1\naccounts="1"\ntool=${review.tool}\nmodel=${review.model}\n`);

  node("scripts/devos/guard-surfaces.mjs", "reviewer");
  const v = spawnSync(process.execPath, [P("scripts/devos/verdict.mjs"), "--task", task, "--attempt", String(attempt)], { cwd: P(), encoding: "utf8" });
  process.stdout.write(v.stdout);
  const out = Object.fromEntries(v.stdout.split(/\r?\n/).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  sh("git", ["add", "-A"]);
  sh("git", ["commit", "-m", `${task} a${attempt}: review — ${out.verdict} (${out.action})`]);
  if (flag("push")) sh("git", ["push", "origin", `HEAD:refs/heads/${br}`]);
  console.log("\n" + readFileSync(P(".devos/verdict-summary.md"), "utf8"));
  return { action: out.action, br, gate: isHumanGate(row) };
}

// ---- main -----------------------------------------------------------------------------------
function main() {
  const cfg = config();
  const BASE = cfg.base_branch;
  // PR-53: only the agents the project chose; PR-99: only with the models and efforts the developer chose. A missing
  // one stops it here.
  try {
    validate(cfg.agents);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  if (changedPaths().length) { console.error("loop: the working tree is not clean; commit or stash first."); process.exit(1); }
  sh("git", ["checkout", BASE]);

  let task = opt("task", "");
  let attempt = Number(opt("attempt", "1"));
  const maxTasks = Number(opt("max-tasks", "10"));

  for (let done = 0; done < maxTasks; ) {
    if (!task) {
      const n = nextOpenTask(parsePhases().rows);
      if (!n) { console.log("\nEvery task is PASS."); break; }
      task = n.task; attempt = 1;
    }
    console.log(`\n=========== ${task} · attempt ${attempt} ===========`);
    let { action, br } = cycleOnce(task, attempt, cfg);
    // PR-91: the cycle signs a product Gate with the unit's acceptance; the local loop has no units, so a Gate stops here.
    if (action === "merge" && isHumanGate(parsePhases().rows.find((r) => r.task === task) ?? {})) action = "human_gate";

    if (action === "merge") {
      sh("git", ["checkout", BASE]);
      sh("git", ["merge", "--no-ff", "--no-edit", br]);
      if (flag("push")) sh("git", ["push", "origin", BASE]);
      task = ""; done++;
    } else if (action === "retry") {
      attempt++;
    } else if (action === "quota_wait") {
      console.log(`\nUSAGE LIMIT on ${task} attempt ${attempt}. Nothing was recorded. When the limit resets, run:\n  node scripts/devos/loop.mjs --task ${task} --attempt ${attempt}`);
      break;
    } else if (action === "human_gate") {
      console.log(`\nHUMAN GATE: ${task} passed. Review branch ${br}; to sign off, merge it into ${BASE} (git checkout ${BASE} && git merge --no-ff ${br}), then run the loop again.`);
      break;
    } else {
      console.log(`\nHALT on ${task}. Read the verdict and decide (see .devos/verdict-summary.md).`);
      process.exitCode = 1;
      break;
    }
  }
}

const self = (() => {
  try {
    return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();
if (self) main();

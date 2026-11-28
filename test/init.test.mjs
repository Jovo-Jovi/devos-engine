import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { CONTRACT_VERSION } from "../lib/contract.mjs";
import { doctorCommand } from "../lib/doctor.mjs";
import { BLUEPRINT_POINTER, blueprintArgs, MODEL_MARKS, startFailureLines, suggestedLeft, summaryLines } from "../lib/init.mjs";
import { checkRoster } from "../lib/roster.mjs";
import { KEY_RE, keyFromName } from "../lib/install.mjs";
import { agentLines, cleanup, flow, init, processGone, runs, stage, toolRuns } from "./harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = path.join(root, "bin", "devos.mjs");


// E79 (PR-99): every agent, model and effort answered; no question has an answer chosen for the developer.
const menus = agentLines();
const accepted = [
  "accept",
  "no",
  ...menus,
  "",
  "",
  "database none",
  "",
  "auth none",
  "",
  "email none",
  "",
  "",
  "",
  "",
  "",
  "Demo Shop",
  "A small shop.",
  "Customers",
  "",
  "",
  "",
  // E56: the images the project owns (PR-82)
  "",
  "",
].join("\n");

test("init.test.mjs declines the contract before creating anything", () => {
  const staged = stage();
  try {
    const result = init(staged, "no\n");
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("contract declined"), true, result.stdout);
    assert.equal(existsSync(staged.project), false);
    assert.equal(runs(staged.parent).length, 0);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs stops when input ends during the questions", () => {
  const staged = stage();
  try {
    const result = init(staged, "accept\nDemo\n");
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("input ended"), true, result.stdout);
    assert.equal(existsSync(staged.project), false);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs approves a blueprint with the defaults", () => {
  const staged = stage();
  try {
    const result = init(staged, `${accepted}\napprove\n\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("blueprint approved"), true, result.stdout);
    const project = JSON.parse(readFileSync(path.join(staged.project, "devos", "project.json"), "utf8"));
    assert.equal(project.project, "DEMO-SHOP");
    const answers = JSON.parse(readFileSync(path.join(staged.project, "devos", "answers.json"), "utf8"));
    assert.equal(answers.stores_data, false);
    assert.equal(answers.sign_in, "none");
    assert.deepEqual(answers.languages, ["en"]);
    assert.equal(answers.deploy, "vercel");
    assert.equal(answers.visibility, "private");
    assert.equal(answers.scope, "mvp");
    assert.equal(answers.contract_version, "2");
    assert.equal(answers.registry_link, false);
    const called = runs(staged.parent);
    assert.equal(called.length, 1);
    assert.equal(called[0].stdin.startsWith("# Blueprint"), true);
    assert.equal(called[0].args.includes("-p"), true);
    assert.equal(called[0].args.includes("acceptEdits"), true);
    assert.equal(called[0].args.includes("--continue"), false);
    assert.equal(called[0].settings, false);
    const settings = readFileSync(path.join(staged.project, ".claude", "settings.json"));
    const payload = readFileSync(path.join(root, "payload", "files", "dot-claude", "settings.json"));
    assert.deepEqual(settings, payload);
    const guards = spawnSync(process.execPath, ["scripts/guards/run-all.mjs"], {
      cwd: staged.project,
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(guards.status, 0, guards.stdout + guards.stderr);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs sends a change request as the next round", () => {
  const staged = stage();
  try {
    const result = init(staged, `${accepted}\nrename T01\napprove\n\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const called = runs(staged.parent);
    assert.equal(called.length, 2);
    assert.equal(called[1].args.includes("--continue"), true);
    assert.equal(called[1].stdin.includes("rename T01"), true);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs repairs a failed phases check before approval", () => {
  const staged = stage({ mode: "bad-then-good" });
  try {
    const result = init(staged, `${accepted}\napprove\n\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const called = runs(staged.parent);
    assert.equal(called.length, 2);
    assert.equal(called[1].stdin.includes("guard:phases"), true, called[1].stdin);
    assert.equal(called[1].stdin.startsWith("Your documents and fence T01 are written, and these checks failed:"), true);
    assert.equal(result.stdout.includes("devos: the checks after round 1 failed:"), true, result.stdout);
    assert.equal(result.stdout.includes("devos: round 2: claude fixes only what failed, in the same session"), true, result.stdout);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs repairs a fence T01 that fails fence-check (PR-58)", () => {
  const staged = stage({ mode: "bad-fence-then-good" });
  try {
    const result = init(staged, `${accepted}\napprove\n\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const called = runs(staged.parent);
    assert.equal(called.length, 2);
    assert.equal(called[1].stdin.includes("docs/fences/T01.md: no `- Paths:` line"), true, called[1].stdin);
    assert.equal(called[1].stdin.includes("fence-check: docs/fences/T01.md 5 finding(s)"), true, called[1].stdin);
    assert.equal(result.stdout.includes("devos: the checks after round 1 failed:"), true, result.stdout);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs stops when the blueprint fails", () => {
  const staged = stage({ mode: "fail" });
  try {
    const result = init(staged, `${accepted}\n`);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("the blueprint failed"), true, result.stdout);
    assert.equal(existsSync(path.join(staged.project, ".claude", "settings.json")), false);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs startFailureLines names why the agent could not start", () => {
  const error = new Error("spawn claude ENOENT");
  error.code = "ENOENT";
  assert.deepEqual(startFailureLines("claude", error, "/x"), [
    "devos: claude could not start: spawn claude ENOENT",
    "devos: claude is not on PATH as a program (an .exe, or the .cmd an npm install adds); run devos agents detect in a new terminal",
    "devos: the blueprint failed; delete /x and run devos init again",
  ]);
  assert.deepEqual(startFailureLines("claude", undefined, "/x"), [
    "devos: claude could not start: no result",
    "devos: the blueprint failed; delete /x and run devos init again",
  ]);
});

test("init.test.mjs refuses a folder that is not empty", () => {
  const staged = stage({ seed: true });
  try {
    const result = init(staged, "accept\n");
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(runs(staged.parent).length, 0);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs takes visibility from the profile", () => {
  const staged = stage({ visibility: "public" });
  try {
    const result = init(staged, `${accepted}\napprove\n\n`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const answers = JSON.parse(readFileSync(path.join(staged.project, "devos", "answers.json"), "utf8"));
    assert.equal(answers.visibility, "public");
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs keyFromName matches the key rule", () => {
  assert.equal(keyFromName("Demo Shop"), "DEMO-SHOP");
  assert.equal(keyFromName("42 things!"), "P-42-THINGS");
  for (const name of ["Demo Shop", "42 things!"]) assert.equal(KEY_RE.test(keyFromName(name)), true);
});

test("init.test.mjs contract version is 2", () => {
  const first = readFileSync(path.join(root, "payload", "contract", "CONTRACT.md"), "utf8").split("\n")[0];
  assert.equal(first.endsWith("version 2"), true, first);
  assert.equal(CONTRACT_VERSION, "2");
});

test("init.test.mjs prints a JSON blueprint error and how to resume", () => {
  const staged = stage({ mode: "fail-json" });
  try {
    const result = init(staged, `${accepted}\n`);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("Claude AI usage limit reached"), true, result.stdout);
    assert.equal(result.stdout.includes("claude exited with 1"), true, result.stdout);
    assert.equal(result.stdout.includes("reports a usage limit"), true, result.stdout);
    assert.equal(result.stdout.includes("devos continue"), true, result.stdout);
    assert.equal(existsSync(path.join(staged.project, ".claude", "settings.json")), false);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs resumes a failed blueprint with --continue", () => {
  const staged = stage({ mode: "fail-json" });
  try {
    const failed = init(staged, `${accepted}\n`);
    assert.equal(failed.status, 1, failed.stdout + failed.stderr);
    staged.env.STUB_MODE = "good";
    const result = spawnSync(process.execPath, [bin, "init", "--continue", staged.project], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 180000,
      input: "approve\n\n",
      env: staged.env,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const called = runs(staged.parent);
    assert.equal(called.length, 2);
    assert.equal(called[1].args.includes("--continue"), false);
    const settings = readFileSync(path.join(staged.project, ".claude", "settings.json"));
    const payload = readFileSync(path.join(root, "payload", "files", "dot-claude", "settings.json"));
    assert.deepEqual(settings, payload);
    const gh = readFileSync(path.join(staged.parent, "gh.log"), "utf8").trim().split("\n");
    assert.equal(gh.at(-1).startsWith("workflow run devos-cycle.yml"), true, gh.at(-1));
  } finally {
    cleanup(staged.parent);
  }
});

// E79 (PR-99): every agent, model and effort is the developer's answer; none is chosen for them or saved as defaults.
const ANSWERED = {
  reviewer: { id: "claude-opus-5-5", tool: "claude", model: "claude-opus-5-5", effort: "high", gate_effort: "high" },
  reviewer_light: { id: "claude-sonnet-5-5", tool: "claude", model: "claude-sonnet-5-5", effort: "medium" },
  pool: [{ id: "cursor-grok-4-7", tool: "cursor", model: "grok-4.7", default: true, note: "default builder", effort: "fence" }],
  policy: "reviewer-picks",
  raise_on_retry: true,
};

test("init.test.mjs (m) the agents are the developer's answers: no question has one chosen, an empty answer asks again, and nothing is saved as defaults (PR-99)", () => {
  const staged = stage();
  try {
    const result = init(staged, flow({ agents: { reviewer: "\nclaude claude-opus-5-5" } }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const called = runs(staged.parent);
    assert.deepEqual(called[0].args.slice(0, 5), ["-p", "--model", "claude-opus-5-5", "--effort", "high"], called[0].args.join(" "));
    const project = JSON.parse(readFileSync(path.join(staged.project, "devos", "project.json"), "utf8"));
    assert.deepEqual(project.agents, ANSWERED);
    const answers = JSON.parse(readFileSync(path.join(staged.project, "devos", "answers.json"), "utf8"));
    assert.deepEqual(answers.blueprint_agent, { tool: "claude", model: "claude-opus-5-5", effort: "high" });
    assert.equal(existsSync(path.join(staged.parent, "home", ".devos", "roster.json")), false);
    const reviewer = result.stdout.slice(result.stdout.indexOf("Reviewer — reviews every task on GitHub\n"));
    const shown = reviewer.slice(0, reviewer.indexOf("Reviewer effort"));
    assert.equal(shown.includes("[default: none]\n(type a number; nothing is chosen for you)"), true, shown);
    for (const title of ["Reviewer effort — deep reviews, method changes, intake, the supervisor and the doctor", "Reviewer effort on a gate — the tasks a human gate closes", "Light reviewer effort", "Effort of cursor-grok-4-7", "Who picks the builder for each task", "Blueprint agent effort"]) {
      const at = result.stdout.indexOf(`${title}\n`);
      assert.equal(at >= 0, true, title);
      assert.equal(result.stdout.slice(at).split("\n").find((line) => line.startsWith("[default: ")), "[default: none]", title);
    }
    assert.equal(result.stdout.includes("On a retry, raise the reviewer's effort one step (Claude Code and Codex reviewers)? (yes/no): "), true, result.stdout);
    assert.equal(result.stdout.includes("Save these agents as your defaults?"), false);
    for (const line of ["Reviewer: claude · claude-opus-5-5 · effort high · gate effort high", "Light reviewer: claude · claude-sonnet-5-5 · effort medium", "Builder: cursor · grok-4.7 · default · effort chosen in each fence · default builder", "Raise the reviewer's effort on a retry: yes", "Blueprint: claude · claude-opus-5-5 · effort high"]) {
      assert.equal(result.stdout.includes(`${line}\n`), true, line);
    }
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (m3) E88 (PR-111): the questions suggest good settings and choose none: why a light reviewer helps, fence first, the base model marked, and a fallback builder when the builders use two tools", () => {
  const staged = stage();
  try {
    const result = init(staged, flow({ agents: { pool: "cursor grok-4.7, claude claude-sonnet-5-5", fallback: "claude-sonnet-5-5" } }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const light = result.stdout.slice(result.stdout.indexOf("Light reviewer — risk 1–2 reviews\n"));
    assert.equal(light.includes("[default: none]\n(type a number; nothing is chosen for you)\nSuggested: a lighter model of its own. It reviews the risk 1–2 tasks (copy, a small screen) faster and on less of your plan; risk 3 tasks always go to the reviewer. Without one, the reviewer reviews them too, at an effort of its own.\n"), true, light.slice(0, 1500));
    const pool = result.stdout.slice(result.stdout.indexOf("Builder pool — numbers separated by commas\n"));
    assert.match(pool.slice(0, pool.indexOf("[default: ")), new RegExp(`\\) Cursor CLI · grok-4\\.7 — (?:[^\\n]*; )?${MODEL_MARKS.fence.replace(/[()]/g, "\\$&")}\\n`));
    assert.equal(/\) Cursor CLI · grok-4\.7-high —[^\n]*its effort can follow/.test(pool.slice(0, pool.indexOf("[default: "))), false);
    const effort = result.stdout.slice(result.stdout.indexOf("Effort of cursor-grok-4-7\n"));
    assert.equal(effort.startsWith("Effort of cursor-grok-4-7\n  1) fence — the reviewer chooses it in each fence (suggested: each task runs at the effort its risk needs)\n  2) low for every task\n"), true, effort.slice(0, 300));
    const fallback = result.stdout.slice(result.stdout.indexOf("Fallback builder — when cursor is out on every account for longer than a run waits\n"));
    assert.equal(fallback.startsWith("Fallback builder — when cursor is out on every account for longer than a run waits\n  1) claude · claude-sonnet-5-5 takes the task over (suggested)\n  2) none — the task waits for the limit to reset\n[default: none]\n"), true, fallback.slice(0, 400));
    const project = JSON.parse(readFileSync(path.join(staged.project, "devos", "project.json"), "utf8"));
    assert.equal(project.agents.fallback_builder, "claude-sonnet-5-5");
    assert.equal(JSON.parse(readFileSync(path.join(staged.project, "devos.config.json"), "utf8")).agents.fallback_builder, "claude-sonnet-5-5");
    assert.equal(result.stdout.includes("Fallback builder: claude-sonnet-5-5\n"), true, result.stdout);
    assert.equal(result.stdout.includes("Suggested, not set:"), false, result.stdout);
    assert.equal(result.stdout.includes("devos: tip: a builder on a second tool"), false);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (m4) E88 (PR-111): with one tool a tip, and the summary lists each suggested setting left unset; the roster and devos init --plan take a fallback builder of another tool only", () => {
  const staged = stage();
  try {
    const result = init(staged, flow({ agents: { light: "same", pool: "cursor grok-4.7-high" } }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: tip: a builder on a second tool lets a task go on when cursor is out on every account (agents.fallback_builder, PR-76)\n"), true, result.stdout);
    for (const line of [
      "Suggested, not set: a light reviewer, for the risk 1–2 reviews on a cheaper model (agents.reviewer_light in devos/project.json)",
      "Suggested, not set: a base model with effort fence for cursor-grok-4-7-high, whose model id fixes its effort for every task (agents.pool[].model and effort)",
      "Suggested, not set: a builder on a second tool, as the fallback builder for when cursor is out on every account (agents.pool and agents.fallback_builder)",
    ]) assert.equal(result.stdout.includes(`${line}\n`), true, line);
  } finally {
    cleanup(staged.parent);
  }
  const reviewer = { id: "claude-opus-5-5", tool: "claude", model: "claude-opus-5-5", effort: "high", gate_effort: "high", light_effort: "low" };
  const pool = [
    { id: "cursor-grok-4-7", tool: "cursor", model: "grok-4.7", default: true, note: "default builder", effort: "high" },
    { id: "claude-sonnet-5-5", tool: "claude", model: "claude-sonnet-5-5", default: false, note: "strengths: ui", effort: "medium" },
  ];
  const agents = { reviewer, reviewer_light: null, pool, policy: "reviewer-picks", raise_on_retry: false };
  assert.deepEqual(suggestedLeft(agents), [
    "a light reviewer, for the risk 1–2 reviews on a cheaper model (agents.reviewer_light in devos/project.json)",
    "effort fence for cursor-grok-4-7, claude-sonnet-5-5, so the reviewer sizes each task (agents.pool[].effort)",
    "a fallback builder of another tool than cursor, for when cursor is out on every account (agents.fallback_builder)",
  ]);
  assert.equal(checkRoster({ ...agents, fallback_builder: "claude-sonnet-5-5" }).fallback_builder, "claude-sonnet-5-5");
  assert.equal(Object.hasOwn(checkRoster(agents), "fallback_builder"), false);
  for (const wrong of ["cursor-grok-4-7", "nobody", 7]) assert.equal(checkRoster({ ...agents, fallback_builder: wrong }), null, String(wrong));
  assert.equal(summaryLines({ ...agents, fallback_builder: "claude-sonnet-5-5" }, { blueprint_agent: { tool: "claude", model: "claude-opus-5-5" }, languages: ["en"], modules: {} }, []).includes("Fallback builder: claude-sonnet-5-5"), true);
});

test("init.test.mjs (m2) empty answers to an effort never choose one: the question stops before anything is written", () => {
  const staged = stage();
  try {
    const result = init(staged, "accept\nno\nclaude claude-opus-5-5\n\n\n\n");
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: no valid answer for Reviewer effort — deep reviews, method changes, intake, the supervisor and the doctor\n"), true, result.stdout);
    assert.equal(existsSync(staged.project), false);
    assert.equal(runs(staged.parent).length, 0);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (n) blueprint on Cursor grok-4.7", () => {
  const staged = stage({ tools: ["agent"] });
  try {
    const result = init(staged, flow({ blueprint: "Cursor CLI · grok-4.7" }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const called = toolRuns(staged.parent);
    assert.equal(called.length, 1);
    assert.equal(called[0].args.includes("-p"), true, called[0].args.join(" "));
    assert.equal(called[0].args.includes("--force"), true, called[0].args.join(" "));
    assert.equal(called[0].args.includes("--model"), true);
    assert.equal(called[0].args.includes("grok-4.7"), true, called[0].args.join(" "));
    assert.equal(called[0].args.at(-1), BLUEPRINT_POINTER);
    assert.equal(called[0].stdin, "");
    assert.equal(called[0].input.startsWith("# Blueprint"), true);
    const kit = readFileSync(path.join(root, "payload", "files", "devos", "roles", "cursor-blueprint", "cli.json"), "utf8");
    assert.equal(called[0].cli, kit);
    const after = readFileSync(path.join(staged.project, ".cursor", "cli.json"));
    const payload = readFileSync(path.join(root, "payload", "files", "dot-cursor", "cli.json"));
    assert.deepEqual(after, payload);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (u) an agent that fails without a word gets the call to try by hand", () => {
  const staged = stage({ tools: ["agent"] });
  try {
    const result = init(staged, flow({ blueprint: "Cursor CLI · grok-4.7" }), { STUB_TOOL_MODE: "silent" });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    const output = result.stdout + result.stderr;
    assert.equal(output.includes("devos: agent exited with 1"), true, output);
    assert.equal(output.includes("devos: agent printed nothing. To see why, run the same call by hand in"), true, output);
    assert.equal(output.includes('  agent --trust --force -p --model grok-4.7 --output-format stream-json "Read the file .devos/blueprint-input.md in this folder and do exactly what it says."'), true, output);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (o) blueprint on Codex", () => {
  const staged = stage({ tools: ["codex"] });
  try {
    const result = init(staged, flow({ blueprint: "Codex CLI · gpt-5.1-codex" }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const called = toolRuns(staged.parent);
    assert.equal(called.length, 1);
    assert.deepEqual(called[0].args, ["exec", "--model", "gpt-5.1-codex", "--sandbox", "workspace-write", "-c", "model_reasoning_effort=high", "--json"]);
    assert.equal(called[0].stdin.startsWith("# Blueprint"), true);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (p) an attached brief asks for open questions", () => {
  const staged = stage({ mode: "omit-questions" });
  try {
    const brief = path.join(staged.parent, "brief.md");
    writeFileSync(brief, "# Brief\nA shop.\n");
    const result = init(staged, flow({ attachment: brief }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const copied = readFileSync(path.join(staged.project, "devos", "intake-docs", "brief.md"), "utf8");
    assert.equal(copied, "# Brief\nA shop.\n");
    const answers = JSON.parse(readFileSync(path.join(staged.project, "devos", "answers.json"), "utf8"));
    assert.deepEqual(answers.attachments, ["brief.md"]);
    const called = runs(staged.parent);
    assert.equal(called.length, 2);
    assert.equal(called[1].args.includes("--continue"), true);
    assert.equal(existsSync(path.join(staged.project, "docs", "OPEN_QUESTIONS.md")), true);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs keeps an attached screenshot as a design reference (PR-59)", () => {
  const staged = stage();
  try {
    const shot = path.join(staged.parent, "hero.png");
    writeFileSync(shot, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const result = init(staged, flow({ attachment: shot }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual([...readFileSync(path.join(staged.project, "docs", "design", "references", "hero.png"))], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(existsSync(path.join(staged.project, "devos", "intake-docs")), false);
    const answers = JSON.parse(readFileSync(path.join(staged.project, "devos", "answers.json"), "utf8"));
    assert.deepEqual(answers.attachments, ["hero.png"]);
    assert.equal(readFileSync(path.join(staged.project, "docs", "design", "REFERENCES.md"), "utf8").includes("| R1 | hero.png |"), true);
    assert.equal(runs(staged.parent).length, 1);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs keeps a GIF with the design references and a PDF with the documents (PR-60)", () => {
  // A document asks the blueprint for docs/OPEN_QUESTIONS.md, which this stub writes in its second round.
  const staged = stage({ mode: "omit-questions" });
  try {
    const gif = path.join(staged.parent, "ref-hover.gif");
    const pdf = path.join(staged.parent, "brand-guide.pdf");
    writeFileSync(gif, Buffer.from("GIF89a"));
    writeFileSync(pdf, Buffer.from("%PDF-1.7\n"));
    const result = init(staged, flow({ attachment: `${gif}, ${pdf}` }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(readFileSync(path.join(staged.project, "docs", "design", "references", "ref-hover.gif"), "latin1"), "GIF89a");
    assert.equal(readFileSync(path.join(staged.project, "devos", "intake-docs", "brand-guide.pdf"), "latin1"), "%PDF-1.7\n");
    assert.equal(readFileSync(path.join(staged.project, "docs", "design", "REFERENCES.md"), "utf8").includes("| R1 | ref-hover.gif |"), true);
    assert.equal(result.stdout.includes("Name each file for what it holds (brief.md, brand-guide.pdf), and each image for the reference it shows"), true, result.stdout);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs repairs a REFERENCES.md that leaves out a screenshot (PR-59)", () => {
  const staged = stage({ mode: "refs-unnamed-then-good" });
  try {
    const shot = path.join(staged.parent, "pricing.webp");
    writeFileSync(shot, Buffer.from("RIFF0000WEBP"));
    const result = init(staged, flow({ attachment: shot }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const called = runs(staged.parent);
    assert.equal(called.length, 2);
    assert.equal(called[1].stdin.includes("docs/design/REFERENCES.md does not name docs/design/references/pricing.webp"), true, called[1].stdin);
    assert.equal(readFileSync(path.join(staged.project, "docs", "design", "REFERENCES.md"), "utf8").includes("pricing.webp"), true);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (q) missing workflow scope stops before the contract", () => {
  const staged = stage();
  staged.env.DEVOS_GH_NO_WORKFLOW = "1";
  try {
    const result = init(staged, flow());
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("gh auth refresh -h github.com -s workflow"), true, result.stdout);
    assert.equal(result.stdout.includes("Type accept"), false, result.stdout);
    assert.equal(existsSync(staged.project), false);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (r) a Claude-only pool lists the Claude key", () => {
  const staged = stage();
  try {
    const result = init(staged, flow({ pool: "Claude Code · claude-sonnet-5-5" }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("CLAUDE_CODE_OAUTH_TOKEN"), true, result.stdout);
    assert.equal(result.stdout.includes("CURSOR_API_KEY"), false, result.stdout);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (a) GitHub role menus omit tools the cycle cannot run", () => {
  const staged = stage();
  try {
    const result = init(staged, "accept\nno\n");
    assert.equal(result.status, 1, result.stdout + result.stderr);
    const note = "Muse and GLM join the GitHub roles in a later version.";
    assert.equal(result.stdout.includes(note), true, result.stdout);
    const reviewer = result.stdout.split("Light reviewer")[0];
    assert.equal(/^\s+\d+\) .*Codex/m.test(reviewer), true, reviewer);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (b) a roster saved earlier fills in no choice: the agents are the answers (PR-99)", () => {
  const staged = stage();
  try {
    writeFileSync(path.join(staged.parent, "home", ".devos", "roster.json"), `${JSON.stringify({
      reviewer: { id: "codex-gpt", tool: "codex", model: "gpt-5.1-codex", effort: "low", gate_effort: "low", light_effort: "low" },
      reviewer_light: null,
      pool: [{ id: "codex-pool", tool: "codex", model: "gpt-5.1-codex", default: true, note: "default builder", effort: "low" }],
      policy: "always-default",
      raise_on_retry: false,
    }, null, 2)}\n`);
    const result = init(staged, flow());
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const project = JSON.parse(readFileSync(path.join(staged.project, "devos", "project.json"), "utf8"));
    assert.deepEqual(project.agents, ANSWERED);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (c) a rejected token prints gh auth login", () => {
  const savedPath = process.env.PATH;
  const savedToken = process.env.DEVOS_GH_BAD_TOKEN;
  // E23b4: the fakes run from a copy made executable there, so a test run never changes the repository's files.
  const fakes = mkdtempSync(path.join(tmpdir(), "devos-fakes-"));
  cpSync(path.join(root, "test", "fixtures", "agents"), fakes, { recursive: true });
  if (process.platform !== "win32") for (const name of ["claude", "agent", "codex", "gemini", "z", "gh"]) chmodSync(path.join(fakes, name), 0o755);
  process.on("exit", () => rmSync(fakes, { recursive: true, force: true }));
  process.env.PATH = `${fakes}${path.delimiter}${savedPath ?? ""}`;
  process.env.DEVOS_GH_BAD_TOKEN = "1";
  const lines = [];
  const write = process.stdout.write;
  process.stdout.write = (chunk) => {
    lines.push(String(chunk));
    return true;
  };
  let code = 0;
  try {
    code = doctorCommand();
  } finally {
    process.stdout.write = write;
    process.env.PATH = savedPath;
    if (savedToken === undefined) delete process.env.DEVOS_GH_BAD_TOKEN;
    else process.env.DEVOS_GH_BAD_TOKEN = savedToken;
  }
  const text = lines.join("");
  assert.equal(code, 1);
  assert.equal(text.includes("Run: gh auth login"), true, text);
  assert.equal(text.includes("gh auth refresh"), false, text);
});

test("init.test.mjs (d) Codex and Gemini blueprint args", () => {
  assert.deepEqual(blueprintArgs("codex", "gpt-5.1-codex", 1), ["exec", "--model", "gpt-5.1-codex", "--sandbox", "workspace-write", "--json"]);
  assert.deepEqual(
    blueprintArgs("gemini", "gemini-2.5-pro", 1),
    ["--model", "gemini-2.5-pro", "--approval-mode", "yolo", "--output-format", "json", "-p", "Follow the instructions given on standard input exactly."],
  );
});

test("init.test.mjs (e) a heartbeat prints while the blueprint runs", () => {
  const staged = stage();
  try {
    const result = init(staged, flow(), { STUB_MODE: "slow", DEVOS_HEARTBEAT_MS: "50" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("blueprint running on"), true, result.stdout);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (f) Ctrl-C during a round exits 130", { skip: process.platform === "win32" }, async () => {
  const staged = stage();
  const child = spawn(process.execPath, [bin, "init", staged.project], {
    windowsHide: true,
    env: { ...staged.env, STUB_MODE: "hang" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stdin.write(flow());
  const pidFile = path.join(staged.parent, "model.pid");
  const started = Date.now();
  try {
    while (!existsSync(pidFile)) {
      if (Date.now() - started > 20000) throw new Error(`model pid was not written\n${stdout}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const modelPid = Number(readFileSync(pidFile, "utf8"));
    child.kill("SIGINT");
    // A slow machine needs more than 5 s to stop the round and its model (E60). The release
    // run's two Ubuntu jobs together still had the model alive after 20 s, so the wait is 60 s.
    const code = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve("timeout"), 60000);
      child.on("exit", (status) => {
        clearTimeout(timer);
        resolve(status);
      });
    });
    assert.equal(code, 130, stdout);
    assert.equal(stdout.includes("devos: stopped — the folder keeps what was written"), true, stdout);
    assert.equal(await processGone(modelPid, 60000), true);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    cleanup(staged.parent);
  }
});

test("init.test.mjs (g) a round past the limit is stopped", () => {
  const staged = stage();
  try {
    const result = init(staged, flow(), { STUB_MODE: "hang", DEVOS_ROUND_LIMIT_MS: "400" });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("ran over an hour and was stopped"), true, result.stdout);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (v) a Cursor round streams its steps and ends on the agent's result", async () => {
  const staged = stage({ tools: ["agent"] });
  const pidFile = path.join(staged.parent, "tool.pid");
  try {
    const result = init(staged, flow({ blueprint: "Cursor CLI · grok-4.7" }), {
      STUB_TOOL_MODE: "linger",
      DEVOS_TOOL_PID: pidFile,
      DEVOS_RESULT_GRACE_MS: "300",
      DEVOS_UI: "1",
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes('::devos-step {"step":"activity","kind":"write","text":"Writing docs/PHASES.md"}'), true, result.stdout);
    assert.equal(toolRuns(staged.parent)[0].args.includes("stream-json"), true);
    assert.equal(await processGone(Number(readFileSync(pidFile, "utf8")), 5000), true);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (w) a Cursor repair round resumes the same session and says why", () => {
  const staged = stage({ tools: ["agent"] });
  try {
    const result = init(staged, flow({ blueprint: "Cursor CLI · grok-4.7" }), { STUB_TOOL_MODE: "bad-then-good" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const called = toolRuns(staged.parent);
    assert.equal(called.length, 2);
    assert.deepEqual(called[1].args.slice(-3), ["--resume", "cursor-session-1", BLUEPRINT_POINTER]);
    assert.equal(called[1].input.startsWith("Your documents and fence T01 are written, and these checks failed:"), true, called[1].input);
    assert.equal(result.stdout.includes("devos: the checks after round 1 failed:"), true, result.stdout);
    assert.equal(result.stdout.includes("devos: round 2: agent fixes only what failed, in the same session"), true, result.stdout);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (x) a model the tool refuses is named, with the way out", () => {
  const staged = stage({ tools: ["agent"] });
  try {
    const result = init(staged, flow({ blueprint: "Cursor CLI · grok-4.7" }), { STUB_TOOL_MODE: "no-model" });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: agent cannot use the model grok-4.7; choose another model it lists"), true, result.stdout);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (y) a project folder inside the engine is refused", () => {
  const inside = path.join(root, "my-app-inside");
  for (const args of [["init", inside], ["ui", inside, "--no-open"]]) {
    const result = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", windowsHide: true, timeout: 30000 });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.startsWith(`devos: ${inside} is inside the engine's folder; create the project outside it, for example `), true, result.stdout);
    assert.equal(existsSync(inside), false);
  }
});

test("init.test.mjs (z) every blueprint round is in the project's usage record", () => {
  const staged = stage({ tools: ["agent"] });
  try {
    const result = init(staged, flow({ blueprint: "Cursor CLI · grok-4.7" }), { STUB_TOOL_MODE: "bad-then-good" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: usage: blueprint cursor grok-4.7 · in 4,000 · out 900 · cache 120,000/0"), true, result.stdout);
    const lines = readFileSync(path.join(staged.project, "docs", "usage", "blueprint.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(lines.map((line) => [line.stage, line.task, line.attempt, line.tool, line.model, line.input, line.output, line.cache_read, line.cost_usd, line.seconds, line.exit, line.reported, line.run]), [
      ["blueprint", "blueprint", 1, "cursor", "grok-4.7", 4000, 900, 120000, null, 61, 0, true, ""],
      ["blueprint", "blueprint", 2, "cursor", "grok-4.7", 4000, 900, 120000, null, 61, 0, true, ""],
    ]);
    const summary = readFileSync(path.join(staged.project, "docs", "USAGE.md"), "utf8");
    assert.equal(summary.includes("| cursor | grok-4.7 | 2 | 8,000 | 1,800 | 240,000 | 0 | — |"), true, summary);
    assert.equal(summary.includes("Runs: 2 · Not reported: 0"), true, summary);
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (aa) a round that goes quiet is stopped, and documents that pass go to review", async () => {
  const staged = stage({ tools: ["agent"] });
  const pidFile = path.join(staged.parent, "tool.pid");
  try {
    const result = init(staged, flow({ blueprint: "Cursor CLI · grok-4.7" }), { STUB_TOOL_MODE: "quiet", DEVOS_TOOL_PID: pidFile, DEVOS_IDLE_LIMIT_MS: "1500" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("devos: agent made no progress for 2 seconds (last step: Starting a helper: Audit fence T01); the round was stopped"), true, result.stdout);
    assert.equal(result.stdout.includes("devos: the documents it wrote pass the checks; review them"), true, result.stdout);
    assert.equal(result.stdout.includes("devos init: blueprint approved in"), true, result.stdout);
    assert.equal(toolRuns(staged.parent).length, 1);
    assert.equal(await processGone(Number(readFileSync(pidFile, "utf8")), 5000), true);
    assert.deepEqual(JSON.parse(readFileSync(path.join(staged.project, ".devos", "blueprint-session.json"), "utf8")), { tool: "cursor", session: "cursor-session-1" });
  } finally {
    cleanup(staged.parent);
  }
});

test("init.test.mjs (ab) a later round or a repair carries on the agent's session", () => {
  assert.deepEqual(blueprintArgs("cursor", "grok-4.7", 1, "s-1", true).slice(-3), ["--resume", "s-1", BLUEPRINT_POINTER]);
  assert.deepEqual(blueprintArgs("cursor", "grok-4.7", 1, "", true).slice(-2), ["--continue", BLUEPRINT_POINTER]);
  assert.equal(blueprintArgs("cursor", "grok-4.7", 1, "s-1").includes("--resume"), false);
  assert.equal(blueprintArgs("claude", "claude-opus-5-5", 1, "", true).at(-1), "--continue");
  assert.equal(blueprintArgs("claude", "claude-opus-5-5", 1).includes("--continue"), false);
  assert.equal(blueprintArgs("claude", "claude-opus-5-5", 2).at(-1), "--continue");
});

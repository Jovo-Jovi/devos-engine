#!/usr/bin/env node
// Render a prompt from devos/prompts/*.md.
// Usage: node scripts/devos/render-prompt.mjs builder|reviewer|revise|fence Tnn attempt [--out file]
// PR-120: fence is the reviewer writing a task's missing fence (/devos fence, or after /devos accept); Tnn is that task.
//        node scripts/devos/render-prompt.mjs intake - - [--out file]
// Environment it reads when set: DEVOS_BUILT_MODEL, DEVOS_BUILDER_MODEL, DEVOS_BUILDER_EFFORT, DEVOS_BUILDER_FAST,
// DEVOS_BUILDER_TOOL, DEVOS_PREVIEW_URL, DEVOS_ISSUE, DEVOS_INTAKE_RESUME, DEVOS_REVIEW_MODE, DEVOS_REVIEW_REASONS, DEVOS_REVIEW_CRITICAL,
// DEVOS_REVISE_UNIT (PR-92: a revision asked for on that unit's acceptance pull request).
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { P, parsePhases, waitsOnTaskPr, isMethodRow, taskAfter, config, fail } from "./lib.mjs";
import { poolText } from "./agents.mjs";
import { motionCounts } from "./screens.mjs";
import { skillsBlock } from "./skills.mjs";
import { tool as agentTool } from "./tools.mjs";

function screensLine(screens) {
  const manifestPath = P(".devos/screens/motion.json");
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const c = motionCounts(manifest);
    return `- \`.devos/screens/\`: ${c.states} states × ${c.widths} widths from ${manifest.states_from}: ${c.settled} settled, ${c.reduced} reduced-motion, ${c.frames} filmstrip frames, ${c.shifted} with layout shift above 0, ${c.errors} capture errors (\`.devos/screens/motion.json\`; \`SOURCE.txt\` says preview or local build). **Read them with the Read tool**, beside the evidence pack's motion table.\n`;
  }
  return screens.length
    ? `- \`.devos/screens/\`: ${screens.length} full-page screenshots (desktop 1280 and phone 390) of this branch (\`.devos/screens/SOURCE.txt\` says whether they come from the preview or the local build). **Look at them with the Read tool.**\n`
    : "";
}

function commonVars(cfg, rows) {
  const ids = rows.map((r) => Number(r.task.slice(1)));
  const screens = existsSync(P(".devos/screens")) ? readdirSync(P(".devos/screens")).filter((f) => f.endsWith(".png")) : [];
  const env = process.env;
  return {
    BASE: cfg.base_branch,
    MAX_ATTEMPTS: String(cfg.max_attempts),
    TODAY: new Date().toISOString().slice(0, 10),
    NEXT_ID: `T${String((ids.length ? Math.max(...ids) : 0) + 1).padStart(2, "0")}`,
    ISSUE: env.DEVOS_ISSUE ?? "",
    RESUME_LINE: env.DEVOS_INTAKE_RESUME === "true"
      ? "\n**This run continues an earlier one that stopped (usage limit or no decision).** Its partial files are already in the tree on this branch (`git diff --stat origin/main...HEAD`). Read them, verify them against the repository, and complete them. Do not start over, renumber, or duplicate what is there: task ids already added on this branch stand, and the next free id below applies only to tasks you still add.\n"
      : "",
    // PR-54: the builder's tool by its name (the runner passes the pool pick's tool).
    BUILDER_TOOL: agentTool(env.DEVOS_BUILDER_TOOL)?.label || env.DEVOS_BUILDER_TOOL || "the builder agent",
    // PR-99: the builder as the run kept it; else the developer's default builder, at the fence's effort.
    // E85c (PR-103): the review job names the attempt's model DEVOS_BUILT_MODEL, never the developer's DEVOS_BUILDER_MODEL,
    // which config() makes the default builder's model.
    BUILDER_MODEL: env.DEVOS_BUILT_MODEL || env.DEVOS_BUILDER_MODEL || (cfg.agents?.pool ?? []).find((item) => item?.default)?.model || "the default builder",
    BUILDER_EFFORT: env.DEVOS_BUILDER_EFFORT || "as the fence says",
    BUILDER_FAST: env.DEVOS_BUILDER_FAST || "no",
    PROJECT_KEY: cfg.project ?? "",
    BUILDER_POOL: poolText(),
    PREVIEW_LINE: env.DEVOS_PREVIEW_URL
      ? `- Preview deployment of this branch: ${env.DEVOS_PREVIEW_URL} (check it with \`node scripts/devos/probe.mjs --base ${env.DEVOS_PREVIEW_URL} /\`; previews sit behind the Vercel login unless the project sets a protection bypass).\n`
      : "",
    SCREENS_LINE: screensLine(screens),
  };
}

export function renderPrompt(role, task, attempt) {
  const cfg = config();
  const { rows } = parsePhases();
  if (role === "intake" || role === "method") return fill(role, commonVars(cfg, rows));
  const row = rows.find((r) => r.task === task);
  if (!row) fail(`render-prompt: ${task} not in docs/PHASES.md`);
  const next = taskAfter(rows, task);
  const prevReview = `docs/reviews/${task}-a${attempt - 1}.md`;
  const hasPrev = attempt > 1 && existsSync(P(prevReview));
  // E85f (PR-105): main's review-tree wrote what changed since the last review; this review starts from that one.
  const since = `.devos/diff-since-a${attempt - 1}.patch`;
  const hasSince = role === "reviewer" && hasPrev && existsSync(P(since));

  const vars = {
    ...commonVars(cfg, rows),
    TASK: task,
    NAME: row.name,
    RISK: String(row.risk),
    GATE: row.gate,
    ATTEMPT: String(attempt),
    ATTEMPT_NEXT: String(attempt + 1),
    PREV_ATTEMPT: String(attempt - 1),
    BRANCH: `${cfg.branch_prefix}${task}`,
    NEXT_TASK: next ? next.task : "",
    NEXT_TASK_OR_NONE: next ? next.task : "none (last task)",
    // PR-92: /devos revise on a unit's acceptance PR revises the unit's last task, on the unit's branch.
    REVISION_WHERE: /^devos\/unit-T\d{2,3}$/.test(process.env.DEVOS_REVISE_UNIT ?? "")
      ? `on the acceptance pull request of the unit \`${process.env.DEVOS_REVISE_UNIT}\`, whose last task it is: every task of the unit passed, and the human asks for this change before accepting it. Their change may touch any work of the unit (within its signed scope): put all of it in this task's fence`
      : "on its open pull request",
    // PR-91: a product PASS merges into its unit's branch; main takes only the human's merge of the unit.
    HUMAN_GATE: waitsOnTaskPr(row) ? "yes — the PR waits for the human's merge" : isMethodRow(row) ? "no — the runner merges a PASS" : "no — the runner merges a PASS into the unit's branch; the unit reaches main only by the human's merge of its acceptance PR",
    REISSUE_BLOCK: hasPrev
      ? `\nThis is a REISSUE. Read the previous verdict \`${prevReview}\` and the fence's "Attempt ${attempt} focus" section first. The earlier attempt's work is already in the tree on this branch: verify it against the Done-when list and change only what fails. Never redo or duplicate it.\n`
      : "",
    // PR-55: the skill files this role reads for the task's layers and the project's stack.
    SKILLS_BLOCK: role === "builder" || role === "reviewer" ? skillsBlock(task, role, cfg) : "",
    PREV_REVIEW_LINE: hasPrev ? `- \`${prevReview}\`: your previous verdict on this task.\n` : "",
    LATER_ATTEMPT_BLOCK: hasSince
      ? [
        "",
        `**This is attempt ${attempt}: start from your last review (PR-105).** \`${since}\` is what changed on the branch since your review of attempt ${attempt - 1} (\`${prevReview}\`), its file list first.`,
        "",
        `1. Judge again each FAIL line of that verdict, and each point of the fence's "Attempt ${attempt} focus", against this diff and the new evidence.`,
        "2. A line that passed stays PASS, citing that review, unless this diff touches what proved it (its files, its test or its check's evidence); then judge it again. In a deep review, read every changed line of this diff's critical paths.",
        "3. Every check ran again in the work job: a red or missing required check fails this attempt, whatever the last review said.",
        "4. Read `.devos/diff.patch`, the whole branch against main, only where this diff needs its context.",
        "",
      ].join("\n")
      : "",
    RISK3_LINE: row.risk >= 3
      ? "This is **risk 3**: you are the heavyweight review (Dev OS §11). Read every changed line of the critical paths, not a sample."
      : "",
    REVIEW_MODE_BLOCK: (process.env.DEVOS_REVIEW_MODE || "deep") === "light"
      ? `**This is a LIGHT review** (${process.env.DEVOS_REVIEW_REASONS || "risk 1–2, nothing critical touched"}). Work from the pack and the report; spot-check the diff where the fence is specific. Aim for about 20 tool calls.`
      : `**This is a DEEP review** (${process.env.DEVOS_REVIEW_REASONS || "risk 3, a gate, or a critical path"}). Still evidence first, but read every changed line of the critical paths${process.env.DEVOS_REVIEW_CRITICAL ? ` (${process.env.DEVOS_REVIEW_CRITICAL.split(",").map((p) => "`" + p + "`").join(", ")})` : ""}. Where the pack cannot settle a security or data question, run the one command that settles it (PR-101), or name what is missing under Owner attention.`,
  };

  return fill(role, vars);
}

function fill(role, vars) {
  const tpl = readFileSync(P(`devos/prompts/${role}.md`), "utf8");
  return tpl.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_, k) => {
    if (!(k in vars)) fail(`render-prompt: unknown placeholder {{${k}}} in devos/prompts/${role}.md`);
    return vars[k];
  });
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("render-prompt.mjs")) {
  const [role, task, attemptRaw] = process.argv.slice(2);
  if (!["builder", "reviewer", "revise", "fence", "intake", "method"].includes(role) || (!["intake", "method"].includes(role) && !/^T\d{2}$/.test(task ?? ""))) {
    fail("usage: render-prompt.mjs builder|reviewer|revise|fence Tnn attempt | intake|method - - [--out file]", 2);
  }
  const text = renderPrompt(role, task, Number(attemptRaw || "1"));
  const oi = process.argv.indexOf("--out");
  if (oi >= 0) writeFileSync(process.argv[oi + 1], text);
  else process.stdout.write(text);
}

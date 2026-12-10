#!/usr/bin/env node
// Dev OS remedies (E101, PR-122): the fixed menu of what you can do when the automation stops and needs you. Every
// stop (the supervisor's, the doctor's, the cycle's) names its cause and one to three of these choices, the recommended
// one first, and never none. A rule picks the choices and may give them words (a fence's PR, a step, a revision's
// text); the second opinion (PR-110) picks only ids from AI_REMEDIES, and none of its text becomes a command, a link or
// a mention: only `revise`'s words can come from it, and they are shown inside a fenced block.
//
// Usage (the cycle's stop comments):
//   node scripts/devos/remedies.mjs render --cause "<one sentence>" --option <id>[=<words>] … [--pr <n> | --here]
//        [--run <url>] [--task Tnn] [--attempt <n>] [--review-only] [--revision]
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The menu: one line of text per id. Its command is built by `command` from the rule's words and the stop's context. */
export const MENU = {
  accept: "Accept the task as it is",
  revise: "Have the reviewer reissue the fence with your correction",
  fence: "Have the reviewer write the missing fence",
  approve: "Approve the supervisor's proposal",
  setup: "Finish the setup, then resume",
  rerun: "Run it again",
  request: "File a change request",
  manual: "Do this step yourself",
};
export const IDS = Object.keys(MENU);
/** What the second opinion may choose (Q1 of E101): `approve` and `manual` carry words only a rule may write. */
export const AI_REMEDIES = ["accept", "revise", "fence", "rerun", "setup", "request"];

/** A fenced block that shows `text` exactly: its fence is longer than any run of backticks inside (PR-95). */
export function fenced(text, lang = "text") {
  const longest = Math.max(2, ...[...String(text).matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${lang}\n${text}\n${fence}`;
}
/** Words that are not a rule's: no NUL, no line breaks, no HTML, at most `max` characters. */
const plain = (value, max = 600) => String(value ?? "").replace(/\u0000/g, "").replace(/\s*\n\s*/g, " ").trim().slice(0, max).replace(/</g, "&lt;").replace(/>/g, "&gt;");
const prOf = (n) => (Number.isInteger(Number(n)) && Number(n) > 0 ? `#${Number(n)}` : "");

/** An option as given: "id", "id=words", or { id, arg, pr }. */
export function parseOption(spec) {
  if (spec && typeof spec === "object") return { id: String(spec.id ?? ""), arg: spec.arg == null ? "" : String(spec.arg), pr: spec.pr, ai: spec.ai === true };
  const s = String(spec ?? "");
  const at = s.indexOf("=");
  return at < 0 ? { id: s, arg: "" } : { id: s.slice(0, at), arg: s.slice(at + 1) };
}

/**
 * The command of one option in its context, as Markdown, or "" when the context lacks what it needs (then the option
 * is dropped). ctx: { pr, here, issue, run, task, attempt, review_only, revision, server, repo }.
 */
export function command(o, ctx = {}) {
  const where = prOf(o.pr) || prOf(ctx.pr) || (ctx.here ? "this pull request" : "");
  const run = /^https:\/\/\S+$/.test(String(ctx.run ?? "")) ? String(ctx.run) : "";
  switch (o.id) {
    case "accept":
      return where ? `comment \`/devos accept [note]\` on ${where}: the task is recorded as accepted, and its pull request waits for your merge (PR-87).` : "";
    case "revise": {
      if (!where) return "";
      if (!o.arg) return `comment \`/devos revise <what to change>\` on ${where}: the reviewer reissues the fence and the builder tries again.`;
      const words = o.ai ? plain(o.arg) : String(o.arg);
      return `comment this on ${where}; the reviewer reissues the fence and the builder tries again:\n\n${fenced(`/devos revise ${words}`)}`;
    }
    case "fence": {
      const on = (o.arg && !o.ai ? String(o.arg) : "") || prOf(o.pr) || where;
      return on ? `comment \`/devos fence\` on ${on}: the project's reviewer agent writes the fence, and the task starts once that pull request is merged (PR-120).` : "";
    }
    case "approve":
      return o.arg && /^[A-Za-z0-9-]{1,80}$/.test(o.arg) && !o.ai
        ? `reply \`/devos approve ${o.arg}\` on the supervisor issue${prOf(ctx.issue) ? ` (${prOf(ctx.issue)})` : ""} to do it, or \`/devos reject ${o.arg}\` (PR-94).`
        : "";
    case "setup":
      return "add what the \"Dev OS: setup needed\" issue lists, then comment `/devos setup` there; the waiting attempt resumes (PR-27).";
    case "rerun": {
      const link = run ? ` ([the run](${run}))` : "";
      if (o.arg && !o.ai) return `run ${o.arg}${link}.`;
      if (/^T\d{2}$/.test(String(ctx.task ?? ""))) {
        const fields = [`task=${ctx.task}`, Number(ctx.attempt) > 0 ? `attempt=${Number(ctx.attempt)}` : "", ctx.revision ? "revision=true" : "", ctx.review_only ? "review_only=true" : ""].filter(Boolean);
        return `run **Actions → devos-cycle → Run workflow** with ${fields.join(", ")}${link}.`;
      }
      return run ? `press **Re-run failed jobs** on [the run](${run}).` : "";
    }
    case "request": {
      const form = ctx.server && ctx.repo ? `${ctx.server}/${ctx.repo}/issues/new?template=devos-request.yml` : "";
      const title = o.arg && !o.ai ? `&title=${encodeURIComponent(`Request: ${o.arg}`)}` : "";
      return form ? `file a [change request](${form}${title}); the reviewer plans it as a task.` : "file a change request (Issues → New issue → Dev OS change request); the reviewer plans it as a task.";
    }
    case "manual":
      return o.arg && !o.ai ? String(o.arg).replace(/\n/g, "\n   ") : "";
    default:
      return "";
  }
}

/**
 * One to three options, the first recommended: the given ones that apply here (unknown and repeated ids dropped), else
 * the fallback ones, else `request`. Never empty: no stop ends with "a person needs to look" and nothing after it.
 */
export function choose(specs = [], ctx = {}, fallback = []) {
  const pick = (list) => {
    const out = [];
    for (const o of list.map(parseOption)) {
      if (out.length === 3 || !IDS.includes(o.id) || out.some((x) => x.id === o.id)) continue;
      if (o.ai && !AI_REMEDIES.includes(o.id)) continue;
      const cmd = command(o, ctx);
      if (cmd) out.push({ id: o.id, text: MENU[o.id], command: cmd });
    }
    return out;
  };
  for (const list of [specs, fallback, ["request"]]) {
    const out = pick(list);
    if (out.length) return out;
  }
  return [];
}

/** The ids the second opinion chose, as options marked as its own (nothing else of its answer). */
export const aiOptions = (ids) => (Array.isArray(ids) ? ids : []).filter((id) => AI_REMEDIES.includes(id)).slice(0, 3).map((id) => ({ id, ai: true }));

/** "**What you can do:**" and the numbered options. */
export function optionsBlock(opts) {
  return ["**What you can do:**", ...opts.map((o, k) => `${k + 1}. **${o.text}**${k === 0 ? " (recommended)" : ""}: ${o.command}`)].join("\n");
}

/** Cause and what you can do. The cause is a rule's sentence; a stop never passes an agent's text here. */
export function render({ cause, options = [], fallback = [], ctx = {} }) {
  return [`**Cause:** ${String(cause ?? "").trim() || "unknown"}`, "", optionsBlock(choose(options, ctx, fallback))].join("\n");
}

const direct = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (direct) {
  const argv = process.argv.slice(2);
  if (argv[0] !== "render") {
    console.error("usage: remedies.mjs render --cause <text> --option <id>[=<words>] … [--pr n | --here] [--run url] [--task Tnn] [--attempt n] [--review-only] [--revision]");
    process.exit(2);
  }
  const opt = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] ?? "" : ""; };
  const options = argv.flatMap((a, i) => (a === "--option" && argv[i + 1] ? [argv[i + 1]] : []));
  const ctx = { pr: opt("pr"), here: argv.includes("--here"), run: opt("run"), task: opt("task"), attempt: opt("attempt"),
    review_only: argv.includes("--review-only"), revision: argv.includes("--revision"),
    server: process.env.GITHUB_SERVER_URL || "https://github.com", repo: process.env.GITHUB_REPOSITORY || process.env.REPO || "" };
  process.stdout.write(`${render({ cause: opt("cause"), options, ctx })}\n`);
}

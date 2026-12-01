// E92 (PR-114): GitHub checks every job of a called workflow against its caller's permissions, even a job whose `if`
// skips it, and refuses the whole file when one asks for more. 1.14.0's devos-intake.yml did: its `revise` granted
// `contents: read` while devos-intake-planner.yml's `intake` job asks for four reads, so no intake or revise ran.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIRS = { payload: path.join(root, "payload", "files", "dot-github", "workflows"), engine: path.join(root, ".github", "workflows") };
const RANK = { none: 0, read: 1, write: 2 };
const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const code = (text) => text.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");

// The permissions block at an indent: null when there is none, "*" for read-all and write-all.
function permissions(text, indent) {
  const pad = " ".repeat(indent);
  const head = text.match(new RegExp(`^${pad}permissions:[ \\t]*([^\\n]*)$`, "m"));
  if (!head) return null;
  const inline = head[1].trim();
  if (inline === "{}") return {};
  if (inline === "read-all" || inline === "write-all") return { "*": inline.slice(0, -4) };
  assert.equal(inline, "", `permissions: ${inline}`);
  const rest = text.slice(head.index + head[0].length + 1).split("\n");
  const out = {};
  for (const line of rest) {
    const m = line.match(new RegExp(`^${pad}  ([a-z-]+):[ \\t]*(read|write|none)[ \\t]*$`));
    if (!m) break;
    out[m[1]] = m[2];
  }
  return out;
}

function jobs(text) {
  const body = text.slice(text.search(/^jobs:\s*$/m));
  const heads = [...body.matchAll(/^ {2}([a-z][a-z0-9_-]*):\s*$/gm)];
  return heads.map((h, i) => ({ name: h[1], text: body.slice(h.index, i + 1 < heads.length ? heads[i + 1].index : undefined) }));
}

// Every permission a called workflow's jobs ask for that its caller does not grant, one line each.
export function excess(callerText, calledText) {
  const grant = permissions(callerText, 4);
  if (grant === null) return ["the caller names no permissions"];
  const level = (p, scope) => RANK[p[scope] ?? p["*"] ?? "none"];
  const top = permissions(calledText.slice(0, calledText.search(/^jobs:\s*$/m)), 0) ?? {};
  const found = [];
  for (const j of jobs(calledText)) {
    const asks = permissions(j.text, 4) ?? top;
    for (const [scope, value] of Object.entries(asks)) {
      if (RANK[value] > level(grant, scope)) found.push(`${j.name} asks ${scope}: ${value}`);
    }
  }
  return found;
}

function calls() {
  const out = [];
  for (const [where, dir] of Object.entries(DIRS)) {
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".yml")).sort()) {
      const text = code(read(path.join(dir, file)));
      for (const j of jobs(text)) {
        const m = j.text.match(/^ {4}uses: \.\/\.github\/workflows\/([a-z0-9_.-]+\.yml)\s*$/m);
        if (m) out.push({ label: `${where} ${file} ${j.name} -> ${m[1]}`, caller: j.text, called: code(read(path.join(dir, m[1]))) });
      }
    }
  }
  return out;
}

test("called-workflows.test.mjs C1 every job that calls a workflow grants every permission that workflow's jobs ask for", () => {
  const all = calls();
  // The payload's four calls (the cycle's work and review, intake's two planners) and the two second opinions.
  assert.ok(all.filter((c) => c.label.startsWith("payload ")).length >= 6, all.map((c) => c.label).join("\n"));
  for (const c of all) assert.deepEqual(excess(c.caller, c.called), [], c.label);
});

test("called-workflows.test.mjs C2 1.14.0's revise call is refused, naming the planners' intake job", () => {
  const revise = calls().find((c) => c.label === "payload devos-intake.yml revise -> devos-intake-planner.yml");
  assert.ok(revise, "devos-intake.yml calls the planners from revise");
  const old = revise.caller.replace(/^ {4}permissions:\n(?: {6}[a-z-]+: [a-z]+\n)+/m, "    permissions:\n      contents: read\n");
  assert.notEqual(old, revise.caller);
  assert.deepEqual(excess(old, revise.called), ["intake asks issues: read", "intake asks pull-requests: read", "intake asks actions: read"]);
});

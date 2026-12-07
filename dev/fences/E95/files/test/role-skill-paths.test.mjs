// E95 (PR-116): every prompt that names one of DEV_OS's own role skills gives its path, so every tool reads it.
// The role skills sit where only some tools look for skills (`.cursor/skills/`, `.claude/skills/`); Codex and Gemini
// look in neither, so a prompt that names a skill by its name alone reaches Cursor, or Cursor and Claude Code, only.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chosenAgents } from "./chosen-agents.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = path.join(root, "payload", "files");

/** Each role skill's name and the path it is installed at (dot-cursor → .cursor, dot-claude → .claude). */
function roleSkills() {
  const out = new Map();
  for (const [dir, installed] of [["dot-cursor", ".cursor"], ["dot-claude", ".claude"]]) {
    const base = path.join(files, dir, "skills");
    for (const name of readdirSync(base)) {
      if (existsSync(path.join(base, name, "SKILL.md"))) out.set(name, `${installed}/skills/${name}/SKILL.md`);
    }
  }
  return out;
}

const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

/** The role skills a text names without giving the path of. */
function unlocated(text, skills) {
  return [...skills].filter(([name, file]) => text.includes(name) && !text.includes(file)).map(([name, file]) => `${name} (${file})`);
}

test("role-skill-paths.test.mjs (a) every prompt and role file that names a role skill gives its installed path, and the file exists", () => {
  const skills = roleSkills();
  assert.deepEqual([...skills.keys()].sort(), ["devos-compose-ui", "devos-execute-fence", "devos-fence-writing", "devos-task-report"]);
  const manifest = JSON.parse(readFileSync(path.join(root, "payload", "manifest.json"), "utf8"));
  const installed = new Set(JSON.stringify(manifest).match(/\.(cursor|claude)\/skills\/[^"]+\/SKILL\.md/g) ?? []);
  for (const file of skills.values()) assert.ok(installed.has(file), `the manifest installs ${file}`);
  const read = [...walk(path.join(files, "devos", "prompts")), ...walk(path.join(files, "devos", "roles"))].filter((f) => /\.(md|mdc)$/.test(f));
  assert.ok(read.length >= 9, `prompts and role files read: ${read.length}`);
  const bad = read.flatMap((f) => unlocated(readFileSync(f, "utf8"), skills).map((s) => `${path.relative(files, f)}: ${s}`));
  assert.deepEqual(bad, []);
});

const PHASES = `| Task | Phase | Station | Name | Risk | Gate | Done | Verdict |
|---|---|---|---|---|---|---|---|
| T01 | E | 1 | One | 2 | — | [ ] | — |
`;

test("role-skill-paths.test.mjs (b) the rendered builder, reviewer and intake prompts carry the path of every role skill they name", () => {
  const skills = roleSkills();
  const dir = mkdtempSync(path.join(tmpdir(), "devos-role-skills-"));
  try {
    const staged = spawnSync(process.execPath, [path.join(root, "tools", "stage.mjs"), dir], { encoding: "utf8", windowsHide: true });
    assert.equal(staged.status, 0, staged.stderr);
    mkdirSync(path.join(dir, "docs", "fences"), { recursive: true });
    writeFileSync(path.join(dir, "docs", "PHASES.md"), PHASES);
    writeFileSync(path.join(dir, "docs", "fences", "T01.md"), "## T01 — One\n\n- Builder: grok-4.7 · Effort: high · Fast: no\n- Layers: frontend\n");
    const template = readFileSync(path.join(root, "payload", "templates", "devos", "project.json"), "utf8");
    const project = { ...JSON.parse(template.replaceAll("__PROJECT_KEY__", "DEMO")), agents: chosenAgents() };
    writeFileSync(path.join(dir, "devos", "project.json"), `${JSON.stringify(project, null, 2)}\n`);
    const config = spawnSync(process.execPath, [path.join(dir, "scripts", "devos", "config.mjs"), "--write"], { cwd: dir, encoding: "utf8", windowsHide: true });
    assert.equal(config.status, 0, config.stderr);
    const render = (args) => spawnSync(process.execPath, [path.join(dir, "scripts", "devos", "render-prompt.mjs"), ...args], {
      cwd: dir,
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, DEVOS_ROOT: dir, DEVOS_ISSUE: "7" },
    });
    const named = {};
    for (const [role, args] of [["builder", ["builder", "T01", "1"]], ["reviewer", ["reviewer", "T01", "1"]], ["intake", ["intake", "-", "-"]]]) {
      const r = render(args);
      assert.equal(r.status, 0, `${role}: ${r.stderr}`);
      assert.deepEqual(unlocated(r.stdout, skills), [], role);
      named[role] = [...skills.keys()].filter((name) => r.stdout.includes(name)).sort();
    }
    assert.deepEqual(named, {
      builder: ["devos-compose-ui", "devos-task-report"],
      reviewer: ["devos-fence-writing"],
      intake: ["devos-fence-writing"],
    });
    for (const [name, file] of skills) assert.ok(existsSync(path.join(dir, file)), `${name} is staged at ${file}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

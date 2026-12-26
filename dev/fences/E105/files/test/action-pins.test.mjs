// E94 (PR-117): GitHub's own actions at their Node 24 releases, by commit (PR-94 N4), and setup-node never caches
// dependencies (PR-94 N3). setup-node v5 and later turn an npm cache on by themselves when package.json names npm as
// its package manager; `package-manager-cache: false` keeps it off.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "payload", "files", "dot-github", "workflows");
const workflows = readdirSync(dir).filter((f) => f.endsWith(".yml")).map((f) => [f, readFileSync(path.join(dir, f), "utf8").replaceAll("\r\n", "\n")]);

/** Every step of a workflow, from its `- ` line to the next step. */
const steps = (text) => text.split(/\n(?=\s+- (?:name|uses|id|if|run):)/);

test("action-pins.test.mjs (a) every GitHub action is at its Node 24 release, by commit", () => {
  const seen = {};
  for (const [, text] of workflows) {
    for (const [, action] of text.matchAll(/^\s*(?:-\s+)?uses:\s+(actions\/\S+ # v\S+)$/gm)) seen[action] = (seen[action] ?? 0) + 1;
  }
  assert.deepEqual(seen, {
    // E99 (PR-120): the fence jobs add 5 checkouts, 4 setup-nodes, an upload and a download.
    "actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd # v6.0.2": 33,
    "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0": 23,
    "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2": 13,
    "actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2": 14,
    "actions/setup-go@d8cbb8045d7f43706b9177cceb36c1f91a6644d5 # v7.1.0": 2,
  });
  const engineCi = readFileSync(path.join(root, ".github", "workflows", "engine-ci.yml"), "utf8");
  assert.equal(engineCi.match(/actions\/setup-node@v7\n/g)?.length, 2);
  assert.equal(/setup-node@v4/.test(engineCi), false);
});

test("action-pins.test.mjs (b) setup-node never caches dependencies (PR-94 N3)", () => {
  let n = 0;
  for (const [file, text] of workflows) {
    for (const step of steps(text).filter((s) => s.includes("uses: actions/setup-node@"))) {
      n += 1;
      assert.match(step, /\n\s+package-manager-cache: false #/, `${file}: ${step}`);
      assert.equal(/\n\s+cache:/.test(step), false, `${file}: ${step}`);
    }
  }
  assert.equal(n, 23);
});

test("action-pins.test.mjs (c) every download lands where it did on v4.3.0, and a changed digest fails it", () => {
  // download-artifact v5 and later put a single artifact found by id or pattern in `path` itself, not in a folder of
  // its name; a download by name, or with merge-multiple, did so already. v8 fails on a digest mismatch (it warned).
  let n = 0;
  for (const [file, text] of workflows) {
    for (const step of steps(text).filter((s) => s.includes("uses: actions/download-artifact@"))) {
      n += 1;
      assert.equal(/\n\s+pattern:/.test(step), false, `${file}: ${step}`);
      assert.equal(/\n\s+digest-mismatch:/.test(step), false, `${file}: ${step}`);
      if (/\n\s+artifact-ids:/.test(step)) assert.match(step, /\n\s+merge-multiple: true\n/, `${file}: ${step}`);
      else assert.match(step, /\n\s+name: \S/, `${file}: ${step}`);
    }
  }
  assert.equal(n, 14);
});

test("action-pins.test.mjs (d) the workflows run Node 26, and only the three that run a project's own code let it choose another (E105, PR-123)", () => {
  const own = [];
  let fixed = 0;
  for (const [file, text] of workflows) {
    for (const step of steps(text).filter((s) => s.includes("uses: actions/setup-node@"))) {
      const version = /\n\s+node-version: (.+)\n/.exec(step)?.[1];
      if (version === "26") { fixed += 1; continue; }
      assert.equal(version, "${{ vars.DEVOS_NODE_VERSION || '26' }}", `${file}: ${step}`);
      own.push(file);
    }
  }
  assert.equal(fixed, 20);
  // A job that holds a write token or decides (publish, the supervisor, the planners' publish jobs) never takes it.
  assert.deepEqual(own, ["ci.yml", "devos-deploy.yml", "devos-work.yml"]);
});

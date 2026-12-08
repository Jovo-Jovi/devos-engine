import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

// PR-58: feature modules meet only at their public entries (guard:imports), and a task changes only the
// paths its fence names (guard:scope).
// Git 2.47 and later run their automatic maintenance in the background after a commit or a fetch, and it can still be
// writing into .git while a test removes its folder (ENOTEMPTY on the CI runner). Every git this file starts runs
// without it.
Object.assign(process.env, { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "maintenance.auto", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "gc.auto", GIT_CONFIG_VALUE_1: "0" });
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = path.join(root, "bin", "devos.mjs");

function project(structure) {
  const dir = mkdtempSync(path.join(tmpdir(), "devos-structure-"));
  const installed = spawnSync(process.execPath, [bin, "install", dir, "--key", "DEMO"], { encoding: "utf8", windowsHide: true });
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  cpSync(path.join(root, "test", "fixtures", "docs"), path.join(dir, "docs"), { recursive: true });
  if (structure) {
    const projectPath = path.join(dir, "devos", "project.json");
    const data = JSON.parse(readFileSync(projectPath, "utf8"));
    data.structure = structure;
    writeFileSync(projectPath, `${JSON.stringify(data, null, 2)}\n`);
    const written = spawnSync(process.execPath, ["scripts/devos/config.mjs", "--write"], { cwd: dir, encoding: "utf8", windowsHide: true });
    assert.equal(written.status, 0, written.stdout + written.stderr);
  }
  return dir;
}

function put(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  }
}

function guard(dir, name, env = {}) {
  const run = spawnSync(process.execPath, ["scripts/guards/run-all.mjs", "--only", name, "--json"], { cwd: dir, encoding: "utf8", windowsHide: true, env: { ...process.env, TASK: "", ...env } });
  return JSON.parse(run.stdout)[name];
}

function git(dir, args) {
  const run = spawnSync("git", args, { cwd: dir, encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  return run.stdout;
}

const mod = (dir, entry) => ({ dir, public: [entry] });

test("guards-structure.test.mjs (a) guard:imports is N/A until a module is declared, and checks the declaration", () => {
  const none = project();
  const bad = project({ modules: { billing: { dir: "src/modules/billing", public: ["src/other/index.ts"] }, reports: { dir: "src/modules/reports" } } });
  try {
    assert.deepEqual(guard(none, "imports"), { status: "N/A", findings: [], note: "no module in devos.config.json structure.modules" });
    put(bad, { "src/modules/billing/total.ts": "export const total = 1;\n" });
    const result = guard(bad, "imports");
    assert.equal(result.status, "FAIL");
    assert.deepEqual(result.findings, [
      "structure.modules.billing: public entry src/other/index.ts is outside src/modules/billing",
      "structure.modules.reports: no public entry",
      "structure.modules.billing: public entry src/other/index.ts does not exist",
    ]);
  } finally {
    rmSync(none, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    rmSync(bad, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("guards-structure.test.mjs (b) JavaScript and TypeScript: an alias, a relative path, export from, import() and require", () => {
  const dir = project({ modules: { billing: mod("src/modules/billing", "src/modules/billing/index.ts"), orders: mod("src/modules/orders", "src/modules/orders/index.ts"), reports: mod("src/modules/reports", "src/modules/reports/index.ts") } });
  try {
    put(dir, {
      "tsconfig.json": "{\n  // the alias Next.js writes\n  \"compilerOptions\": { \"baseUrl\": \".\", \"paths\": { \"@/*\": [\"./src/*\"] }, },\n}\n",
      "src/modules/billing/index.ts": "export { total } from \"./internal/total\";\n",
      "src/modules/billing/internal/total.ts": "export const total = 1;\n",
      "src/modules/billing/internal/rates.ts": "export const rate = 2;\n",
      "src/modules/orders/index.ts": "export * from \"./service\";\n",
      "src/modules/orders/service.ts": [
        "import { total } from \"@/modules/billing\";",
        "import { rate } from \"../billing/internal/rates\";",
        "export * from \"@/modules/billing/index\";",
        "// import { y } from \"@/modules/billing/internal/y\";",
        "const tax = await import(\"@/modules/billing/internal/tax.js\");",
        "export const order = total + rate + tax;",
      ].join("\n"),
      "src/modules/orders/service.test.ts": "import { rate } from \"@/modules/billing/internal/rates\";\n",
      "src/modules/reports/README.md": "Nothing yet.\n",
      "src/app/page.tsx": "import React from \"react\";\nimport type { Total } from \"@/modules/billing/internal/total\";\nimport { order } from \"@/modules/orders\";\n",
      "scripts/seed.cjs": "const { rate } = require(\"../src/modules/billing/internal/rates\");\n",
    });
    const result = guard(dir, "imports");
    assert.equal(result.status, "FAIL");
    assert.deepEqual(result.findings, [
      "structure.modules.reports: public entry src/modules/reports/index.ts does not exist",
      "scripts/seed.cjs:1 — imports ../src/modules/billing/internal/rates, inside module billing; import it through src/modules/billing/index.ts",
      "src/app/page.tsx:2 — imports @/modules/billing/internal/total, inside module billing; import it through src/modules/billing/index.ts",
      "src/modules/orders/service.ts:2 — imports ../billing/internal/rates, inside module billing; import it through src/modules/billing/index.ts",
      "src/modules/orders/service.ts:5 — imports @/modules/billing/internal/tax.js, inside module billing; import it through src/modules/billing/index.ts",
    ]);
    assert.equal(result.note, "3 of 3 module folder(s) present, 7 cross-module import(s) checked");
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("guards-structure.test.mjs (c) Python: absolute, aliased and relative imports, a package import, and tests", () => {
  const dir = project({
    modules: { billing: mod("app/modules/billing", "app/modules/billing/__init__.py"), orders: mod("app/modules/orders", "app/modules/orders/__init__.py"), ledger: mod("src/shop/ledger", "src/shop/ledger/__init__.py") },
    aliases: { "shop.": "src/shop/" },
  });
  try {
    put(dir, {
      "app/modules/billing/__init__.py": "from .service import charge\n",
      "app/modules/billing/service.py": "def charge():\n    return 1\n",
      "app/modules/orders/__init__.py": "",
      "app/modules/orders/api.py": [
        "from app.modules.billing import charge",
        "from app.modules.billing.service import charge as direct  # the internals",
        "import os, app.modules.billing.service as svc",
        "from ..billing.service import charge as rel",
        "from . import helpers",
        "from shop.ledger.books import post",
        "from shop.ledger import post as ok",
      ].join("\n"),
      "app/modules/orders/helpers.py": "",
      "src/shop/ledger/__init__.py": "",
      "src/shop/ledger/books.py": "def post():\n    return 0\n",
      "tests/test_billing.py": "from app.modules.billing.service import charge\n",
    });
    const result = guard(dir, "imports");
    assert.deepEqual(result.findings, [
      "app/modules/orders/api.py:2 — imports app.modules.billing.service, inside module billing; import it through app/modules/billing/__init__.py",
      "app/modules/orders/api.py:3 — imports app.modules.billing.service, inside module billing; import it through app/modules/billing/__init__.py",
      "app/modules/orders/api.py:4 — imports ..billing.service, inside module billing; import it through app/modules/billing/__init__.py",
      "app/modules/orders/api.py:6 — imports shop.ledger.books, inside module ledger; import it through src/shop/ledger/__init__.py",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("guards-structure.test.mjs (d) Go and Dart: a module's package, its subpackages, package: and relative imports", () => {
  const go = project({ modules: { billing: mod("internal/billing", "internal/billing"), orders: mod("internal/orders", "internal/orders") } });
  const dart = project({ modules: { billing: mod("lib/features/billing", "lib/features/billing/billing.dart"), orders: mod("lib/features/orders", "lib/features/orders/orders.dart") } });
  try {
    put(go, {
      "go.mod": "module example.com/shop\n\ngo 1.23\n",
      "internal/billing/billing.go": "package billing\n",
      "internal/billing/store/store.go": "package store\n",
      "internal/orders/orders.go": "package orders\n\nimport (\n\t\"fmt\"\n\t\"example.com/shop/internal/billing\"\n\tst \"example.com/shop/internal/billing/store\"\n)\n",
      "internal/orders/orders_test.go": "package orders\n\nimport \"example.com/shop/internal/billing/store\"\n",
      "cmd/api/main.go": "package main\n\nimport \"example.com/shop/internal/orders\"\n",
    });
    assert.deepEqual(guard(go, "imports").findings, [
      "internal/orders/orders.go:6 — imports example.com/shop/internal/billing/store, inside module billing; import it through internal/billing",
    ]);
    put(dart, {
      "pubspec.yaml": "name: shop\n",
      "lib/features/billing/billing.dart": "export 'src/rates.dart';\n",
      "lib/features/billing/src/rates.dart": "const rate = 2;\n",
      "lib/features/orders/orders.dart": [
        "import 'package:flutter/material.dart';",
        "import 'package:shop/features/billing/billing.dart';",
        "import 'package:shop/features/billing/src/rates.dart';",
        "import '../billing/src/rates.dart';",
      ].join("\n"),
    });
    assert.deepEqual(guard(dart, "imports").findings, [
      "lib/features/orders/orders.dart:3 — imports package:shop/features/billing/src/rates.dart, inside module billing; import it through lib/features/billing/billing.dart",
      "lib/features/orders/orders.dart:4 — imports ../billing/src/rates.dart, inside module billing; import it through lib/features/billing/billing.dart",
    ]);
  } finally {
    rmSync(go, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    rmSync(dart, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

const FENCE = (paths, extra = "") => `## T07 — Invoices\n\n- Builder: grok-4.7 · Effort: high · Fast: no\n- Layers: backend\n${extra}${paths === null ? "" : `- Paths: ${paths}\n`}\n### Done when\n\n- D1. Tests pass.\n\n### Do NOT\n\n- Run git.\n`;

function branch(dir, fence) {
  put(dir, { "docs/fences/T07.md": fence, "src/modules/orders/old.ts": "export {};\n" });
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "base"]);
  // The base the guard compares with, without a fetch.
  git(dir, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  git(dir, ["switch", "-q", "-c", "task/T07"]);
}

test("guards-structure.test.mjs (e) guard:scope: the branch and the working tree change only the fence's paths", () => {
  const dir = project();
  try {
    branch(dir, FENCE("`src/modules/billing/**` · `package.json`"));
    put(dir, {
      "src/modules/billing/a.ts": "export const a = 1;\n",
      "package.json": "{ \"name\": \"shop\" }\n",
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "docs/reports/T07.md": "## Attempt 1\n",
      "docs/reviews/T07-a1.md": "VERDICT: FAIL\n",
      "src/modules/orders/b.ts": "export const b = 2;\n",
    });
    writeFileSync(path.join(dir, "docs", "PHASES.md"), `${readFileSync(path.join(dir, "docs", "PHASES.md"), "utf8")}\n`);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "T07 a1: builder"]);
    put(dir, { "src/modules/billing/c.ts": "export const c = 3;\n", "README.md": "# Shop\n" });
    assert.deepEqual(guard(dir, "scope"), { status: "N/A", findings: [], note: "no task in this run" });
    const result = guard(dir, "scope", { TASK: "T07" });
    assert.deepEqual(result, {
      status: "FAIL",
      findings: ["README.md — outside the Paths of docs/fences/T07.md", "src/modules/orders/b.ts — outside the Paths of docs/fences/T07.md"],
      note: "7 changed path(s), 2 Paths entries in docs/fences/T07.md",
    });
    rmSync(path.join(dir, "README.md"));
    git(dir, ["rm", "-q", "src/modules/orders/b.ts"]);
    git(dir, ["commit", "-q", "-m", "T07 a2: builder"]);
    assert.deepEqual(guard(dir, "scope", { TASK: "T07" }), { status: "PASS", findings: [], note: "5 changed path(s), 2 Paths entries in docs/fences/T07.md" });
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("guards-structure.test.mjs (f) guard:scope: a lockfile needs its manifest, a fence without Paths is N/A, a method fix keeps to method files", () => {
  const dir = project();
  try {
    branch(dir, FENCE("`src/modules/billing/**`"));
    put(dir, { "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" });
    assert.deepEqual(guard(dir, "scope", { TASK: "T07" }).findings, ["pnpm-lock.yaml — outside the Paths of docs/fences/T07.md"]);
    put(dir, { "docs/fences/T07.md": FENCE(null) });
    assert.deepEqual(guard(dir, "scope", { TASK: "T07" }), { status: "N/A", findings: [], note: "docs/fences/T07.md has no - Paths: line" });
    rmSync(path.join(dir, "pnpm-lock.yaml"));
    put(dir, {
      "docs/fences/T07.md": FENCE("`scripts/devos/verdict.mjs` · `docs/method/AUTOMATION.md`", "- Surface: method — scripts/devos/verdict.mjs\n"),
      "scripts/devos/verdict.mjs": "// fixed\n",
      "src/modules/orders/old.ts": "export const changed = true;\n",
    });
    assert.deepEqual(guard(dir, "scope", { TASK: "T07" }), { status: "PASS", findings: [], note: "1 changed path(s), 2 Paths entries in docs/fences/T07.md" });
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("guards-structure.test.mjs (g) every stack has a module convention inside its own folder", async () => {
  const { loadCatalogue } = await import("../lib/catalogue.mjs");
  for (const stack of loadCatalogue().stacks) {
    const modules = stack.scaffold.modules;
    assert.equal(modules.dir.includes("<name>"), true, stack.id);
    assert.equal(modules.public.length > 0 && modules.public.every((entry) => entry === modules.dir || entry.startsWith(`${modules.dir}/`)), true, stack.id);
  }
});

test("guards-structure.test.mjs (h) guard:scope reads the branch's paths as they are: a move out of the Paths is outside them (PR-72)", () => {
  const dir = project();
  try {
    branch(dir, FENCE("`src/modules/billing/**`"));
    mkdirSync(path.join(dir, "src", "modules", "billing"), { recursive: true });
    git(dir, ["mv", "src/modules/orders/old.ts", "src/modules/billing/old.ts"]);
    // git quotes a name with an accent unless it is read with -z; read as it is, it is inside the Paths.
    put(dir, { "src/modules/billing/résumé.ts": "export const r = 1;\n" });
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "T07 a1: builder"]);
    assert.deepEqual(guard(dir, "scope", { TASK: "T07" }), {
      status: "FAIL",
      findings: ["src/modules/orders/old.ts — outside the Paths of docs/fences/T07.md"],
      note: "3 changed path(s), 1 Paths entry in docs/fences/T07.md",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("guards-structure.test.mjs (j) guard:scope: a task never deletes the README its base has, even when its Paths allow it (PR-77)", () => {
  const dir = project();
  try {
    put(dir, { "README.md": "# Shop\n\n## Features\n\n- [ ] Invoices\n" });
    branch(dir, FENCE("`*` · `src/**`"));
    rmSync(path.join(dir, "README.md"));
    assert.deepEqual(guard(dir, "scope", { TASK: "T07" }), {
      status: "FAIL",
      findings: ["README.md — deleted; the product README is never deleted (PR-77)"],
      note: "1 changed path(s), 2 Paths entries in docs/fences/T07.md",
    });
    put(dir, { "README.md": "# Shop\n\n## Features\n\n- [x] Invoices\n" });
    assert.deepEqual(guard(dir, "scope", { TASK: "T07" }), {
      status: "PASS",
      findings: [],
      note: "1 changed path(s), 2 Paths entries in docs/fences/T07.md",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("guards-structure.test.mjs (k) guard:scope keeps what the branch changed under an earlier fence version, and only that (PR-119)", () => {
  const dir = project();
  const head = () => git(dir, ["rev-parse", "HEAD"]).trim();
  // The trusted head: publish's DEVOS_SCOPE_TRUSTED, or the work job's REMOTE_HEAD; never one this run's builder made.
  const scope = (trusted, name = "DEVOS_SCOPE_TRUSTED") => guard(dir, "scope", { TASK: "T07", DEVOS_SCOPE_TRUSTED: "", REMOTE_HEAD: "", [name]: trusted });
  try {
    branch(dir, FENCE("`src/modules/billing/**` · `src/modules/orders/**` · `docs/notes.md`"));
    // Attempt 1 changes three files the fence allows.
    put(dir, { "src/modules/billing/a.ts": "export const a = 1;\n", "src/modules/orders/old.ts": "export const old = 1;\n", "docs/notes.md": "# Notes\n" });
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "T07 a1: builder"]);
    // The review reissues the fence with narrower Paths, as learn-coptic's T06 v3 did.
    put(dir, { "docs/fences/T07.md": FENCE("`src/modules/billing/**`", "- Fence version: 2\n"), "docs/reviews/T07-a1.md": "VERDICT: FAIL\n" });
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "T07 a1: review — FAIL"]);
    const v2 = head();
    // Attempt 2 edits a kept file again, and adds one under a glob only the earlier version had: that one is outside.
    put(dir, { "src/modules/orders/old.ts": "export const old = 2;\n", "src/modules/orders/new.ts": "export const n = 1;\n" });
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "T07 a2: builder"]);
    const kept = "4 changed path(s), 1 Paths entry in docs/fences/T07.md; kept from an earlier version of the fence (PR-119): docs/notes.md, src/modules/orders/old.ts";
    assert.deepEqual(scope(v2), { status: "FAIL", findings: ["src/modules/orders/new.ts — outside the Paths of docs/fences/T07.md"], note: kept });
    assert.deepEqual(scope(v2, "REMOTE_HEAD"), scope(v2));
    // With no trusted head (the local loop), nothing is kept: as before PR-119.
    assert.deepEqual(scope("").findings, ["docs/notes.md", "src/modules/orders/new.ts", "src/modules/orders/old.ts"].map((f) => `${f} — outside the Paths of docs/fences/T07.md`));
    // A version planted past the trusted head, even one a later commit undoes, keeps nothing (publish refuses it too).
    put(dir, { "docs/fences/T07.md": FENCE("`**`", "- Fence version: 9\n"), "src/backdoor.ts": "x\n" });
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "planted"]);
    git(dir, ["checkout", "HEAD~1", "--", "docs/fences/T07.md"]);
    git(dir, ["commit", "-q", "-am", "undone"]);
    assert.deepEqual(scope(v2).findings, ["src/backdoor.ts", "src/modules/orders/new.ts"].map((f) => `${f} — outside the Paths of docs/fences/T07.md`));
    git(dir, ["reset", "-q", "--hard", "HEAD~2"]);
    // A second reissue keeps what the first kept: new.ts was never allowed, so it stays outside.
    put(dir, { "docs/fences/T07.md": FENCE("`src/modules/billing/a.ts`", "- Fence version: 3\n"), "docs/reviews/T07-a2.md": "VERDICT: FAIL\n" });
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "T07 a2: review — FAIL"]);
    const v3 = head();
    assert.deepEqual(scope(v3).findings, ["src/modules/orders/new.ts — outside the Paths of docs/fences/T07.md"]);
    git(dir, ["rm", "-q", "src/modules/orders/new.ts"]);
    git(dir, ["commit", "-q", "-m", "T07 a3: builder"]);
    assert.deepEqual(scope(v3), {
      status: "PASS",
      findings: [],
      note: "3 changed path(s), 1 Paths entry in docs/fences/T07.md; kept from an earlier version of the fence (PR-119): docs/notes.md, src/modules/orders/old.ts",
    });
    // A file the branch had not changed before the reissue is not kept, even under the earlier version's glob.
    put(dir, { "src/modules/billing/b.ts": "export const b = 1;\n" });
    assert.deepEqual(scope(v3).findings, ["src/modules/billing/b.ts — outside the Paths of docs/fences/T07.md"]);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function setRoots(dir, list) {
  const projectPath = path.join(dir, "devos", "project.json");
  const data = JSON.parse(readFileSync(projectPath, "utf8"));
  data.guards = { ...(data.guards ?? {}), source_roots: list };
  writeFileSync(projectPath, `${JSON.stringify(data, null, 2)}\n`);
  const written = spawnSync(process.execPath, ["scripts/devos/config.mjs", "--write"], { cwd: dir, encoding: "utf8", windowsHide: true });
  assert.equal(written.status, 0, written.stdout + written.stderr);
}

test("guards-structure.test.mjs (i) the code guards read guards.source_roots, and a root outside the repository fails (PR-73)", () => {
  const dir = project();
  try {
    put(dir, {
      "src/ok.ts": "export const ok = 1;\n",
      "app/x/page.tsx": "export default function Page() {\n  return <form><input defaultValue=\"owner@example.com\" /></form>;\n}\n",
      "app/item/page.tsx": "export default function Item() {\n  return null;\n}\n",
    });
    for (const name of ["literals", "boundary", "naming"]) {
      const quiet = guard(dir, name);
      assert.equal(quiet.findings.some((finding) => finding.includes("app/x") || finding.includes("app/item")), false, `${name}: ${JSON.stringify(quiet)}`);
    }
    setRoots(dir, ["src", "app"]);
    const literals = guard(dir, "literals");
    assert.equal(literals.status, "FAIL", JSON.stringify(literals));
    assert.equal(literals.findings.some((finding) => finding.startsWith("app/x/page.tsx:") && finding.includes("email literal")), true, JSON.stringify(literals));
    const boundary = guard(dir, "boundary");
    assert.equal(boundary.status, "FAIL", JSON.stringify(boundary));
    assert.equal(boundary.findings.some((finding) => finding.startsWith("app/x/page.tsx:") && finding.includes("<form")), true, JSON.stringify(boundary));
    const naming = guard(dir, "naming");
    assert.equal(naming.status, "FAIL", JSON.stringify(naming));
    assert.equal(naming.findings.includes('app/item — bare route segment "item"'), true, JSON.stringify(naming));
    setRoots(dir, ["../x"]);
    const bad = guard(dir, "literals");
    assert.equal(bad.status, "FAIL", JSON.stringify(bad));
    assert.deepEqual(bad.findings, ['guard crashed: config: guards.source_roots must list folders of the repository, such as "src"']);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

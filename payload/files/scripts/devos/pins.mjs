#!/usr/bin/env node
// The exact version of each tool the workflows install (PR-93, M3): `tool_versions` in devos.config.json, the engine's
// defaults or a project's own in devos/project.json. It prints what the install takes, and fails on anything that is
// not an exact version, so no workflow installs "latest" or a range.
// It reads the devos.config.json at the root its own scripts/ folder is in: a trusted job's copy ($T) reads main's.
// E86 (PR-106): an agent tool's npm package is in its devos/agents/<id>.json (tools.mjs); Cursor's package is checked
// by its SHA-256 (install.kind checked-package).
// PR-112: the package managers a project may use install from their pins too (package-manager.mjs setup): pnpm, yarn
// (Yarn 1), bun, and corepack for Yarn 2 and later; npm is Node's own.
// PR-123: the Supabase CLI too, from npm; the repository variable DEVOS_SUPABASE_CLI_VERSION (PR-33) comes before its pin.
// Usage: node scripts/devos/pins.mjs <an npm tool: claude, codex, gemini, firebase, vercel, supabase, pnpm, yarn, bun, corepack> → <package>@<version>
//        node scripts/devos/pins.mjs cursor                                     → <version> <SHA-256 of linux/x64>
//        node scripts/devos/pins.mjs <tool> --config <file>                     → the same, from that file
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tool as agentTool, toolIds } from "./tools.mjs";

/** The npm packages the workflows install: each agent tool installed from npm, and the module and stack tools. */
export const PACKAGES = {
  ...Object.fromEntries(toolIds().filter((id) => agentTool(id).install.kind === "npm").map((id) => [id, agentTool(id).install.package])),
  firebase: "firebase-tools",
  vercel: "vercel",
  supabase: "supabase",
  pnpm: "pnpm",
  yarn: "yarn",
  bun: "bun",
  corepack: "corepack",
};
const CHECKED = toolIds().filter((id) => agentTool(id).install.kind === "checked-package");
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;
const CURSOR = /^\d{4}\.\d{2}\.\d{2}-[0-9a-f]{7,40}$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** What the install of `tool` takes, from a devos.config.json object; throws on a missing or inexact pin. */
export function pin(config, tool, env = {}) {
  const versions = config?.tool_versions ?? {};
  if (CHECKED.includes(tool)) {
    const pinned = versions[tool] ?? {};
    if (!CURSOR.test(String(pinned.version ?? "")) || !SHA256.test(String(pinned.sha256_linux_x64 ?? ""))) {
      throw new Error(`pins: tool_versions.${tool} needs a version (YYYY.MM.DD-<commit>, as Cursor's installer names it) and the SHA-256 of its linux/x64 package (sha256_linux_x64)`);
    }
    return `${pinned.version} ${pinned.sha256_linux_x64}`;
  }
  if (!Object.hasOwn(PACKAGES, tool)) throw new Error(`pins: no tool ${tool}; one of ${[...Object.keys(PACKAGES), ...CHECKED].join(", ")}`);
  const own = tool === "supabase" ? String(env.DEVOS_SUPABASE_CLI_VERSION ?? "").trim() : "";
  if (own && !EXACT.test(own)) {
    throw new Error(`pins: the repository variable DEVOS_SUPABASE_CLI_VERSION must be an exact version such as 1.2.3, not ${JSON.stringify(own)}; change it, or delete it to use the engine's pin`);
  }
  const version = own || String(versions[tool] ?? "");
  if (!EXACT.test(version)) {
    throw new Error(`pins: tool_versions.${tool} must be an exact version such as 1.2.3, not ${version ? JSON.stringify(version) : "missing"} (devos/project.json, then node scripts/devos/config.mjs --write)`);
  }
  return `${PACKAGES[tool]}@${version}`;
}

function main(argv) {
  const [tool] = argv;
  const at = argv.indexOf("--config");
  const file = at >= 0 ? argv[at + 1] : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "devos.config.json");
  try {
    console.log(pin(JSON.parse(readFileSync(file, "utf8")), tool, process.env));
  } catch (error) {
    console.error(error.code === "ENOENT" ? `pins: ${file} does not exist` : error.message);
    process.exit(1);
  }
}

// Run as a script, by any path to it, a linked folder's included.
const self = (() => {
  try {
    return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();
if (self) main(process.argv.slice(2));

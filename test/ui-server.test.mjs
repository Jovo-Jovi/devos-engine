import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { CONTRACT_VERSION } from "../lib/contract.mjs";
import { engineRoot } from "../lib/engine.mjs";
import { readChoices, rememberChoices, savedChoices, startUiServer } from "../lib/ui-server.mjs";
import { cleanup, flow, githubCopy, init, processGone, stage } from "./harness.mjs";

const here = fileURLToPath(import.meta.url);
const CSP = "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'";

function assertSecurity(headers) {
  const get = (name) => (typeof headers.get === "function" ? headers.get(name) : headers[name.toLowerCase()]);
  assert.equal(get("cache-control"), "no-store");
  assert.equal(get("x-content-type-options"), "nosniff");
  assert.equal(get("referrer-policy"), "no-referrer");
  assert.equal(get("content-security-policy"), CSP);
  assert.equal(get("access-control-allow-origin") ?? null, null);
}

function httpCall({ port, method, path: requestPath, headers, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path: requestPath, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

function planFrom(staged) {
  const result = init(staged, flow());
  if (result.status !== 0) throw new Error(`terminal init failed ${result.status}`);
  const answers = JSON.parse(readFileSync(path.join(staged.project, "devos", "answers.json"), "utf8"));
  const agents = JSON.parse(readFileSync(path.join(staged.project, "devos", "project.json"), "utf8")).agents;
  return {
    accepted: true,
    contract_version: CONTRACT_VERSION,
    link: false,
    agents,
    blueprint: answers.blueprint_agent,
    project: { type: answers.type, stack: answers.stack, modules: answers.modules, scope: answers.scope },
    fields: {
      name: answers.name,
      brief: answers.brief,
      users: answers.users,
      languages: answers.languages,
      visibility: answers.visibility,
    },
    attachments: [],
  };
}

async function readEvents(port, token, onAsk) {
  const response = await fetch(`http://127.0.0.1:${port}/api/events`, {
    headers: { "X-DEVOS-Token": token },
    signal: AbortSignal.timeout(120000),
  });
  assertSecurity(response.headers);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const seen = [];
  while (seen.every((event) => event.type !== "done")) {
    const { value, done } = await reader.read();
    if (value) buf += decoder.decode(value, { stream: !done });
    if (done && buf !== "") buf += "\n\n";
    const parts = buf.split("\n\n");
    buf = done ? "" : parts.pop();
    for (const part of parts) {
      const line = part.split("\n").find((item) => item.startsWith("data: "));
      if (!line) continue;
      const event = JSON.parse(line.slice("data: ".length));
      seen.push(event);
      if (event.type === "ask" && onAsk) {
        const stop = await onAsk(event);
        if (stop === "stop") {
          await reader.cancel();
          return seen;
        }
      }
      if (event.type === "done") {
        await reader.cancel();
        return seen;
      }
    }
    if (done) break;
  }
  throw new Error(`events ended early: ${seen.map((event) => event.type || event.kind || event.step).join(",")}`);
}

async function workerL() {
  const terminal = stage();
  const planned = stage();
  Object.assign(process.env, planned.env);
  const captured = [];
  const stdout = process.stdout.write.bind(process.stdout);
  const stderr = process.stderr.write.bind(process.stderr);
  process.stdout.write = (chunk, encoding, callback) => {
    captured.push(String(chunk));
    return stdout(chunk, encoding, callback);
  };
  process.stderr.write = (chunk, encoding, callback) => {
    captured.push(String(chunk));
    return stderr(chunk, encoding, callback);
  };
  let server;
  try {
    const plan = planFrom(terminal);
    server = await startUiServer({ folder: planned.project, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const posted = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify(plan) });
    if (posted.status !== 200) throw new Error("plan was not accepted");
    const started = await fetch(`${origin}/api/start`, { method: "POST", headers });
    if (started.status !== 202) throw new Error("start was not accepted");
    const events = await readEvents(server.port, server.token, async (event) => {
      let value = "";
      if (event.kind === "approve") value = "approve";
      else if (event.kind === "key") value = `kv-${event.name}-123`;
      else if (event.kind === "create") value = "yes";
      else return;
      const answer = await fetch(`${origin}/api/answer`, {
        method: "POST",
        headers,
        body: JSON.stringify({ kind: event.kind, value }),
      });
      value = "";
      if (answer.status !== 204) throw new Error(`${event.kind} was not accepted`);
    });
    const done = events.find((event) => event.type === "done");
    if (!done || done.code !== 0) throw new Error(`run did not finish ${done ? done.code : "none"}`);
    if (!events.some((event) => event.type === "ask" && event.kind === "approve")) throw new Error("approve was not asked");
    if (JSON.stringify(events).includes("kv-") || captured.join("").includes("kv-")) throw new Error("a key value was written");
    const lengths = readFileSync(planned.env.DEVOS_GH_LOG, "utf8")
      .split("\n")
      .filter((line) => line.startsWith("secret-stdin "))
      .map((line) => Number(line.slice("secret-stdin ".length)));
    const expected = events
      .filter((event) => event.type === "ask" && event.kind === "key")
      .map((event) => Buffer.byteLength(`kv-${event.name}-123`));
    if (expected.length === 0 || lengths.length !== expected.length || lengths.some((length, index) => length !== expected[index])) {
      throw new Error("secret length mismatch");
    }
  } finally {
    process.stdout.write = stdout;
    process.stderr.write = stderr;
    if (server) await server.close();
    cleanup(terminal.parent);
    cleanup(planned.parent);
  }
}

async function workerN() {
  const staged = stage();
  Object.assign(process.env, staged.env);
  const folder = path.join(staged.parent, "ui");
  let server;
  try {
    const plan = planFrom(staged);
    server = await startUiServer({ folder, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const posted = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify(plan) });
    if (posted.status !== 200) throw new Error("plan was not accepted");
    const started = await fetch(`${origin}/api/start`, { method: "POST", headers });
    if (started.status !== 202) throw new Error("start was not accepted");
    let status = 0;
    await readEvents(server.port, server.token, async (event) => {
      if (event.kind !== "approve" || status !== 0) return;
      const answer = await fetch(`${origin}/api/answer`, {
        method: "POST",
        headers,
        body: JSON.stringify({ kind: "create", value: "yes" }),
      });
      status = answer.status;
      return "stop";
    });
    if (status !== 409) throw new Error("create was not refused");
  } finally {
    if (server) await server.close();
    cleanup(staged.parent);
  }
}

async function workerM() {
  const terminal = stage();
  const planned = stage({ mode: "hang" });
  Object.assign(process.env, planned.env);
  let server;
  try {
    const plan = planFrom(terminal);
    server = await startUiServer({ folder: planned.project, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const posted = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify(plan) });
    if (posted.status !== 200) throw new Error("plan was not accepted");
    const started = await fetch(`${origin}/api/start`, { method: "POST", headers });
    if (started.status !== 202) throw new Error("start was not accepted");
    const pidFile = path.join(planned.parent, "model.pid");
    const startedAt = Date.now();
    let pid = 0;
    while (Date.now() - startedAt < 30000) {
      try {
        pid = Number(readFileSync(pidFile, "utf8"));
        if (pid > 0) break;
      } catch {
        /* the model has not written its pid yet */
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!pid) throw new Error("the model did not start");
    const mark = Date.now();
    const stopped = await fetch(`${origin}/api/stop`, { method: "POST", headers });
    if (stopped.status !== 204) throw new Error("stop was not accepted");
    const events = await readEvents(server.port, server.token);
    const done = events.find((event) => event.type === "done");
    if (!done || done.code !== 130) throw new Error("stop did not finish");
    if (!(await processGone(pid, 5000))) throw new Error("the model was still running");
    if (Date.now() - mark > 5000) throw new Error("stop took longer than 5s");
  } finally {
    if (server) await server.close();
    cleanup(terminal.parent);
    cleanup(planned.parent);
  }
}

function treeHas(dir, marker) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (treeHas(abs, marker)) return true;
    } else {
      try {
        if (readFileSync(abs).includes(marker)) return true;
      } catch {
        /* an unreadable file holds no answer */
      }
    }
  }
  return false;
}

async function workerO() {
  const terminal = stage();
  const planned = stage({ mode: "omit-questions" });
  Object.assign(process.env, planned.env);
  let server;
  try {
    const plan = planFrom(terminal);
    const note = Buffer.from("A note.\n").toString("base64");
    const body = { ...plan, attachments: [{ name: "notes.md", base64: note }] };
    server = await startUiServer({ folder: planned.project, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const early = await fetch(`${origin}/api/stop`, { method: "POST", headers });
    if (early.status !== 409 || (await early.json()).error !== "state") throw new Error("an idle stop was accepted");
    const empty = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: "null" });
    const emptyBody = await empty.json();
    if (empty.status !== 400 || !emptyBody.errors?.includes("The plan is not a JSON object.")) throw new Error("null was accepted");
    const state = await fetch(`${origin}/api/state`, { headers: { "X-DEVOS-Token": server.token } });
    if (state.status !== 200) throw new Error("the server stopped");
    await state.arrayBuffer();
    const oversized = await fetch(`${origin}/api/plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: Buffer.alloc(24 * 1024 * 1024 + 1),
    });
    if (oversized.status !== 401) throw new Error("an unsigned body was not refused");
    await oversized.arrayBuffer();
    const posted = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify(body) });
    if (posted.status !== 200) throw new Error("plan was not accepted");
    await posted.arrayBuffer();
    const started = await fetch(`${origin}/api/start`, { method: "POST", headers });
    if (started.status !== 202) throw new Error("start was not accepted");
    const events = await readEvents(server.port, server.token, async (event) => {
      if (event.kind !== "approve") return;
      const stopped = await fetch(`${origin}/api/stop`, { method: "POST", headers });
      if (stopped.status !== 204) throw new Error("stop was not accepted");
    });
    const done = events.find((event) => event.type === "done");
    if (!done || done.code !== 130) throw new Error("stop did not finish");
    const again = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify(body) });
    if (again.status !== 200) throw new Error("the next plan was not accepted");
    await again.arrayBuffer();
    const replayControl = new AbortController();
    const replayTimer = setTimeout(() => replayControl.abort(), 1000);
    let text = "";
    try {
      const replay = await fetch(`${origin}/api/events`, {
        headers: { "X-DEVOS-Token": server.token },
        signal: replayControl.signal,
      });
      const reader = replay.body.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        text += Buffer.from(value).toString("utf8");
      }
    } catch (error) {
      if (!error || error.name !== "AbortError") throw error;
    }
    clearTimeout(replayTimer);
    if (text.includes("data:")) throw new Error("events were replayed");
    const late = await fetch(`${origin}/api/stop`, { method: "POST", headers });
    if (late.status !== 409) throw new Error("a second idle stop was accepted");
  } finally {
    if (server) await server.close();
    cleanup(terminal.parent);
    cleanup(planned.parent);
  }
}

async function workerP() {
  const scan = mkdtempSync(path.join(tmpdir(), "devos-scan-"));
  process.env.TMPDIR = scan;
  process.env.TEMP = scan;
  process.env.TMP = scan;
  const terminal = stage();
  const planned = stage();
  Object.assign(process.env, planned.env);
  process.env.TMPDIR = scan;
  process.env.TEMP = scan;
  process.env.TMP = scan;
  const marker = `fv-${randomBytes(8).toString("hex")}`;
  const json = `{"type":"service_account","private_key":"${marker}"}`;
  const encoded = Buffer.from(json).toString("base64");
  const captured = [];
  const stdout = process.stdout.write.bind(process.stdout);
  const stderr = process.stderr.write.bind(process.stderr);
  process.stdout.write = (chunk, encoding, callback) => {
    captured.push(String(chunk));
    return stdout(chunk, encoding, callback);
  };
  process.stderr.write = (chunk, encoding, callback) => {
    captured.push(String(chunk));
    return stderr(chunk, encoding, callback);
  };
  let server;
  try {
    const plan = planFrom(terminal);
    plan.project.modules = { ...plan.project.modules, database: "firebase" };
    server = await startUiServer({ folder: planned.project, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const posted = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify(plan) });
    if (posted.status !== 200) throw new Error("plan was not accepted");
    await posted.arrayBuffer();
    const started = await fetch(`${origin}/api/start`, { method: "POST", headers });
    if (started.status !== 202) throw new Error("start was not accepted");
    const events = await readEvents(server.port, server.token, async (event) => {
      let value = "";
      if (event.kind === "approve") value = "approve";
      else if (event.kind === "key" && event.name === "FIREBASE_PROJECT_ID") value = "";
      else if (event.kind === "key" && event.name === "FIREBASE_DEPLOY_SERVICE_ACCOUNT") value = encoded;
      else if (event.kind === "key") value = "";
      else if (event.kind === "create") {
        if (treeHas(scan, marker) || treeHas(planned.project, marker) || treeHas(planned.parent, marker)) {
          throw new Error("a key was written");
        }
        value = "yes";
      } else return;
      const answer = await fetch(`${origin}/api/answer`, {
        method: "POST",
        headers,
        body: JSON.stringify({ kind: event.kind, value }),
      });
      value = "";
      if (answer.status !== 204) throw new Error(`${event.kind} was not accepted`);
    });
    const done = events.find((event) => event.type === "done");
    if (!done || done.code !== 0) throw new Error(`run did not finish ${done ? done.code : "none"}`);
    if (JSON.stringify(events).includes(marker) || captured.join("").includes(marker)) throw new Error("a key value was written");
    const lengths = readFileSync(planned.env.DEVOS_GH_LOG, "utf8")
      .split("\n")
      .filter((line) => line.startsWith("secret-stdin "))
      .map((line) => Number(line.slice("secret-stdin ".length)));
    const size = Buffer.byteLength(json);
    if (!lengths.includes(size)) throw new Error("secret length mismatch");
  } finally {
    process.stdout.write = stdout;
    process.stderr.write = stderr;
    if (server) await server.close();
    cleanup(terminal.parent);
    cleanup(planned.parent);
    cleanup(scan);
  }
}

async function workerQ() {
  const terminal = stage();
  const planned = stage();
  Object.assign(process.env, planned.env);
  let server;
  try {
    const plan = planFrom(terminal);
    plan.project.modules = { ...plan.project.modules, database: "firebase" };
    server = await startUiServer({ folder: planned.project, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const posted = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify(plan) });
    if (posted.status !== 200) throw new Error("plan was not accepted");
    await posted.arrayBuffer();
    const started = await fetch(`${origin}/api/start`, { method: "POST", headers });
    if (started.status !== 202) throw new Error("start was not accepted");
    const rounds = [];
    let firstKey = true;
    const answer = async (kind, value) => {
      const response = await fetch(`${origin}/api/answer`, {
        method: "POST",
        headers,
        body: JSON.stringify({ kind, value }),
      });
      const errors = response.status === 204 ? [] : (await response.json()).errors;
      return { status: response.status, errors };
    };
    const events = await readEvents(server.port, server.token, async (event) => {
      if (event.kind === "approve") {
        rounds.push(event.round);
        if (event.round === 1) {
          const blank = await answer("approve", "  \n ");
          if (blank.status !== 400 || !blank.errors?.includes("Type approve, or describe the changes.")) throw new Error("a blank approve was accepted");
          const change = await answer("approve", "split phase 2\n\ninto two");
          if (change.status !== 204) throw new Error("the change was not accepted");
        } else {
          const approved = await answer("approve", "approve");
          if (approved.status !== 204) throw new Error("approve was not accepted");
        }
      } else if (event.kind === "key") {
        if (firstKey) {
          firstKey = false;
          const broken = await answer("key", "kv-a\nkv-b");
          if (broken.status !== 400 || !broken.errors?.includes("An answer must be one line.")) throw new Error("a two-line key was accepted");
        }
        const skipped = await answer("key", "");
        if (skipped.status !== 204) throw new Error("a skipped key was not accepted");
      } else if (event.kind === "create") {
        const maybe = await answer("create", "maybe");
        if (maybe.status !== 400 || !maybe.errors?.includes("Answer yes or no.")) throw new Error("maybe was accepted");
        const declined = await answer("create", "no");
        if (declined.status !== 204) throw new Error("no was not accepted");
      }
    });
    if (rounds.length !== 2 || rounds[0] !== 1 || rounds[1] !== 2) throw new Error("the approve rounds were wrong");
    const done = events.find((event) => event.type === "done");
    if (!done || done.code !== 0) throw new Error("run did not finish");
    if (!events.some((event) => event.type === "log" && String(event.text).includes("nothing was created"))) throw new Error("the stop line was missing");
    const mark = Date.now();
    const replay = await fetch(`${origin}/api/events`, { headers: { "X-DEVOS-Token": server.token } });
    const reader = replay.body.getReader();
    let text = "";
    while (true) {
      const next = await reader.read();
      if (next.value) text += Buffer.from(next.value).toString("utf8");
      if (next.done) break;
    }
    if (Date.now() - mark > 2000) throw new Error("the replay did not end");
    if (!text.includes("data:")) throw new Error("the replay was empty");
    const state = await fetch(`${origin}/api/state`, { headers: { "X-DEVOS-Token": server.token } });
    const body = await state.json();
    if (state.status !== 200 || body.run !== "finished") throw new Error("the run was not finished");
  } finally {
    if (server) await server.close();
    cleanup(terminal.parent);
    cleanup(planned.parent);
  }
}

async function workerS() {
  const terminal = stage();
  const planned = stage();
  Object.assign(process.env, planned.env);
  let server;
  try {
    const plan = planFrom(terminal);
    server = await startUiServer({ folder: null, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const state = await fetch(`${origin}/api/state`, { headers: { "X-DEVOS-Token": server.token } });
    const body = await state.json();
    if (state.status !== 200 || body.folder !== null || body.choose !== true) throw new Error("choose mode was not announced");
    if (body.choices !== null) throw new Error("a fresh home offered remembered choices");
    if (typeof body.suggest !== "string" || !path.isAbsolute(body.suggest) || path.basename(body.suggest) !== "devos-projects") {
      throw new Error("suggest was wrong");
    }
    const refusals = [
      [plan, "Choose a folder for the project."],
      [{ ...plan, folder: "relative/app" }, "The project folder must be a full path."],
      [{ ...plan, folder: path.join(engineRoot(), "inside-app") }, "The project folder cannot be inside the engine's folder."],
      [{ ...plan, folder: terminal.project }, "That folder already has files. Choose a new folder."],
    ];
    for (const [payload, sentence] of refusals) {
      const response = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify(payload) });
      const json = await response.json();
      if (response.status !== 400 || !json.errors?.includes(sentence)) throw new Error(`expected ${sentence}`);
    }
    const still = await fetch(`${origin}/api/state`, { headers: { "X-DEVOS-Token": server.token } });
    const stillBody = await still.json();
    if (stillBody.folder !== null) throw new Error("a refused plan chose a folder");
    const chosen = path.resolve(planned.parent, "chosen", "my-app");
    const posted = await fetch(`${origin}/api/plan`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...plan, folder: chosen }),
    });
    if (posted.status !== 200) throw new Error(`the chosen folder was not accepted ${posted.status}`);
    await posted.arrayBuffer();
    const next = await fetch(`${origin}/api/state`, { headers: { "X-DEVOS-Token": server.token } });
    const nextBody = await next.json();
    if (next.status !== 200 || nextBody.folder !== chosen) throw new Error("the folder was not kept");
    // The accepted plan's choices are offered to the next start, without the project's own text.
    const offered = nextBody.choices;
    if (offered?.project?.type !== plan.project.type || offered?.parent !== path.dirname(chosen) || JSON.stringify(offered).includes(plan.fields.brief)) {
      throw new Error(`choices ${JSON.stringify(offered)}`);
    }
    const started = await fetch(`${origin}/api/start`, { method: "POST", headers });
    if (started.status !== 202) throw new Error("start was not accepted");
    const events = await readEvents(server.port, server.token, async (event) => {
      if (event.kind !== "approve") return;
      if (!existsSync(path.join(chosen, "devos", "project.json"))) throw new Error("project.json was not written");
      const stopped = await fetch(`${origin}/api/stop`, { method: "POST", headers });
      if (stopped.status !== 204) throw new Error("stop was not accepted");
    });
    const done = events.find((event) => event.type === "done");
    if (!done || done.code !== 130) throw new Error("stop did not finish");
  } finally {
    if (server) await server.close();
    cleanup(terminal.parent);
    cleanup(planned.parent);
  }
}

async function workerT() {
  const terminal = stage();
  const planned = stage({ mode: "fail" });
  Object.assign(process.env, planned.env);
  let server;
  try {
    const plan = planFrom(terminal);
    server = await startUiServer({ folder: planned.project, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const early = await fetch(`${origin}/api/continue`, { method: "POST", headers });
    const earlyBody = await early.json();
    if (early.status !== 400 || !earlyBody.errors?.includes("That folder holds no started DEV_OS project.")) {
      throw new Error(`continue before a run was ${early.status} ${JSON.stringify(earlyBody)}`);
    }
    const posted = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify(plan) });
    if (posted.status !== 200) throw new Error(`plan was not accepted ${posted.status}`);
    await posted.arrayBuffer();
    const started = await fetch(`${origin}/api/start`, { method: "POST", headers });
    if (started.status !== 202) throw new Error("start was not accepted");
    const failed = await readEvents(server.port, server.token);
    const failedDone = failed.find((event) => event.type === "done");
    if (!failedDone || failedDone.code === 0) throw new Error(`run did not fail ${failedDone ? failedDone.code : "none"}`);
    if (!failed.some((event) => event.type === "log" && String(event.text).includes("printed nothing"))) {
      throw new Error(`no printed nothing in ${JSON.stringify(failed.filter((event) => event.type === "log").map((event) => event.text))}`);
    }
    const state = await fetch(`${origin}/api/state`, { headers: { "X-DEVOS-Token": server.token } });
    const stateBody = await state.json();
    if (state.status !== 200 || stateBody.started !== true) throw new Error(`started was ${JSON.stringify(stateBody.started)}`);
    process.env.STUB_MODE = "good";
    const continued = await fetch(`${origin}/api/continue`, { method: "POST", headers });
    if (continued.status !== 202) {
      const detail = await continued.text();
      throw new Error(`continue was ${continued.status} ${detail}`);
    }
    const events = await readEvents(server.port, server.token, async (event) => {
      if (event.kind !== "approve") return;
      const stopped = await fetch(`${origin}/api/stop`, { method: "POST", headers });
      if (stopped.status !== 204) throw new Error("stop was not accepted");
    });
    const done = events.find((event) => event.type === "done");
    if (!done || done.code !== 130) throw new Error(`first done was ${done ? done.code : "none"}`);
  } finally {
    if (server) await server.close();
    cleanup(terminal.parent);
    cleanup(planned.parent);
  }
}

async function workerU() {
  const staged = stage();
  Object.assign(process.env, staged.env);
  const home = mkdtempSync(path.join(tmpdir(), "devos-home-"));
  const previousHome = process.env.HOME;
  const previousProfile = process.env.USERPROFILE;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  let server;
  try {
    const projects = path.join(home, "devos-projects");
    const oldApp = path.join(projects, "old-app");
    mkdirSync(path.join(oldApp, "devos"), { recursive: true });
    writeFileSync(path.join(oldApp, "devos", "answers.json"), "{}\n");
    writeFileSync(path.join(oldApp, "devos", "engine.lock.json"), "{}\n");
    const loose = path.join(projects, "loose-folder");
    mkdirSync(loose);
    server = await startUiServer({ folder: null, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const state = await fetch(`${origin}/api/state`, { headers: { "X-DEVOS-Token": server.token } });
    const body = await state.json();
    const expected = [{ name: "old-app", folder: oldApp, approved: false, step: "write the blueprint" }];
    if (state.status !== 200 || JSON.stringify(body.projects) !== JSON.stringify(expected)) {
      throw new Error(`projects ${JSON.stringify(body.projects)} != ${JSON.stringify(expected)}`);
    }
    const refusals = [
      ["relative/app", "The project folder must be a full path."],
      [path.join(engineRoot(), "inside-app"), "The project folder cannot be inside the engine's folder."],
      [loose, "That folder holds no started DEV_OS project."],
    ];
    for (const [folder, sentence] of refusals) {
      const response = await fetch(`${origin}/api/continue`, {
        method: "POST",
        headers,
        body: JSON.stringify({ folder }),
      });
      const json = await response.json();
      if (response.status !== 400 || !json.errors?.includes(sentence)) {
        throw new Error(`expected ${sentence} got ${response.status} ${JSON.stringify(json)}`);
      }
    }
  } finally {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    if (previousProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = previousProfile;
    if (server) await server.close();
    cleanup(staged.parent);
    cleanup(home);
  }
}

async function workerV() {
  const staged = stage({ tools: ["agent"] });
  Object.assign(process.env, staged.env);
  const home = mkdtempSync(path.join(tmpdir(), "devos-home-"));
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  let server;
  let quitCalled = false;
  try {
    const projects = path.join(home, "devos-projects");
    const oldApp = path.join(projects, "old-app");
    mkdirSync(path.join(oldApp, "devos"), { recursive: true });
    writeFileSync(path.join(oldApp, "devos", "answers.json"), `${JSON.stringify({ blueprint_agent: { tool: "agent", model: "x" } })}\n`);
    writeFileSync(path.join(oldApp, "devos", "engine.lock.json"), "{}\n");
    const loose = path.join(projects, "loose-folder");
    mkdirSync(loose);
    server = await startUiServer({ folder: null, port: 0, onQuit: () => { quitCalled = true; } });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const project = async (folder) => {
      const response = await fetch(`${origin}/api/project?folder=${encodeURIComponent(folder)}`, { headers: { "X-DEVOS-Token": server.token } });
      return { status: response.status, body: await response.json() };
    };
    for (const [folder, sentence] of [
      ["relative/app", "The project folder must be a full path."],
      [path.join(engineRoot(), "inside-app"), "The project folder cannot be inside the engine's folder."],
      [loose, "That folder holds no started DEV_OS project."],
    ]) {
      const got = await project(folder);
      if (got.status !== 200 || got.body.ok !== false || !got.body.errors?.includes(sentence)) throw new Error(`project ${folder}: ${JSON.stringify(got)}`);
    }
    const found = await project(oldApp);
    const choices = { name: "", type: "", stack: "", modules: {}, scope: "", languages: [], visibility: "", blueprint: { tool: "agent", model: "x" } };
    const expected = { ok: true, folder: oldApp, name: "old-app", started: true, approved: false, step: "write the blueprint", choices };
    if (found.status !== 200 || JSON.stringify(found.body) !== JSON.stringify(expected)) throw new Error(`project: ${JSON.stringify(found)}`);
    const change = async (blueprint) => {
      const response = await fetch(`${origin}/api/continue`, { method: "POST", headers, body: JSON.stringify({ folder: oldApp, blueprint }) });
      return { status: response.status, body: response.status === 202 ? null : await response.json() };
    };
    const missing = await change({ tool: "codex", model: "gpt-5.5" });
    if (missing.status !== 400 || !missing.body.errors.includes("The blueprint tool is not signed in on this computer.")) throw new Error(`tool: ${JSON.stringify(missing)}`);
    const row = await change({ tool: "cursor", model: "grok-4.7-high - Grok 4.7 High" });
    if (row.status !== 400 || !row.body.errors.includes('The blueprint agent model "grok-4.7-high - Grok 4.7 High" is not a model id. Pick one from the list the tool reports.')) throw new Error(`model: ${JSON.stringify(row)}`);
    const changed = await change({ tool: "cursor", model: "grok-4.7-high" });
    if (changed.status !== 202) throw new Error(`change: ${changed.status}`);
    const saved = JSON.parse(readFileSync(path.join(oldApp, "devos", "answers.json"), "utf8")).blueprint_agent;
    if (JSON.stringify(saved) !== JSON.stringify({ tool: "cursor", model: "grok-4.7-high" })) throw new Error(`saved: ${JSON.stringify(saved)}`);
    await readEvents(server.port, server.token);
    const quit = await fetch(`${origin}/api/quit`, { method: "POST", headers });
    if (quit.status !== 204) throw new Error(`quit: ${quit.status}`);
    for (let i = 0; i < 50 && !quitCalled; i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    if (!quitCalled) throw new Error("onQuit was not called");
    let closed = false;
    try {
      await fetch(`${origin}/api/state`, { headers: { "X-DEVOS-Token": server.token }, signal: AbortSignal.timeout(2000) });
    } catch {
      closed = true;
    }
    if (!closed) throw new Error("the server still answers after quit");
    server = null;
  } finally {
    if (server) await server.close();
    cleanup(staged.parent);
    cleanup(home);
  }
}

async function workerW() {
  const terminal = stage();
  const planned = stage({ tools: ["agent"] });
  Object.assign(process.env, planned.env, { STUB_TOOL_STEPS: "60" });
  let server;
  try {
    const plan = planFrom(terminal);
    plan.blueprint = { tool: "cursor", model: "auto" };
    server = await startUiServer({ folder: planned.project, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const posted = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify(plan) });
    if (posted.status !== 200) throw new Error(`plan ${posted.status} ${await posted.text()}`);
    if ((await fetch(`${origin}/api/start`, { method: "POST", headers })).status !== 202) throw new Error("start was not accepted");
    const live = await readEvents(server.port, server.token, async (event) => {
      if (event.kind !== "approve") return;
      const stopped = await fetch(`${origin}/api/stop`, { method: "POST", headers });
      if (stopped.status !== 204) throw new Error("stop was not accepted");
    });
    const seen = live.filter((event) => event.type === "step" && event.step === "activity");
    if (seen.length !== 60) throw new Error(`live activity ${seen.length}`);
    if (seen[0].text !== "Writing docs/PHASES.md") throw new Error(`first activity ${seen[0].text}`);
    const replay = await readEvents(server.port, server.token);
    const kept = replay.filter((event) => event.type === "step" && event.step === "activity");
    if (kept.length !== 40 || kept.at(-1).text !== "Reading docs/step-60.md") throw new Error(`replayed ${kept.length}`);
  } finally {
    if (server) await server.close();
    cleanup(terminal.parent);
    cleanup(planned.parent);
  }
}

// PR-60: each attachment is sent on its own, so full-quality images fit; a plan names what was sent.
async function workerZ() {
  const terminal = stage();
  const planned = stage();
  Object.assign(process.env, planned.env);
  let server;
  try {
    const plan = planFrom(terminal);
    server = await startUiServer({ folder: planned.project, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const sendFile = (name, body) => fetch(`${origin}/api/file`, {
      method: "POST",
      headers: { Origin: origin, "X-DEVOS-Token": server.token, "X-DEVOS-Name": name, "Content-Type": "application/octet-stream" },
      body,
    });
    const big = await sendFile("ref-hero.png", Buffer.alloc(20 * 1024 * 1024, 7));
    const bigBody = await big.json();
    if (big.status !== 200 || bigBody.size !== 20 * 1024 * 1024) throw new Error(`a 20 MB image was refused: ${big.status}`);
    const pdf = await sendFile("brand-guide.pdf", Buffer.from("%PDF-1.7\n"));
    if (pdf.status !== 200) throw new Error("a PDF was refused");
    await pdf.arrayBuffer();
    const over = await sendFile("ref-wide.webp", Buffer.alloc(20 * 1024 * 1024 + 1, 7));
    const overBody = await over.json();
    if (over.status !== 400 || overBody.errors?.[0] !== "ref-wide.webp is not an attachment this engine accepts (type or size).") throw new Error("an image over 20 MB was taken");
    const svg = await sendFile("logo.svg", Buffer.from("<svg/>"));
    if (svg.status !== 400) throw new Error("an SVG was taken");
    await svg.arrayBuffer();
    const named = await sendFile("../x.png", Buffer.from("x"));
    if (named.status !== 400) throw new Error("a path was taken as a name");
    await named.arrayBuffer();
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const missing = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify({ ...plan, attachments: [{ name: "never-sent.png" }] }) });
    const missingBody = await missing.json();
    if (missing.status !== 400 || !missingBody.errors?.includes("never-sent.png was not uploaded; add it again.")) throw new Error("a file never sent was accepted");
    const posted = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify({ ...plan, attachments: [{ name: "ref-hero.png" }, { name: "brand-guide.pdf" }] }) });
    const postedBody = await posted.json();
    if (posted.status !== 200) throw new Error(`the plan was refused: ${JSON.stringify(postedBody.errors)}`);
    if (!postedBody.summary.includes("Attachments: ref-hero.png, brand-guide.pdf")) throw new Error(`summary: ${postedBody.summary.join(" | ")}`);
  } finally {
    if (server) await server.close();
    cleanup(terminal.parent);
    cleanup(planned.parent);
  }
}

async function workerAb() {
  const staged = stage();
  Object.assign(process.env, staged.env);
  process.env.STUB_REPO = "full";
  const folder = staged.project;
  const files = {
    "package.json": JSON.stringify({ name: "demo-app", scripts: { build: "next build", test: "vitest run" }, dependencies: { next: "15.0.0", react: "19.0.0" }, devDependencies: { typescript: "5.6.0", vitest: "2.0.0" } }, null, 2),
    "app/page.tsx": "export default function Page() {\n  return null;\n}\n",
    "src/lib/contact.ts": "export const mail = \"team@example.com\";\n",
    ".github/workflows/ci.yml": "name: ci\non: push\njobs: {}\n",
    ".gitignore": "node_modules\n.env\n",
    "docs/notes.md": "# Notes\n",
    "CLAUDE.md": "# Our own notes\nUse pnpm.\n",
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), text);
  }
  const git = (args) => spawnSync("git", args, { cwd: folder, encoding: "utf8", windowsHide: true, env: staged.env });
  for (const args of [["init", "-q", "-b", "main"], ["config", "core.autocrlf", "false"], ["add", "-A"], ["commit", "-q", "-m", "the project"], ["remote", "add", "origin", "https://github.com/devtest/demo-app.git"]]) {
    const result = git(args);
    if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  }
  githubCopy(folder, "devtest/demo-app", staged.env);
  let server;
  try {
    server = await startUiServer({ folder: null, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const post = async (route, body) => {
      const response = await fetch(`${origin}${route}`, { method: "POST", headers, body: JSON.stringify(body) });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    };
    // E79 (PR-99): a tool given without its model is refused; DEV_OS picks none.
    for (const agent of ["vim", "claude"]) {
      const refused = await post("/api/adopt/start", { folder, agent });
      if (refused.status !== 400 || refused.body?.errors?.[0] !== "The AI tool must be claude, cursor, codex or gemini, then :model.") {
        throw new Error(`bad agent ${agent}: ${refused.status} ${JSON.stringify(refused.body)}`);
      }
    }
    const loose = await post("/api/adopt/start", { folder, effort: "high" });
    if (loose.status !== 400 || loose.body?.errors?.[0] !== "An effort is low, medium, high, xhigh or max, and goes with the AI tool and its model.") {
      throw new Error(`effort alone: ${loose.status} ${JSON.stringify(loose.body)}`);
    }
    // E81: a try again from the kept brief is install: true, and nothing else.
    const odd = await post("/api/adopt/start", { folder, install: "yes" });
    if (odd.status !== 400 || odd.body?.errors?.[0] !== "install is true or false.") throw new Error(`install: ${odd.status} ${JSON.stringify(odd.body)}`);
    // E88 (PR-111): the plan is request-only or open; given, the run does not ask it.
    const plan = await post("/api/adopt/start", { folder, plan: "all" });
    if (plan.status !== 400 || plan.body?.errors?.[0] !== "The plan is request-only or open.") throw new Error(`plan: ${plan.status} ${JSON.stringify(plan.body)}`);
    const started = await post("/api/adopt/start", { folder, plan: "request-only" });
    if (started.status !== 202) throw new Error(`start: ${started.status} ${JSON.stringify(started.body)}`);
    const state = await fetch(`${origin}/api/state`, { headers: { "X-DEVOS-Token": server.token } });
    const stateBody = await state.json();
    if (state.status !== 200 || stateBody.runKind !== "adopt") throw new Error(`runKind: ${JSON.stringify(stateBody.runKind)}`);
    // E79 (PR-99): the page asks the adoption agent's tool and model, then its effort, with neither chosen; then the brief.
    let asked = false;
    const picks = [];
    const events = await readEvents(server.port, server.token, async (event) => {
      if (event.kind !== "line" || asked) return;
      if (picks.length < 2) {
        picks.push(event);
        if (Object.hasOwn(event, "default")) throw new Error(`a default was chosen: ${JSON.stringify(event)}`);
        const sent = await post("/api/answer", { kind: "line", value: picks.length === 1 ? "claude claude-opus-5-5" : "high" });
        if (sent.status !== 204) throw new Error(`pick: ${sent.status} ${JSON.stringify(sent.body)}`);
        return;
      }
      asked = true;
      const two = await post("/api/answer", { kind: "line", value: "yes\nno" });
      if (two.status !== 400 || two.body?.errors?.[0] !== "An answer must be one line.") {
        throw new Error(`two lines: ${two.status} ${JSON.stringify(two.body)}`);
      }
      const empty = await post("/api/answer", { kind: "line", value: "" });
      if (empty.status !== 204) throw new Error(`empty line: ${empty.status} ${JSON.stringify(empty.body)}`);
    });
    if (!asked) throw new Error("the brief's line ask did not arrive");
    if (picks[0]?.title !== "Adoption agent — writes the brief and the documents on this computer" || picks[0]?.form !== "choice" || picks[1]?.title !== "Effort of claude · claude-opus-5-5 for the adoption") {
      throw new Error(`picks: ${JSON.stringify(picks.map((pick) => [pick.form, pick.title]))}`);
    }
    const done = events.find((event) => event.type === "done");
    if (!done) throw new Error("done did not arrive");
    if (!events.some((event) => event.type === "log" && String(event.text).includes("devos: stopped; nothing in"))) {
      throw new Error(`stop was not logged: ${events.filter((event) => event.type === "log").map((event) => event.text).join("\n")}`);
    }
  } finally {
    if (server) await server.close();
    cleanup(staged.parent);
  }
}

async function workerAc() {
  const terminal = stage();
  const planned = stage({ tools: ["agent"] });
  Object.assign(process.env, planned.env);
  let server;
  try {
    const plan = planFrom(terminal);
    plan.cycle = "local";
    plan.link = false;
    if (plan.project.modules && Object.hasOwn(plan.project.modules, "hosting")) plan.project.modules.hosting = "none";
    server = await startUiServer({ folder: planned.project, port: 0 });
    const origin = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token };
    const posted = await fetch(`${origin}/api/plan`, { method: "POST", headers, body: JSON.stringify(plan) });
    const postedBody = await posted.json();
    if (posted.status !== 200 || !Array.isArray(postedBody.keys) || postedBody.keys.length !== 0) {
      throw new Error(`plan: ${posted.status} ${JSON.stringify(postedBody)}`);
    }
    const started = await fetch(`${origin}/api/start`, { method: "POST", headers });
    if (started.status !== 202) throw new Error("start was not accepted");
    const asks = [];
    const events = await readEvents(server.port, server.token, async (event) => {
      asks.push(event.kind);
      if (event.kind === "approve") {
        const answer = await fetch(`${origin}/api/answer`, {
          method: "POST",
          headers,
          body: JSON.stringify({ kind: "approve", value: "approve" }),
        });
        if (answer.status !== 204) throw new Error(`approve ${answer.status}`);
        return;
      }
      if (event.kind !== "backup") throw new Error(`unexpected ask ${event.kind}`);
      const maybe = await fetch(`${origin}/api/answer`, {
        method: "POST",
        headers,
        body: JSON.stringify({ kind: "backup", value: "maybe" }),
      });
      const maybeBody = await maybe.json();
      if (maybe.status !== 400 || maybeBody.errors?.[0] !== "Answer yes or no.") {
        throw new Error(`maybe: ${maybe.status} ${JSON.stringify(maybeBody)}`);
      }
      const no = await fetch(`${origin}/api/answer`, {
        method: "POST",
        headers,
        body: JSON.stringify({ kind: "backup", value: "no" }),
      });
      if (no.status !== 204) throw new Error(`no ${no.status}`);
    });
    if (asks.join(",") !== "approve,backup") throw new Error(`asks ${asks.join(",")}`);
    const done = events.find((event) => event.type === "done");
    if (!done || done.code !== 0) throw new Error(`run did not finish ${done ? done.code : "none"}`);
    const log = planned.env.DEVOS_GH_LOG;
    const gh = existsSync(log) ? readFileSync(log, "utf8").trim() : "";
    if (gh !== "") throw new Error(`gh log: ${gh}`);
    const answers = JSON.parse(readFileSync(path.join(planned.project, "devos", "answers.json"), "utf8"));
    if (answers.cycle !== "local") throw new Error(`cycle ${answers.cycle}`);
  } finally {
    if (server) await server.close();
    cleanup(terminal.parent);
    cleanup(planned.parent);
  }
}

const workers = { l: workerL, n: workerN, m: workerM, o: workerO, p: workerP, q: workerQ, s: workerS, t: workerT, u: workerU, v: workerV, w: workerW, z: workerZ, ab: workerAb, ac: workerAc };
const workerName = process.env.DEVOS_UI_WORKER;
if (workers[workerName]) {
  workers[workerName]().then(() => process.exit(0)).catch((error) => {
    console.error(error && error.message ? error.message : "worker failed");
    process.exit(1);
  });
} else {
  test("ui-server.test.mjs (g) state requires the token", async () => {
    const staged = stage();
    const server = await startUiServer({ folder: staged.project, port: 0 });
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const denied = await fetch(`${origin}/api/state`);
      assert.equal(denied.status, 401);
      assert.equal((await denied.json()).error, "token");
      assertSecurity(denied.headers);
      const allowed = await fetch(`${origin}/api/state`, { headers: { "X-DEVOS-Token": server.token } });
      assert.equal(allowed.status, 200);
      assert.equal((await allowed.json()).contractVersion, CONTRACT_VERSION);
      assertSecurity(allowed.headers);
    } finally {
      await server.close();
      cleanup(staged.parent);
    }
  });

  test("ui-server.test.mjs (h) a foreign host is refused", async () => {
    const staged = stage();
    const server = await startUiServer({ folder: staged.project, port: 0 });
    try {
      const response = await httpCall({
        port: server.port,
        method: "GET",
        path: "/api/state",
        headers: { Host: "evil.example", "X-DEVOS-Token": server.token },
      });
      assert.equal(response.status, 403);
      assert.equal(JSON.parse(response.body).error, "host");
      assertSecurity(response.headers);
    } finally {
      await server.close();
      cleanup(staged.parent);
    }
  });

  test("ui-server.test.mjs (i) a foreign origin is refused", async () => {
    const staged = stage();
    const server = await startUiServer({ folder: staged.project, port: 0 });
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/api/plan`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://evil.example",
          "X-DEVOS-Token": server.token,
        },
        body: "{}",
      });
      assert.equal(response.status, 403);
      assert.equal((await response.json()).error, "origin");
      assertSecurity(response.headers);
    } finally {
      await server.close();
      cleanup(staged.parent);
    }
  });

  test("ui-server.test.mjs (j) an oversized body and a path name are refused", async () => {
    const staged = stage();
    const server = await startUiServer({ folder: staged.project, port: 0 });
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const headers = {
        "Content-Type": "application/json",
        Origin: origin,
        "X-DEVOS-Token": server.token,
      };
      const oversized = await fetch(`${origin}/api/plan`, {
        method: "POST",
        headers,
        body: Buffer.alloc(24 * 1024 * 1024 + 1),
      });
      assert.equal(oversized.status, 413);
      assertSecurity(oversized.headers);
      const named = await fetch(`${origin}/api/plan`, {
        method: "POST",
        headers,
        body: JSON.stringify({ attachments: [{ name: "../x", base64: "" }] }),
      });
      assert.equal(named.status, 400);
      assertSecurity(named.headers);
    } finally {
      await server.close();
      cleanup(staged.parent);
    }
  });

  test("ui-server.test.mjs (k) responses carry the security headers", async () => {
    const staged = stage();
    const server = await startUiServer({ folder: staged.project, port: 0 });
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const denied = await fetch(`${origin}/api/state`);
      const allowed = await fetch(`${origin}/api/state`, { headers: { "X-DEVOS-Token": server.token } });
      const foreign = await httpCall({
        port: server.port,
        method: "GET",
        path: "/api/state",
        headers: { Host: "evil.example", "X-DEVOS-Token": server.token },
      });
      const originDenied = await fetch(`${origin}/api/plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://evil.example", "X-DEVOS-Token": server.token },
        body: "{}",
      });
      const named = await fetch(`${origin}/api/plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token },
        body: JSON.stringify({ attachments: [{ name: "../x", base64: "" }] }),
      });
      assertSecurity(denied.headers);
      assertSecurity(allowed.headers);
      assertSecurity(foreign.headers);
      assertSecurity(originDenied.headers);
      assertSecurity(named.headers);
      await denied.arrayBuffer();
      await allowed.arrayBuffer();
      await originDenied.arrayBuffer();
      await named.arrayBuffer();
    } finally {
      await server.close();
      cleanup(staged.parent);
    }
  });

  function runWorker(name) {
    return spawnSync(process.execPath, [here], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 180000,
      env: { ...process.env, DEVOS_UI_WORKER: name },
    });
  }

  test("ui-server.test.mjs (l) a full run uploads keys without echoing them", { timeout: 180000 }, () => {
    const result = runWorker("l");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(`${result.stdout}${result.stderr}`.includes("kv-"), false);
  });

  test("ui-server.test.mjs (m) stop ends a hung model", { timeout: 180000, skip: process.platform === "win32" ? "process signals differ on Windows" : false }, () => {
    const result = runWorker("m");
    assert.equal(result.status, 0, result.stderr);
  });

  test("ui-server.test.mjs (n) an answer for the wrong ask is refused", { timeout: 180000 }, () => {
    const result = runWorker("n");
    assert.equal(result.status, 0, result.stderr);
  });

  test("ui-server.test.mjs (o) a finished run can take another plan", { timeout: 180000 }, () => {
    const result = runWorker("o");
    assert.equal(result.status, 0, result.stderr);
  });

  test("ui-server.test.mjs (p) a file key is not written to disk", { timeout: 180000 }, () => {
    const result = runWorker("p");
    const leaked = `${result.stdout}${result.stderr}`.includes("fv-");
    assert.equal(result.status, 0, leaked ? "a key value was written" : result.stderr);
    assert.equal(leaked, false);
  });

  test("ui-server.test.mjs (q) an answer is one line and a finished stream ends", { timeout: 180000 }, () => {
    const result = runWorker("q");
    assert.equal(result.status, 0, result.stderr);
  });

  test("ui-server.test.mjs (s) a plan names the project folder", { timeout: 180000 }, () => {
    const result = runWorker("s");
    assert.equal(result.status, 0, result.stderr);
  });

  test("ui-server.test.mjs (t) a failed run continues from the page", { timeout: 180000 }, () => {
    const result = runWorker("t");
    assert.equal(result.status, 0, result.stderr);
  });

  test("ui-server.test.mjs (u) the page lists started projects and refuses other folders", { timeout: 180000 }, () => {
    const result = runWorker("u");
    assert.equal(result.status, 0, result.stderr);
  });

  test("ui-server.test.mjs (r) state lists the tools before a plan", async () => {
    const staged = stage();
    const server = await startUiServer({ folder: staged.project, port: 0 });
    try {
      const toolFile = JSON.parse(readFileSync(path.join(path.dirname(here), "..", "lib", "data", "tools.json"), "utf8"));
      const response = await fetch(`http://127.0.0.1:${server.port}/api/state`, { headers: { "X-DEVOS-Token": server.token } });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.run, "idle");
      assert.deepEqual(body.tools, toolFile.tools.map((tool) => ({ id: tool.id, label: tool.label, cycle: tool.cycle === true })));
      assert.equal(body.tools.length, 6);
      assert.deepEqual(body.strengths, toolFile.builderStrengths);
      assertSecurity(response.headers);
    } finally {
      await server.close();
      cleanup(staged.parent);
    }
  });

  test("ui-server.test.mjs (v) the page reads where a project resumes, changes its blueprint model, and quits", { timeout: 180000 }, () => {
    const result = runWorker("v");
    assert.equal(result.status, 0, result.stderr);
  });

  test("ui-server.test.mjs (w) the agent's steps stream to the page and the last 40 replay", { timeout: 180000 }, () => {
    const result = runWorker("w");
    assert.equal(result.status, 0, result.stderr);
  });

  test("ui-server.test.mjs (aa) /api/adopt/check needs the token, refuses one folder, and surveys a git project", async () => {
    const staged = stage();
    const folder = staged.project;
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "README.md"), "# Demo\n");
    const git = (args) => spawnSync("git", args, { cwd: folder, encoding: "utf8", windowsHide: true, env: staged.env });
    for (const args of [["init", "-q", "-b", "main"], ["config", "core.autocrlf", "false"], ["add", "-A"], ["commit", "-q", "-m", "the project"], ["remote", "add", "origin", "https://github.com/devtest/demo-app.git"]]) {
      assert.equal(git(args).status, 0, args.join(" "));
    }
    githubCopy(folder, "devtest/demo-app", staged.env);
    const saved = { PATH: process.env.PATH, STUB_REPO: process.env.STUB_REPO, DEVOS_GH_LOG: process.env.DEVOS_GH_LOG };
    process.env.PATH = staged.env.PATH;
    process.env.STUB_REPO = "full";
    process.env.DEVOS_GH_LOG = staged.env.DEVOS_GH_LOG;
    const chooser = await startUiServer({ folder: null, port: 0 });
    const bound = await startUiServer({ folder, port: 0 });
    const call = async (server, body) => {
      const origin = `http://127.0.0.1:${server.port}`;
      const response = await fetch(`${origin}/api/adopt/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin, "X-DEVOS-Token": server.token },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    try {
      const origin = `http://127.0.0.1:${chooser.port}`;
      const denied = await fetch(`${origin}/api/adopt/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ folder }),
      });
      assert.equal(denied.status, 401);
      await denied.json();
      const fixed = await call(bound, { folder });
      assert.deepEqual(fixed, { status: 400, body: { ok: false, errors: ["This page was opened for one folder. Run devos ui without a folder to add DEV_OS to a project."] } });
      const relative = await call(chooser, { folder: "src" });
      assert.deepEqual(relative, { status: 200, body: { ok: false, errors: ["The project folder must be a full path."] } });
      const empty = path.join(staged.parent, "empty");
      mkdirSync(empty);
      const notGit = await call(chooser, { folder: empty });
      assert.equal(notGit.status, 200);
      assert.equal(notGit.body.ok, false);
      assert.equal(String(notGit.body.errors?.[0]).includes("is not a git repository"), true, JSON.stringify(notGit.body));
      const surveyed = await call(chooser, { folder });
      assert.equal(surveyed.status, 200);
      assert.equal(surveyed.body.ok, true);
      assert.equal(Array.isArray(surveyed.body.lines) && surveyed.body.lines.length > 0, true, JSON.stringify(surveyed.body.lines));
      assert.deepEqual([surveyed.body.moves, surveyed.body.stops], [[], []]);
      // E78: a document with DEV_OS's name is a move the page shows, with the survey's own line for it.
      mkdirSync(path.join(folder, "docs"), { recursive: true });
      writeFileSync(path.join(folder, "docs", "GLOSSARY.md"), "# Terms\n");
      for (const args of [["add", "docs/GLOSSARY.md"], ["commit", "-q", "-m", "terms"]]) assert.equal(git(args).status, 0, args.join(" "));
      const moving = await call(chooser, { folder });
      assert.deepEqual([moving.body.moves, moving.body.stops], [[{ from: "docs/GLOSSARY.md", to: "docs/before-adopt/GLOSSARY.md" }], []]);
      assert.equal(moving.body.lines.at(-1), "Ready: yes, once this file is moved aside; devos adopt asks first. Nothing was changed.");
    } finally {
      await chooser.close();
      await bound.close();
      if (saved.PATH === undefined) delete process.env.PATH;
      else process.env.PATH = saved.PATH;
      if (saved.STUB_REPO === undefined) delete process.env.STUB_REPO;
      else process.env.STUB_REPO = saved.STUB_REPO;
      if (saved.DEVOS_GH_LOG === undefined) delete process.env.DEVOS_GH_LOG;
      else process.env.DEVOS_GH_LOG = saved.DEVOS_GH_LOG;
      cleanup(staged.parent);
    }
  });

  test("ui-server.test.mjs (ac) a local plan runs through the page: no keys, one backup ask, no gh call", { timeout: 180000 }, () => {
    const result = runWorker("ac");
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });

  test("ui-server.test.mjs (ad) state reports the GitHub doctor and the local doctor", async () => {
    const staged = stage();
    const server = await startUiServer({ folder: staged.project, port: 0 });
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const response = await fetch(`${origin}/api/state`, { headers: { "X-DEVOS-Token": server.token } });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(typeof body.doctor.ok, "boolean");
      assert.equal(typeof body.doctor.local, "boolean");
      assert.equal(body.doctor.local, true);
    } finally {
      await server.close();
      cleanup(staged.parent);
    }
  });

  test("ui-server.test.mjs (ab) an adopt run through the page asks for the brief and stops on an empty line", { timeout: 180000 }, () => {
    const result = runWorker("ab");
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });

  test("ui-server.test.mjs (z) attachments are sent one by one at full quality, and a plan names what was sent (PR-60)", { timeout: 180000 }, () => {
    const result = runWorker("z");
    assert.equal(result.status, 0, result.stderr);
  });

  test("ui-server.test.mjs (y) a started project's saved choices, with no key", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "devos-choices-"));
    try {
      mkdirSync(path.join(dir, "devos"));
      writeFileSync(path.join(dir, "devos", "answers.json"), JSON.stringify({
        name: "Hello CLI", key: "HELLO-CLI", brief: "A greeting.", users: "Developers", languages: ["en", "ar"], visibility: "private",
        type: "cli", stack: "node-cli", modules: { ai: "none" }, scope: "mvp", blueprint_agent: { tool: "cursor", model: "grok-4.7-xhigh-fast" },
      }));
      assert.deepEqual(savedChoices(dir), {
        name: "Hello CLI", type: "cli", stack: "node-cli", modules: { ai: "none" }, scope: "mvp", languages: ["en", "ar"], visibility: "private",
        blueprint: { tool: "cursor", model: "grok-4.7-xhigh-fast" },
      });
      assert.equal(savedChoices(path.join(dir, "nope")), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ui-server.test.mjs (x) an accepted plan's choices are offered next time, with no key, no project text and no agent, model or effort (PR-99)", async () => {
    const home = mkdtempSync(path.join(tmpdir(), "devos-remember-"));
    const before = process.env.DEVOS_HOME;
    process.env.DEVOS_HOME = home;
    try {
      assert.equal(readChoices(), null);
      const plan = {
        accepted: true,
        agents: {
          reviewer: { id: "r", tool: "claude", model: "claude-opus-5-5" },
          reviewer_light: null,
          pool: [{ id: "g", tool: "cursor", model: "grok-4.7", default: true, note: "strengths: ui, tests" }],
          policy: "reviewer-picks",
        },
        blueprint: { tool: "cursor", model: "grok-4.7-xhigh-fast" },
        project: { type: "cli", stack: "node-cli", modules: { ai: "none" }, scope: "mvp" },
        fields: { name: "Hello CLI", brief: "A greeting.", users: "Developers", languages: ["en", "ar"], visibility: "private" },
        attachments: [],
      };
      rememberChoices(plan, path.join(home, "devos-projects", "hello-cli"));
      const saved = readChoices();
      // E79 (PR-99): each project's agents, models and efforts are chosen anew, so none is kept for the next one.
      assert.deepEqual(Object.keys(saved), ["$comment", "version", "project", "fields", "parent"]);
      assert.deepEqual([saved.project, saved.fields, saved.parent], [
        { type: "cli", stack: "node-cli", modules: { ai: "none" }, scope: "mvp" },
        { languages: ["en", "ar"], visibility: "private" },
        path.join(home, "devos-projects"),
      ]);
      const raw = readFileSync(path.join(home, ".devos", "choices.json"), "utf8");
      for (const text of ["Hello CLI", "A greeting.", "Developers", "claude-opus-5-5", "grok-4.7", "reviewer", "blueprint"]) assert.equal(raw.includes(text), false, text);
    } finally {
      if (before === undefined) delete process.env.DEVOS_HOME;
      else process.env.DEVOS_HOME = before;
      rmSync(home, { recursive: true, force: true });
    }
  });
}

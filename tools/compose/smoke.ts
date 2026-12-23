import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { request } from "node:http";
import { createServer } from "node:net";

const project = "ssa-t20-" + randomUUID();
const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const port = String((probe.address() as { port: number }).port);
probe.close();
await once(probe, "close");
const origin = "http://127.0.0.1:" + port;
const env = { ...process.env, SSA_PORT: port };
const prefix = "/api/v1";
const runs = prefix + "/runs";

function compose(args: string[], input?: string) {
  return execFileSync("docker", ["compose", "--file", "compose.yaml", "--project-name", project, ...args], {
    env, input, encoding: "utf8", stdio: [input === undefined ? "ignore" : "pipe", "pipe", "inherit"],
    maxBuffer: 8 * 1024 * 1024
  });
}

function restartWeb() {
  compose(["restart", "web"]);
  compose(["up", "--wait", "--wait-timeout", "130"]);
}

function get(path: string, headers?: Record<string, string>) {
  return fetch(origin + path, { ...(headers ? { headers } : {}), signal: AbortSignal.timeout(10_000) });
}

async function session() {
  const response = await get(runs);
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie");
  const token = response.headers.get("x-ssa-csrf");
  assert.ok(cookie?.startsWith("ssa_session=") && /; HttpOnly; SameSite=Strict;/.test(cookie) && token);
  return {
    data: await response.json(),
    headers: { Origin: origin, Cookie: cookie!.split(";")[0]!, "X-SSA-CSRF": token, "Content-Type": "application/json" }
  };
}

function post(path: string, headers: Record<string, string>, key: string, body = "{}") {
  return fetch(origin + path, {
    method: "POST", headers: { ...headers, "Idempotency-Key": key }, body, signal: AbortSignal.timeout(10_000)
  });
}

async function problem(response: Response, status: number, code: string) {
  assert.equal(response.status, status);
  assert.equal((await response.json()).error.code, code);
}

async function step(path: string, headers: Record<string, string>, key: string, body = "{}") {
  const response = await post(path, headers, key, body);
  assert.equal(response.status, 200);
  return response.json();
}

async function ready() {
  assert.equal((await get("/")).status, 200);
  assert.equal((await get(prefix + "/health")).status, 200);
}

function rawStatus(path: string, headers: Record<string, string>, chunks: string[] = []) {
  return new Promise<number | undefined>((resolve, reject) => {
    const req = request(origin + path, { method: chunks.length ? "POST" : "GET", headers }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    req.once("error", reject);
    req.setTimeout(5000, () => req.destroy(new Error("Body limit request timed out")));
    for (const chunk of chunks) req.write(chunk);
    req.end();
  });
}

try {
  compose(["up", "--build", "--wait", "--wait-timeout", "130"]);
  await ready();
  const first = await session();
  assert.equal(first.data.items.length, 1);
  const seed = first.data.items[0];
  assert.equal(seed.mode, "RECORDED_TESTNET");
  const run = runs + "/" + seed.id;
  const path = run + "/replay/next";
  const initial = await (await get(run + "/intents")).json();
  assert.equal(initial.items[0].received, "0.0000000");
  const orderPath = run + "/intents/" + initial.items[0].id;

  const { Origin, Cookie, "X-SSA-CSRF": token, ...content } = first.headers;
  assert.equal(await rawStatus(runs, { Host: "wrong.example" }), 403);
  await problem(await get(runs, { Origin: "https://wrong.example" }), 403, "FORBIDDEN");
  await problem(await post(path, { ...first.headers, Origin: "https://wrong.example" }, "one"), 403, "FORBIDDEN");
  await problem(await post(path, { ...content, Cookie, "X-SSA-CSRF": token }, "one"), 403, "FORBIDDEN");
  await problem(await post(path, { ...content, Origin, Cookie }, "one"), 403, "FORBIDDEN");
  await problem(await post(path, { ...content, Origin, "X-SSA-CSRF": token }, "one"), 403, "FORBIDDEN");
  await problem(await post(path, { ...first.headers, Cookie: (await session()).headers.Cookie }, "one"), 403, "FORBIDDEN");
  await problem(await post(runs, first.headers, "browser-bootstrap"), 403, "FORBIDDEN");
  await problem(await post(path, first.headers, "one", "{}" + " ".repeat(4095)), 413, "BODY_TOO_LARGE");
  assert.equal(await rawStatus(path, first.headers, ["{", " ".repeat(4095) + "}"]), 413);
  await problem(await get(run + "/intents?limit=101"), 422, "INVALID_INPUT");
  await problem(await get(run + "/intents?limit=1&limit=1"), 422, "INVALID_INPUT");

  const paid = await step(path, first.headers, "one", "{}" + " ".repeat(4094));
  assert.equal(paid.received, "60.0000000");
  assert.deepEqual(await step(path, first.headers, "one"), paid);
  const snapshot = await (await get(orderPath)).json();
  assert.equal(snapshot.operations.length, 1);
  compose(["kill","-s","SIGKILL","worker"]);
  assert.equal(compose(["ps","--status","running","-q","worker"]).trim(),"");
  assert.deepEqual(await step(path, first.headers, "one"), paid);
  compose(["up","-d","--wait","--wait-timeout","130","worker"]);
  const restored = await (await get(orderPath)).json();
  assert.equal(restored.operations.length,1);
  assert.equal(restored.received,paid.received);
  console.log("Chaos: killed worker, retried recorded request and restarted. One allocation retained.");
  compose(["down"]);
  compose(["up", "--wait", "--wait-timeout", "130"]);
  await ready();

  const second = await session();
  assert.equal(second.data.items.length, 1);
  assert.equal(second.data.items[0].id, seed.id);
  assert.deepEqual(await (await get(orderPath)).json(), snapshot);
  await problem(await post(path, first.headers, "one"), 403, "FORBIDDEN");
  assert.deepEqual(await step(path, second.headers, "one"), paid);
  const repeat = await step(path, second.headers, "two");
  assert.equal(repeat.outcome, "ALREADY_PROCESSED");
  assert.equal(repeat.received, paid.received);
  assert.equal(repeat.version, paid.version);
  const settled = await step(path, second.headers, "three");
  assert.equal(settled.received, "100.0000000");
  assert.equal(settled.allocations, 2);
  await problem(await post(path, second.headers, "new-key"), 409, "REPLAY_COMPLETE");
  console.log("T20 cold start and second launch passed. Replay preserved the run, order and saved response.");

  const verified = compose(["run", "--build", "--no-deps", "--rm", "-T", "verify", "--run", seed.id]);
  assert.match(verified, /LOCAL_MATCH SALE-1042 RECORDED_TESTNET/);
  const file = compose(["run", "--no-deps", "--rm", "-T", "verify", "--file", "/evidence/sale-1042-v1.json"]);
  assert.match(file, /LOCAL_MATCH SALE-1042 RECORDED_TESTNET/);

  // Restart the API process to reset its rate window. The order and idempotency records are in PostgreSQL.
  restartWeb();
  const rate = await session();
  for (let i = 0; i < 120; i++) assert.deepEqual(await step(path, rate.headers, "three"), settled);
  await problem(await post(path, rate.headers, "three"), 429, "RATE_LIMITED");
  assert.equal((await get(orderPath)).status, 200);
  console.log("Origin, CSRF, 4096-byte body, pagination and 120-write limits passed.");
  const logs = compose(["logs", "--no-color"]);
  process.stdout.write(compose(["exec", "-T", "web", "node", "tools/compose/runtime-audit.ts"], logs));
  if (process.argv.includes("--live")) {
    // The limit check deliberately exhausted the shared write window.
    restartWeb();
    const output = compose(["run", "--build", "--no-deps", "--rm", "-T", "testnet-demo"]);
    assert.match(output, /T03 LIVE_TESTNET PASS/);
    const hashes = [...output.matchAll(/https:\/\/horizon-testnet\.stellar\.org\/transactions\/([a-f0-9]{64})/g)]
      .map(match => match[1]!);
    assert.equal(new Set(hashes).size, 2);
    assert.doesNotMatch(output, /\bS[A-Z2-7]{55}\b/);
    for (const hash of hashes) {
      const verified = compose(["run", "--no-deps", "--rm", "-T", "--entrypoint", "node",
        "testnet-demo", "tools/testnet-demo/src/probe.ts", "--verify", hash]);
      assert.match(verified, /LIVE_TESTNET SUCCESS/);
      assert.ok(verified.includes(hash));
    }
    console.log("T20 Testnet passed", hashes.join(" "));
  }
} finally {
  compose(["down", "--volumes"]);
}

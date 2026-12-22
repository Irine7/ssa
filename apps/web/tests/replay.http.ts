import { createConnection } from "node:net";
import { afterAll, beforeAll, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { replayAdvanced, replayImported, replayOverview } from "@ssa/contracts/replay";
import { reviewCases, reviewDetail } from "@ssa/contracts/review";
import * as v1 from "@ssa/contracts/v1";
import { startLocalApi, type LocalApi } from "../../../tools/testnet-demo/src/local-api.ts";
import { read, sampleMerchant, syntheticMerchant } from "../../../tools/testnet-demo/src/merchant.ts";

let api: LocalApi;
const captureId = "sale-1042-v1";
const importPath = v1.prefix + "/replay/import";
const firstHash = "216f78cf1fb9f377155972c13b15cfd7b4c7bafa917b77f1b71b9a9284008df1";
const secondHash = "2abe67297fa55d641e25c56a4654eaaaed7c5664c2aeeab12d6125eb69a81c16";
const runPath = (runId: string) => v1.prefix + "/runs/" + runId;
const stepPath = (runId: string) => runPath(runId) + "/replay/next";

beforeAll(async () => { api = await startLocalApi(); });
afterAll(async () => { await api?.stop(); });

async function problem(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(v1.error.parse(await response.json()).error.code).toBe(code);
}

async function newReplay() {
  const response = await api.post(importPath, { captureId });
  const session = replayImported.parse(await read(response, 201));
  expect(response.headers.get("location")).toBe(runPath(session.runId) + "/intents/" + session.intentId);
  return session;
}

test("T03 recorded replay advances over HTTP and retries the same key without moving the cursor", async () => {
  if (process.env.SSA_REPLAY_OFFLINE === "1") {
    const error = await new Promise<string | undefined>((resolve, reject) => {
      const socket = createConnection({ host: "1.1.1.1", port: 443 });
      socket.on("error", err => resolve((err as NodeJS.ErrnoException).code));
      socket.on("connect", () => { socket.destroy(); reject(new Error("External network is reachable")); });
      socket.setTimeout(1500, () => { socket.destroy(); reject(new Error("Expected an explicit sandbox denial")); });
    });
    expect(["EPERM", "EACCES"]).toContain(error);
    await problem(await api.get(v1.prefix + "/health"), 503, "WORKER_NOT_READY");
  }
  const session = await newReplay();
  const other = await newReplay();
  expect(session).toMatchObject({
    mode: "RECORDED_TESTNET", asOf: "2026-12-17T17:09:09Z", completedSteps: 0, totalSteps: 3, complete: false
  });
  const intentUrl = runPath(session.runId) + "/intents/" + session.intentId;
  async function getOrder(url = intentUrl) {
    return v1.detail.parse(await read(await api.get(url), 200));
  }
  expect(await getOrder()).toMatchObject({ amountState: "UNPAID", received: "0.0000000", operations: [] });
  expect(other.runId).not.toBe(session.runId);
  expect(other.intentId).not.toBe(session.intentId);
  await problem(await api.get(runPath(other.runId) + "/intents/" + session.intentId), 404, "NOT_FOUND");

  const step = async (key: string) => replayAdvanced.parse(await read(await api.post(stepPath(session.runId), {}, key), 200));
  const [first, retry] = await Promise.all([step("one"), step("one")]);
  expect(retry).toEqual(first);
  expect(first).toMatchObject({
    completedSteps: 1, txHash: firstHash, asOf: "2026-12-17T17:09:19Z", outcome: "ACCEPTED",
    amountState: "PARTIAL", received: "60.0000000", outstanding: "40.0000000", allocations: 1, version: 2
  });
  expect(await getOrder()).toMatchObject({ received: "60.0000000", openReasons: ["SHORT_PAYMENT"] });
  const queueUrl = runPath(session.runId) + "/exceptions";
  const [short] = reviewCases.parse(await read(await api.get(queueUrl), 200)).items;
  expect(short).toMatchObject({ code: "SHORT_PAYMENT", status: "OPEN", version: 1, canAcknowledge: false });
  const caseUrl = queueUrl + "/" + short!.id;
  await problem(await api.post(caseUrl + "/actions", {
    action: "ACK", reason: "Recorded observation", expectedVersion: 1
  }), 403, "READ_ONLY");

  await problem(await api.post(stepPath(session.runId), { txHash: secondHash }, "two"), 422, "INVALID_INPUT");
  const duplicate = await step("two");
  expect(duplicate).toMatchObject({
    completedSteps: 2, txHash: firstHash, asOf: "2026-12-17T17:09:24Z", outcome: "ALREADY_PROCESSED",
    received: first.received, allocations: first.allocations, version: first.version
  });
  expect(await step("one")).toEqual(first);
  expect(await step("two")).toEqual(duplicate);

  const final = await step("three");
  expect(final).toMatchObject({
    completedSteps: 3, complete: true, txHash: secondHash, asOf: "2026-12-17T17:09:39Z", outcome: "ACCEPTED",
    amountState: "EXACT", received: "100.0000000", outstanding: "0.0000000", allocations: 2, version: 3
  });
  const order = await getOrder();
  expect(order).toMatchObject({
    mode: "RECORDED_TESTNET", received: "100.0000000", openReasons: [], version: 3,
    operations: [{ txHash: firstHash, opIndex: 0 }, { txHash: secondHash, opIndex: 0 }]
  });
  expect(reviewDetail.parse(await read(await api.get(caseUrl), 200))).toMatchObject({
    status: "AUTO_RESOLVED", version: 2,
    history: [{ action: "EXCEPTION_OPENED" }, { action: "AUTO_RESOLVED" }]
  });
  expect(await step("three")).toEqual(final);
  await problem(await api.post(stepPath(session.runId), {}, "after-complete"), 409, "REPLAY_COMPLETE");
  expect(await getOrder()).toEqual(order);
  const untouched = await getOrder(runPath(other.runId) + "/intents/" + other.intentId);
  expect(untouched).toMatchObject({ received: "0.0000000", version: 1, operations: [] });
  const summary = v1.summary.parse(await read(await api.get(runPath(session.runId) + "/summary"), 200));
  expect(summary).toMatchObject({ mode: "RECORDED_TESTNET", asOf: final.asOf, received: final.received });

  // Even the same key is isolated by replay run.
  const independent = replayAdvanced.parse(await read(await api.post(stepPath(other.runId), {}, "one"), 200));
  expect(independent).toMatchObject({ runId: other.runId, completedSteps: 1, received: "60.0000000" });
});

test("replay rejects external capture input and leaves live runs out of the replay path", async () => {
  const unsigned = await fetch(api.origin + importPath, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ captureId })
  });
  await problem(unsigned, 403, "FORBIDDEN");
  await problem(await api.post(importPath, { captureId: "../other.json" }), 422, "INVALID_INPUT");
  await problem(await api.post(importPath, { captureId, url: "https://example.invalid/a.json" }), 422, "INVALID_INPUT");
  await problem(await api.post(importPath, { captureId, capture: { received: "100000.0000000" } }), 422, "INVALID_INPUT");
  await problem(await api.post(importPath, { captureId: "other-capture" }), 404, "CAPTURE_NOT_FOUND");
  const live = await sampleMerchant(api, { ...syntheticMerchant(), mode: "LIVE_TESTNET" });
  await problem(await api.post(stepPath(live.run.id), {}, "one"), 403, "REPLAY_RUN_REQUIRED");
  expect(await live.readOrder()).toEqual(live.order);
  const session = await newReplay();
  await problem(await api.post(stepPath(session.runId), {}), 422, "INVALID_INPUT");
  const replayRun = runPath(session.runId);
  await problem(await api.post(replayRun + "/intents", live.input, "extra-intent"), 403, "READ_ONLY");
  await problem(await api.post(replayRun + "/intents/" + session.intentId + "/verify", { txHash: firstHash }),
    403, "LIVE_RUN_REQUIRED");
});

test("judge replay permits only the bundled browser scenario and exposes scoped activity", async () => {
  const demo = v1.prefix + "/demo/replay";
  const key = randomUUID();
  const session = await api.get(v1.prefix + "/runs?limit=1");
  const csrf = session.headers.get("x-ssa-csrf")!;
  const cookie = session.headers.getSetCookie()[0]!.split(";")[0]!;
  function browserPost(path: string, input: unknown, token = csrf) {
    return fetch(api.origin + path, { method: "POST", body: JSON.stringify(input), headers: {
      "content-type": "application/json", "origin": api.origin, "cookie": cookie,
      "x-ssa-csrf": token, "idempotency-key": key
    } });
  }
  await problem(await browserPost(demo, {}, "bad-token"), 403, "FORBIDDEN");
  await problem(await browserPost(importPath, { captureId }), 403, "FORBIDDEN");
  await problem(await browserPost(demo, { captureId }), 422, "INVALID_INPUT");
  const started = replayImported.parse(await read(await browserPost(demo, {}), 201));
  expect(replayImported.parse(await read(await browserPost(demo, {}), 201))).toEqual(started);
  const base = runPath(started.runId);
  for (const step of [1, 2, 3]) await read(await api.post(stepPath(started.runId), {}, "judge-" + step), 200);
  const replay = replayOverview.parse(await read(await api.get(base + "/replay"), 200));
  expect(replay.steps.map(step => [step.outcome, step.received, step.allocations])).toEqual([
    ["ACCEPTED", "60.0000000", 1], ["ALREADY_PROCESSED", "60.0000000", 1], ["ACCEPTED", "100.0000000", 2]
  ]);
  const observed = base + "/observations";
  const first = v1.activity.parse(await read(await api.get(observed + "?txHash=" + firstHash.slice(0, 8)), 200));
  expect(first).toMatchObject({ mode: "RECORDED_TESTNET", unassigned: [], checks: [], source: null,
    items: [{ txHash: firstHash, order: { id: started.intentId }, disposition: "ACCEPTED" }] });
  const byMemo = v1.activity.parse(await read(await api.get(observed + "?limit=1&memo=" + first.items[0]!.memo), 200));
  expect(byMemo.nextCursor).not.toBeNull();
  const other = await newReplay();
  await problem(await api.get(runPath(other.runId) + "/observations?cursor=" + byMemo.nextCursor), 404, "NOT_FOUND");
  const next = v1.activity.parse(await read(await api.get(observed + "?limit=1&cursor=" + byMemo.nextCursor), 200));
  expect(next.items[0]!.id).not.toBe(byMemo.items[0]!.id);
});

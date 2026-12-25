import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import * as v1 from "@ssa/contracts/v1";
import { connect, record } from "@ssa/db";
import { claimJob, completeJob } from "@ssa/db/worker";
import { parseAmount } from "@ssa/domain";
import { startLocalApi, type LocalApi } from "../../../tools/testnet-demo/src/local-api.ts";
import { sampleMerchant, syntheticMerchant, trackMerchantOrder } from "../../../tools/testnet-demo/src/merchant.ts";

const url = new URL(process.env.DATABASE_URL!);
if (url.hostname !== "127.0.0.1" || url.pathname !== "/ssa_test") throw new Error("Expected disposable ssa_test");
const db = connect(url.href);
const runs = v1.prefix + "/runs";
let api: LocalApi;

beforeAll(async () => {
  const [info] = await db.$queryRaw<{ major: number }[]>`
    SELECT current_setting('server_version_num')::int / 10000 AS major`;
  expect(info?.major).toBe(16);
  api = await startLocalApi();
});
afterAll(async () => {
  await api?.stop();
  await db.$disconnect();
});

async function problem(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(v1.error.parse(await response.json()).error.code).toBe(code);
}
const get = (path: string) => fetch(api.origin + path);

test("SALE-1042 returns a complete instruction and replays the original response after a receipt", async () => {
  const { run, instruction, order, summary, url, key, input } = await sampleMerchant(api);
  const base = runs + "/" + run.id;
  expect(instruction).toMatchObject({
    externalId: "SALE-1042", amount: "100.0000000", memoType: "text", amountState: "UNPAID",
    network: "testnet", mode: "SYNTHETIC", asset: run.asset, destination: run.destination, dueAt: input.dueAt
  });
  expect(instruction.memo).toMatch(/^[a-f0-9]{24}$/);
  expect(order).toMatchObject({
    id: instruction.id, expected: "100.0000000", received: "0.0000000", outstanding: "100.0000000",
    excess: "0.0000000", history: [{ action: "INTENT_CREATED" }], operations: [], version: 1
  });
  expect(summary).toMatchObject({ runId: run.id, expected: order.expected, received: order.received });
  const where = { runId: run.id };
  expect(await db.paymentIntent.count({ where })).toBe(1);
  expect(await db.idempotency.count({ where })).toBe(1);
  // Only the fixture writer supplies an observation. No HTTP endpoint can credit a payment.
  const second = Date.parse(order.createdAt) / 1000;
  await record(db, {
    runId: run.id, intentId: order.id, observedAt: new Date(second * 1000), provider: "SYNTHETIC",
    event: {
      runId: run.id, mode: "SYNTHETIC", status: "SUCCESS", network: "testnet", source: "P",
      hash: "H1", envelopeHash: "H1", envelopeType: "classic", ledger: 42, applicationOrder: 1,
      ledgerClosedAt: second, memo: { type: "text", value: instruction.memo },
      operations: [{ kind: "payment", destination: run.destination, asset: run.asset, units: parseAmount("60") }]
    }
  });
  const again = await api.post(base + "/intents", { dueAt: input.dueAt, amount: "100", externalId: input.externalId }, key);
  expect(again.status).toBe(201);
  expect(await again.json()).toEqual(instruction);
  const detail = v1.detail.parse(await (await fetch(url)).json());
  expect(detail).toMatchObject({
    amountState: "PARTIAL", version: 2, received: "60.0000000", outstanding: "40.0000000",
    openReasons: ["SHORT_PAYMENT"], reviewRequired: true, readyForReviewFreeFulfillment: false,
    history: [{ action: "INTENT_CREATED" }, { action: "RECONCILED" }],
    operations: [{ txHash: "H1", opIndex: 0, amount: "60.0000000", disposition: "ACCEPTED" }]
  });
  const totals = v1.summary.parse(await (await get(base + "/summary")).json());
  expect(totals).toMatchObject({ received: "60.0000000", outstanding: "40.0000000", excess: "0.0000000" });
});

test("U07/U08 Circle Testnet profile, exact issuer and merchant status through 6 + 4 + 2", async () => {
  const settings = { ...syntheticMerchant(), asset: v1.circleTestnetUsdc };
  await problem(await api.post(runs, { ...settings, asset: { code: "USDC", issuer: syntheticMerchant().asset.issuer } }),
    422, "INVALID_INPUT");
  const sale = await sampleMerchant(api, settings);
  const { run, order, instruction } = sale;
  expect(order).toMatchObject({ asset: v1.circleTestnetUsdc, expected: "10.0000000" });
  await db.run.update({ where: { id: run.id }, data: { coverage: "READY" } });
  const tracker = trackMerchantOrder(order);
  expect(tracker.observe(await sale.readOrder()).status).toBe("PAYMENT_PENDING");
  const second = Date.parse(order.createdAt) / 1000;
  const observed = async (amount: string, index: number, issuer: string = run.asset.issuer) => {
    const hash = index.toString(16).repeat(64);
    await record(db, {
      runId: run.id, intentId: order.id, observedAt: new Date(second * 1000), provider: "SYNTHETIC",
      event: { runId: run.id, mode: "SYNTHETIC", status: "SUCCESS", network: "testnet", source: "P",
        hash, envelopeHash: hash, envelopeType: "classic", ledger: 42, applicationOrder: index,
        ledgerClosedAt: second, memo: { type: "text", value: instruction.memo }, operations: [{ kind: "payment",
          destination: run.destination, asset: { code: "USDC", issuer }, units: parseAmount(amount) }] }
    });
    return sale.readOrder();
  };
  expect(tracker.observe(await observed("6", 1))).toMatchObject({ status: "REVIEW_REQUIRED", received: "6.0000000" });
  expect(tracker.observe(await observed("4", 2))).toMatchObject({ status: "PAYMENT_OBSERVED", received: "10.0000000" });
  expect(tracker.observe(await observed("2", 3))).toMatchObject({ status: "REVIEW_REQUIRED", received: "12.0000000" });
  expect(tracker.observe()).toMatchObject({ status: "STATUS_UNAVAILABLE", stale: true, received: "12.0000000" });
  expect(await observed("6", 4, syntheticMerchant().asset.issuer)).toMatchObject({ received: "12.0000000",
    operations: expect.arrayContaining([expect.objectContaining({ disposition: "WRONG_ISSUER" })]) });
  expect(await sale.readSummary()).toMatchObject({ asset: v1.circleTestnetUsdc, received: "12.0000000", excess: "2.0000000" });
});

test("idempotency serializes racing requests and distinguishes body and external ID conflicts", async () => {
  const { run, input, key } = await sampleMerchant(api);
  const path = runs + "/" + run.id + "/intents";
  const values = { ...input, externalId: "SALE-1043" };
  const writes = await Promise.all(Array.from({ length: 5 }, () => api.post(path, values, "parallel")));
  const orders = await Promise.all(writes.map(async response => {
    expect(response.status).toBe(201);
    return v1.instruction.parse(await response.json());
  }));
  expect(new Set(orders.map(value => value.id)).size).toBe(1);
  expect(await db.paymentIntent.count({ where: { runId: run.id } })).toBe(2);
  await problem(await api.post(path, { ...input, amount: "99" }, key), 409, "IDEMPOTENCY_CONFLICT");
  await problem(await api.post(path, input, "different-key"), 409, "EXTERNAL_ID_EXISTS");
  const page = v1.orders.parse(await (await get(path + "?limit=1")).json());
  expect(page.items).toHaveLength(1);
  const next = v1.orders.parse(await (await get(path + "?limit=1&cursor=" + page.nextCursor)).json());
  expect(next.nextCursor).toBeNull();
  expect(next.items[0]?.id).not.toBe(page.items[0]?.id);
  const filtered = v1.orders.parse(await (await get(path + "?externalId=SALE-1043&amountState=UNPAID")).json());
  expect(filtered.items.map(row => row.externalId)).toEqual(["SALE-1043"]);
  const empty = v1.orders.parse(await (await get(path + "?amountState=EXACT")).json());
  expect(empty).toMatchObject({ items: [], nextCursor: null });
});

test("T17 over HTTP: same key and external ID in two runs, scoped reads and cursors", async () => {
  const a = await sampleMerchant(api);
  const b = await sampleMerchant(api);
  expect(a.instruction.id).not.toBe(b.instruction.id);
  expect(a.instruction.memo).not.toBe(b.instruction.memo);
  const first = runs + "/" + a.run.id + "/intents";
  const second = runs + "/" + b.run.id + "/intents";
  await problem(await get(first + "/" + b.order.id), 404, "NOT_FOUND");
  await problem(await get(second + "/" + a.order.id), 404, "NOT_FOUND");
  await problem(await get(first + "?cursor=" + b.order.id), 404, "NOT_FOUND");
  await problem(await api.post(second, { ...a.input, runId: a.run.id }, "foreign"), 422, "INVALID_INPUT");
  const extra = await api.post(first, { ...a.input, externalId: "SALE-1044", amount: "40" }, "extra");
  expect(extra.status).toBe(201);
  const list = v1.orders.parse(await (await get(second)).json());
  expect(list.items.map(order => order.id)).toEqual([b.order.id]);
  expect(v1.summary.parse(await (await get(runs + "/" + b.run.id + "/summary")).json())).toEqual(b.summary);
  expect(v1.summary.parse(await (await get(runs + "/" + a.run.id + "/summary")).json()).expected).toBe("140.0000000");
});

test("invalid bodies never create orders or accept client evidence", async () => {
  const { run, input } = await sampleMerchant(api);
  const path = runs + "/" + run.id + "/intents";
  for (const invalid of [
    { amount: 100 }, { amount: "-1" }, { amount: "0.00000001" }, { dueAt: "2000-01-01T00:00:00Z" },
    { dueAt: "2026-12-17T23:00:00.500Z" }, { envelopeXdr: "abc" }, { successful: true }, { provider: "other" }
  ]) {
    const response = await api.post(path, { ...input, ...invalid, externalId: "REJECT" }, "bad");
    expect(response.status).toBe(422);
    v1.error.parse(await response.json());
  }
  await problem(await api.post(path, input), 422, "INVALID_INPUT");
  await problem(await api.post(path, { payload: "x".repeat(4096) }, "size"), 413, "BODY_TOO_LARGE");
  const bad = "{";
  await problem(await fetch(api.origin + path, { method: "POST", headers: api.headers(path, bad, "invalid"), body: bad }),
    400, "INVALID_JSON");
  await problem(await get(path + "?limit=101"), 422, "INVALID_INPUT");
  await problem(await get(path + "?limit=1&limit=2"), 422, "INVALID_INPUT");
  expect(await db.paymentIntent.count({ where: { runId: run.id } })).toBe(1);
});

test("bootstrap requires a single-use token, validates Testnet accounts and denies browser access", async () => {
  const input = syntheticMerchant();
  const body = JSON.stringify(input);
  const headers = api.headers(runs, body);
  const signed = () => fetch(api.origin + runs, { method: "POST", body, headers });
  expect((await signed()).status).toBe(201);
  await problem(await signed(), 403, "FORBIDDEN");
  await problem(await api.post(runs, { ...input, network: "other" }), 422, "INVALID_INPUT");
  await problem(await api.post(runs, { ...input, destination: "G" + "A".repeat(55) }), 422, "INVALID_ACCOUNT");
  await problem(await api.post(runs, { ...input, destination: input.asset.issuer }), 422, "INVALID_INPUT");
  await problem(await api.post(runs, { ...input, mode: "RECORDED_TESTNET" }), 422, "INVALID_INPUT");
  const response = await get(runs + "?limit=1");
  const page = v1.runs.parse(await response.json());
  expect(page.items).toHaveLength(1);
  const next = v1.runs.parse(await (await get(runs + "?limit=1&cursor=" + page.items[0]!.id)).json());
  expect(next.items.some(run => run.id === page.items[0]!.id)).toBe(false);
  const csrf = {
    "Content-Type": "application/json", Origin: api.origin,
    Cookie: response.headers.get("set-cookie")!.split(";")[0]!,
    "X-SSA-CSRF": response.headers.get("x-ssa-csrf")!, "Idempotency-Key": "browser"
  };
  await problem(await fetch(api.origin + runs, { method: "POST", body, headers: csrf }), 403, "FORBIDDEN");
  const path = runs + "/" + page.items[0]!.id + "/intents";
  const submit = (headers: Record<string, string>) => fetch(api.origin + path, {
    method: "POST", headers, body: JSON.stringify({
      externalId: "BROWSER", amount: "1", dueAt: "2099-12-28T15:00:00Z"
    })
  });
  await problem(await submit({ ...csrf, Origin: "https://example.invalid" }), 403, "FORBIDDEN");
  await problem(await submit({ ...csrf, "X-SSA-CSRF": "" }), 403, "FORBIDDEN");
  expect((await submit(csrf)).status).toBe(201);
  await problem(await get(v1.prefix + "/health"), 503, "WORKER_NOT_READY");
});

test("A07 verify checks are scoped and health reports a fresh worker", async () => {
  const local = syntheticMerchant();
  const live = v1.run.parse(await (await api.post(runs, { ...local, mode: "LIVE_TESTNET" })).json());
  const base = runs + "/" + live.id;
  const good = await api.post(base + "/intents", {
    externalId: "VERIFY", amount: "1", dueAt: "2099-12-28T15:00:00Z"
  }, "verify-order");
  const intent = v1.instruction.parse(await good.json());
  const path = base + "/intents/" + intent.id + "/verify";
  const hash = "b".repeat(64);
  await problem(await api.post(path, { txHash: hash, successful: true }), 422, "INVALID_INPUT");
  const response = await api.post(path, { txHash: hash.toUpperCase() });
  expect(response.status).toBe(202);
  const queued = v1.verificationQueued.parse(await response.json());
  expect(response.headers.get("location")).toBe(queued.url);
  const other = await sampleMerchant(api);
  await problem(await get(runs + "/" + other.run.id + "/checks/" + queued.checkId), 404, "NOT_FOUND");
  expect(v1.verificationCheck.parse(await (await get(queued.url)).json())).toMatchObject({
    txHash: hash, intentId: intent.id, status: "QUEUED", result: null
  });
  const now = new Date();
  const job = await claimJob(db, now, live.id);
  await completeJob(db, job!, { code: "FAILED",
    delivery: { runId: live.id, observedAt: now, provider: "TEST_FIXTURE",
      event: { runId: live.id, mode: "LIVE_TESTNET", network: "testnet", hash, status: "FAILED" } }
  }, now);
  expect(v1.verificationCheck.parse(await (await get(queued.url)).json())).toMatchObject({
    status: "DONE", result: { outcome: "FAILED" }
  });
  const id = randomUUID();
  await db.workerHeartbeat.create({ data: { id, ready: true, seenAt: now } });
  try {
    expect(v1.health.parse(await (await get(v1.prefix + "/health")).json()).worker).toBe("READY");
  } finally {
    await db.workerHeartbeat.delete({ where: { id } });
  }

  const second = Math.floor(+now / 1000);
  const paidHash = "c".repeat(64);
  await record(db, {
    runId: live.id, observedAt: now, provider: "TEST_FIXTURE", event: {
      runId: live.id, mode: "LIVE_TESTNET", network: "testnet", status: "SUCCESS", hash: paidHash,
      envelopeHash: paidHash, envelopeType: "classic", ledger: 42, applicationOrder: 1,
      ledgerClosedAt: second, source: "payer", memo: { type: "text", value: intent.memo },
      operations: [{ kind: "payment", destination: live.destination, asset: live.asset, units: parseAmount("1") }]
    }
  });
  const detail = v1.detail.parse(await (await get(base + "/intents/" + intent.id)).json());
  expect(detail).toMatchObject({
    amountState: "EXACT", received: "1.0000000", coverage: "DEGRADED", readyForReviewFreeFulfillment: false
  });
});

test("concurrent Testnet claims leave both orders disputed until the recorded owner resolves",async()=>{
  const {default:sample}=await import("../../../fixtures/recorded/jury-shop/books-second.json",{with:{type:"json"}});
  const path="/api/v1/demo/receipt-register";
  const request=(order:string)=>({terms:{...sample.scope,due:sample.due,order},claims:[],
    verified:sample.observed.map(r=>r.txHash+"#"+r.opIndex),resolve:null});
  const a=request("WC-38"),b=request("WC-99");
  const attempts=await Promise.all([a,b].map(async body=>{
    const response=await api.post(path,body);
    expect(response.status).toBe(200);
    return response.json();
  }));
  expect(attempts.filter(x=>x.conflict)).toHaveLength(1);
  const resolve={source:"Recorded WooCommerce order"};
  expect((await api.post(path,{...b,resolve})).status).toBe(422);
  for(const payload of [a,b]){
    expect(await (await api.post(path,payload)).json()).toMatchObject({orders:1,receipts:3,conflict:{orders:["WC-38","WC-99"]}});
  }
  expect(await (await api.post(path,{...a,resolve})).json()).toEqual({orders:1,receipts:3});
});

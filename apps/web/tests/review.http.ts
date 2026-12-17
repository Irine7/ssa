import { afterAll, beforeAll, expect, test } from "vitest";
import { reviewCases, reviewChanged, reviewDetail } from "@ssa/contracts/review";
import * as v1 from "@ssa/contracts/v1";
import { connect, createIntent, record } from "@ssa/db";
import { closeDeadlines } from "@ssa/db/worker";
import { parseAmount } from "@ssa/domain";
import { startLocalApi, type LocalApi } from "../../../tools/testnet-demo/src/local-api.ts";
import { read, syntheticMerchant } from "../../../tools/testnet-demo/src/merchant.ts";
import { verifyEvidence } from "../../../tools/testnet-demo/src/verify-evidence.ts";

const url = new URL(process.env.DATABASE_URL!);
if (url.hostname !== "127.0.0.1" || url.pathname !== "/ssa_test") throw new Error("Expected disposable ssa_test");
const db = connect(url.href);
const at = new Date("2026-12-17T17:00:00Z");
const due = new Date("2026-12-17T17:02:00Z");
const now = new Date(+due + 3_000);
let api: LocalApi;

beforeAll(async () => { api = await startLocalApi(); });
afterAll(async () => { await api?.stop(); await db.$disconnect(); });

function run() {
  const seed = syntheticMerchant();
  return db.run.create({ data: {
    mode: "SYNTHETIC", coverage: "READY", merchantG: seed.destination, issuerG: seed.asset.issuer,
    assetCode: "SSAUSD", startedAt: at, asOf: at
  } });
}
type Session = Awaited<ReturnType<typeof run>>;
async function order(run: Session, externalId = "SALE-1042") {
  return createIntent(db, { runId: run.id, key: externalId, externalId,
    expectedUnits: parseAmount("100"), createdAt: at, dueAt: due });
}

function pay(run: Session, intent: { id: string; memo: string }, amount: string, marker: string, options: {
  closedAt?: Date; observedAt?: Date; code?: string; issuer?: string; destination?: string; memo?: string | null;
} = {}) {
  const hash = marker.repeat(64);
  const closedAt = options.closedAt ?? at;
  return record(db, { runId: run.id, intentId: intent.id, observedAt: options.observedAt ?? closedAt, provider: "TEST_FIXTURE", event: {
    runId: run.id, mode: run.mode, status: "SUCCESS", network: "testnet", source: syntheticMerchant().destination,
    hash, envelopeHash: hash, envelopeType: "classic", ledger: 3, applicationOrder: 1,
    ledgerClosedAt: +closedAt / 1000,
    memo: options.memo === null ? null : { type: "text", value: options.memo ?? intent.memo },
    operations: [{ kind: "payment", destination: options.destination ?? run.merchantG,
      asset: { code: options.code ?? "SSAUSD", issuer: options.issuer ?? run.issuerG }, units: parseAmount(amount) }]
  } });
}

const base = (runId: string) => v1.prefix + "/runs/" + runId;
const get = (path: string) => api.get(path);
const detail = async (runId: string, id: string) =>
  v1.detail.parse(await read(await get(base(runId) + "/intents/" + id), 200));
const list = async (runId: string, query = "") =>
  reviewCases.parse(await read(await get(base(runId) + "/exceptions" + query), 200));
const review = async (runId: string, id: string) =>
  reviewDetail.parse(await read(await get(base(runId) + "/exceptions/" + id), 200));
const action = (runId: string, id: string, payload: unknown) =>
  api.post(base(runId) + "/exceptions/" + id + "/actions", payload);

async function problem(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(v1.error.parse(await response.json()).error.code).toBe(code);
}

test("T04 ACK and RESOLVE preserve allocations, stale versions conflict and growing overpayment reopens", async () => {
  const session = await run(), intent = await order(session);
  expect(await pay(session, intent, "100", "a")).toBe("ACCEPTED");
  expect(await pay(session, intent, "100", "b")).toBe("ACCEPTED");
  const [caseRow] = (await list(session.id)).items;
  const id = caseRow!.id;
  expect(caseRow).toMatchObject({ code: "OVERPAYMENT", status: "OPEN", version: 1, canAcknowledge: true });
  const original = await detail(session.id, intent.id);
  const scope = { runId: session.id, intentId: intent.id };
  const allocations = await db.allocation.findMany({ where: scope, orderBy: { observationId: "asc" } });
  const another = await run();
  await problem(await action(another.id, id, { action: "ACK", reason: "Wrong run", expectedVersion: 1 }), 404, "NOT_FOUND");
  await problem(await action(session.id, id, { action: "RESOLVE", reason: "Open", expectedVersion: 1 }), 409, "INVALID_REVIEW_TRANSITION");
  const ack = { action: "ACK", reason: "Compared both payment hashes", expectedVersion: 1 };
  const attempts = await Promise.all([action(session.id, id, ack), action(session.id, id, ack)]);
  expect(attempts.map(result => result.status).sort()).toEqual([200, 409]);
  await problem(attempts.find(result => result.status === 409)!, 409, "VERSION_CONFLICT");
  expect(reviewChanged.parse(await attempts.find(result => result.ok)!.json())).toMatchObject({ status: "ACKNOWLEDGED", version: 2 });
  expect((await detail(session.id, intent.id)).reviewRequired).toBe(true);
  await problem(await action(session.id, id, { action: "RESOLVE", reason: "   ", expectedVersion: 2 }), 422, "INVALID_INPUT");
  await problem(await action(session.id, id, {
    action: "RESOLVE", reason: "Injected amount", expectedVersion: 2, received: "100"
  }), 422, "INVALID_INPUT");
  expect(reviewChanged.parse(await read(await action(session.id, id, {
    action: "RESOLVE", reason: "  Overpayment recorded for merchant follow-up  ", expectedVersion: 2
  }), 200))).toMatchObject({ status: "RESOLVED", version: 3 });
  await problem(await action(session.id, id, { action: "RESOLVE", reason: "Retry old version", expectedVersion: 2 }), 409, "VERSION_CONFLICT");
  expect((await list(session.id)).items).toEqual([]);
  const closed = await detail(session.id, intent.id);
  expect(closed).toMatchObject({
    expected: original.expected, received: original.received, outstanding: original.outstanding,
    excess: original.excess, operations: original.operations, amountState: "OVERPAID", reviewRequired: false,
    readyForReviewFreeFulfillment: false, updatedAt: original.updatedAt, version: original.version + 2
  });
  expect(await db.allocation.findMany({ where: scope, orderBy: { observationId: "asc" } })).toEqual(allocations);
  expect((await review(session.id, id)).history).toMatchObject([
    { action: "EXCEPTION_OPENED", status: "OPEN", version: 1 },
    { action: "ACK", status: "ACKNOWLEDGED", version: 2, reason: ack.reason },
    { action: "RESOLVE", status: "RESOLVED", version: 3, reason: "Overpayment recorded for merchant follow-up" }
  ]);
  const saved = await read(await get(base(session.id) + "/intents/" + intent.id + "/evidence"), 200);
  expect(JSON.stringify(saved)).not.toContain("Compared both payment hashes");
  expect(JSON.stringify(saved)).not.toContain("Overpayment recorded for merchant follow-up");
  expect(verifyEvidence(saved)).toMatchObject({
    exceptions: [{ code: "OVERPAYMENT", status: "RESOLVED" }],
    result: { received: "200.0000000", excess: "100.0000000", reviewRequired: false }
  });

  await pay(session, intent, "10", "c");
  expect((await list(session.id, "?status=OPEN")).items).toMatchObject([{ id, status: "OPEN", version: 4, resolvedAt: null }]);
  expect((await review(session.id, id)).history.at(-1)).toMatchObject({ action: "REOPENED", version: 4 });
  expect(await detail(session.id, intent.id)).toMatchObject({ received: "210.0000000", excess: "110.0000000" });
});

test("T05 and T06 distinguish wrong issuer, wrong asset and unlinked memo cases with scoped filters", async () => {
  const session = await run(), intent = await order(session);
  const issuer = syntheticMerchant().asset.issuer;
  expect(await pay(session, intent, "100", "a", { issuer })).toBe("WRONG_ISSUER");
  expect(await pay(session, intent, "100", "b", { code: "OTHER" })).toBe("WRONG_ASSET");
  expect(await pay(session, intent, "100", "c", { memo: "a".repeat(24) })).toBe("UNKNOWN_MEMO");
  expect(await pay(session, intent, "100", "d", { memo: null })).toBe("MISSING_MEMO");
  expect(await pay(session, intent, "100", "e", { destination: syntheticMerchant().destination })).toBe("WRONG_DESTINATION");
  const all = await list(session.id);
  expect(new Set(all.items.map(item => item.code))).toEqual(new Set(["WRONG_ISSUER", "WRONG_ASSET", "UNKNOWN_MEMO", "MISSING_MEMO"]));
  const linked = await list(session.id, "?externalId=SALE-1042");
  expect(linked.items).toHaveLength(2);
  const [wrong] = (await list(session.id, "?code=WRONG_ISSUER")).items;
  expect(wrong).toMatchObject({ payment: { asset: { code: "SSAUSD", issuer }, amount: "100.0000000" },
    order: { id: intent.id, received: "0.0000000" } });
  expect((await list(session.id, "?code=MISSING_MEMO")).items[0]?.order).toBeNull();
  const first = await list(session.id, "?limit=2");
  const remaining = await list(session.id, "?limit=2&cursor=" + first.nextCursor);
  expect(new Set([...first.items, ...remaining.items].map(item => item.id)).size).toBe(4);
  await problem(await get(base(session.id) + "/exceptions?code=MISSING_MEMO&cursor=" + wrong!.id), 404, "NOT_FOUND");
  expect(await detail(session.id, intent.id)).toMatchObject({
    received: "0.0000000", outstanding: "100.0000000", amountState: "UNPAID", openReasons: ["WRONG_ASSET", "WRONG_ISSUER"]
  });
});

test("T11 deadline equality is on time, and late settlement stays late after review", async () => {
  const session = await run();
  const onTime = await order(session, "ON-TIME");
  const late = await order(session, "LATE");
  await pay(session, onTime, "100", "a", { closedAt: due });
  await pay(session, late, "100", "b", { closedAt: new Date(+due + 1_000) });
  expect((await list(session.id, "?externalId=ON-TIME")).items).toEqual([]);
  expect(await detail(session.id, onTime.id)).toMatchObject({ received: "100.0000000", lateReceipt: false, readyForReviewFreeFulfillment: true });
  const [item] = (await list(session.id, "?externalId=LATE")).items;
  expect(item).toMatchObject({ code: "LATE_RECEIPT", status: "OPEN" });
  await read(await action(session.id, item!.id, { action: "ACK", reason: "Late ledger close checked", expectedVersion: 1 }), 200);
  await read(await action(session.id, item!.id, { action: "RESOLVE", reason: "Late receipt documented", expectedVersion: 2 }), 200);
  expect(await detail(session.id, late.id)).toMatchObject({
    amountState: "EXACT", received: "100.0000000", lateReceipt: true,
    reviewRequired: false, openReasons: [], readyForReviewFreeFulfillment: false
  });
});

test("T12 short payment and overdue close only on full allocation, with dated case history", async () => {
  const session = await run(), intent = await order(session);
  const beforeDeadline = new Date(+due - 1_000);
  await pay(session, intent, "60", "a", { closedAt: beforeDeadline, observedAt: beforeDeadline });
  const [short] = (await list(session.id)).items;
  expect(short).toMatchObject({ code: "SHORT_PAYMENT", status: "OPEN" });
  await read(await action(session.id, short!.id, { action: "ACK", reason: "Waiting for remainder", expectedVersion: 1 }), 200);
  await problem(await action(session.id, short!.id, {
    action: "RESOLVE", reason: "Early resolution", expectedVersion: 2
  }), 409, "AUTO_RESOLVE_ONLY");
  await db.sourceCheckpoint.create({ data: {
    runId: session.id, source: "horizon", lastOkAt: now, scannedAt: now, coverage: "READY"
  } });
  await db.run.update({ where: { id: session.id }, data: { asOf: due } });
  expect(await closeDeadlines(db, session.id, due)).toBe(0);
  await db.run.update({ where: { id: session.id }, data: { asOf: now } });
  expect(await closeDeadlines(db, session.id, now)).toBe(1);
  const [overdue] = (await list(session.id, "?code=OVERDUE")).items;
  await read(await action(session.id, overdue!.id, { action: "ACK", reason: "Deadline elapsed", expectedVersion: 1 }), 200);
  await problem(await action(session.id, overdue!.id, {
    action: "RESOLVE", reason: "Still short", expectedVersion: 2
  }), 409, "AUTO_RESOLVE_ONLY");
  expect(await detail(session.id, intent.id)).toMatchObject({
    received: "60.0000000", overdue: true, openReasons: ["OVERDUE", "SHORT_PAYMENT"]
  });
  await pay(session, intent, "40", "b", { closedAt: new Date(+due + 1_000), observedAt: now });
  for (const id of [short!.id, overdue!.id]) {
    const item = await review(session.id, id);
    expect(item).toMatchObject({ status: "AUTO_RESOLVED", version: 3 });
    expect(item.history.map(event => event.action)).toEqual(["EXCEPTION_OPENED", "ACK", "AUTO_RESOLVED"]);
  }
  expect((await list(session.id)).items).toMatchObject([{ code: "LATE_RECEIPT", status: "OPEN" }]);
  expect(await detail(session.id, intent.id)).toMatchObject({
    received: "100.0000000", overdue: false, lateReceipt: true,
    amountState: "EXACT", openReasons: ["LATE_RECEIPT"], readyForReviewFreeFulfillment: false
  });
});

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, expect, test } from "vitest";
import { connect, createIntent, getIntent, record } from "../src/index.ts";
import {
  claimJob, claimPoll, closeDeadlines, commitPage, completeJob, currentCoverage,
  failPoll, refreshCoverage, requestVerification, workerReady
} from "../src/worker.ts";
import { workerCycle } from "../../../apps/worker/src/worker.ts";
import { ProviderError, retryAfter, type Providers } from "../../../apps/worker/src/providers.ts";
import { sealAuditEvidence, sealAuditRequest } from "../../contracts/src/audit.ts";
import { exportEvidence } from "../../../apps/web/src/evidence.ts";
import { auditVersion } from "../../../tools/testnet-demo/src/audit-comparison.ts";
import { auditSettlement } from "../../../tools/testnet-demo/src/audit-engine.ts";
import { fixture as auditFixture } from "../../../tools/testnet-demo/src/audit-test-fixture.ts";

const url = new URL(process.env.DATABASE_URL!);
if (url.hostname !== "127.0.0.1" || url.pathname !== "/ssa_test") throw new Error("Expected disposable ssa_test");
const db = connect(url.href);
afterAll(() => db.$disconnect());
const fixture = JSON.parse(readFileSync(new URL(
  "../../../fixtures/recorded/297128ee37a933909996e2ebabe88d84f1ff2fdd24e29c1c3228adb9673e1d39.json",
  import.meta.url
), "utf8"));
const epoch = Number(fixture.receipt.createdAt);
const at = (delta: number) => new Date((epoch + delta) * 1000);
const missing = (hash: string) => ({ status: "NOT_FOUND", txHash: hash, ledger: 0, createdAt: "0" });
const candidate = (hash: string) => ({ hash, closedAt: at(0) });
const scan = { ledger: 6299908, closedAt: at(0), fresh: true };
const checkpoint = (runId: string) => db.sourceCheckpoint.findUniqueOrThrow({ where: {
  runId_source: { runId, source: "horizon" }
} });

function run(merchantG = "merchant-" + randomUUID()) {
  return db.run.create({ data: {
    mode: "LIVE_TESTNET", merchantG, issuerG: fixture.expected.issuer, assetCode: "SSAUSD",
    startedAt: at(-3), asOf: at(-3)
  } });
}

function order(runId: string, key = "SALE-1042", units = 600_000_000n) {
  return createIntent(db, { runId, key, externalId: key, createdAt: at(-2), dueAt: at(1), expectedUnits: units });
}

test("T07 worker records failure, retries a missing receipt and settles once when RPC confirms it", async () => {
  const { id } = await run(fixture.expected.merchant);
  const memo = fixture.expected.memo as string;
  // Import just the expected order for the public XDR fixture. All RPC responses here are injected.
  const orderRow = await db.paymentIntent.create({
    data: { runId: id, externalId: "SALE-XDR", memo, expectedUnits: 600_000_000n, createdAt: at(-2), dueAt: at(90),
      snapshot: { create: { rulesVersion: "v1", computedAt: at(-2) } } }
  });
  const unrelated = await order(id);
  const actual = fixture.expected.hash as string;
  const failed = "f".repeat(64);
  let available = false;
  let now = at(4);
  const manual = await requestVerification(db, id, orderRow.id, actual, now);
  const wrong = await requestVerification(db, id, unrelated.id, actual, now);
  const provider: Providers = {
    state: async () => ({ passphrase: "Test SDF Network ; September 2015", closedAt: at(2),
      horizonOldest: 100, horizonLatest: scan.ledger + 1, rpcLatest: scan.ledger + 1, lag: 0,
      oldestHorizonAt: at(-1000), oldestRpcAt: at(-1000) }),
    async page(_, cursor) {
      return { cursor: "opaque", candidates: cursor ? [] : [candidate(failed), candidate(actual)], drained: true };
    },
    async receipt(hash) {
      if (hash === failed) return { txHash: failed, status: "FAILED" };
      return available ? fixture.receipt : missing(actual);
    }
  };
  const idOfWorker = randomUUID();
  await workerCycle(db, provider, idOfWorker, () => now);
  const checks = await db.txCheck.findMany({ where: { runId: id }, orderBy: { status: "asc" } });
  expect(checks.map(check => check.status)).toEqual(["FAILED", "NOT_FOUND"]);
  expect(await db.allocation.count({ where: { runId: id } })).toBe(0);
  expect((await db.verificationRequest.findUniqueOrThrow({ where: {
    runId_id: { runId: id, id: manual.id }
  } })).status).toBe("RETRYING");
  const waiting = await db.workItem.findUniqueOrThrow({ where: { runId_kind_key: { runId: id, kind: "VERIFY", key: actual } } });
  expect(waiting.attempts).toBe(1);
  expect(waiting.availableAt > now).toBe(true);
  expect((await getIntent(db, id, orderRow.id)).run.coverage).toBe("DEGRADED");

  available = true;
  now = at(11);
  await workerCycle(db, provider, idOfWorker, () => now);
  const row = await getIntent(db, id, orderRow.id);
  expect(row.snapshot).toMatchObject({ state: "EXACT", version: 2 });
  expect(row.run.coverage).toBe("READY");
  expect(await db.allocation.count({ where: { runId: id } })).toBe(1);
  const results = await db.verificationRequest.findMany({ where: { runId: id } });
  expect(results.find(item => item.id === manual.id)?.result).toEqual({ outcome: "ACCEPTED" });
  expect(results.find(item => item.id === wrong.id)?.result).toEqual({ outcome: "REFERENCE_MISMATCH" });
  expect((await getIntent(db, id, unrelated.id)).snapshot.state).toBe("UNPAID");
  expect(await workerReady(db, now)).toBe(true);
  expect(await workerReady(db, at(42))).toBe(false);
  expect(await currentCoverage(db, row.run, at(42))).toBe("DEGRADED");
});

test("T13 exact funds stay visible when coverage is degraded and deadlines wait for a complete scan", async () => {
  const session = await run();
  const paid = await order(session.id, "PAID");
  const empty = await order(session.id, "EMPTY");
  const { id, merchantG, issuerG } = session;
  const hash = "b".repeat(64);
  await record(db, { runId: id, observedAt: at(0), provider: "TEST_FIXTURE", event: {
    runId: id, mode: "LIVE_TESTNET", status: "SUCCESS", network: "testnet", hash, envelopeHash: hash,
    ledger: scan.ledger, applicationOrder: 1, ledgerClosedAt: epoch, envelopeType: "classic",
    source: "payer", memo: { type: "text", value: paid.memo }, operations: [
      { kind: "payment", destination: merchantG, asset: { code: "SSAUSD", issuer: issuerG }, units: 600_000_000n }
    ]
  } });
  const first = await claimPoll(db, id, at(3));
  await commitPage(db, id, first!.leaseToken, {
    cursor: "first", drained: false, candidates: []
  }, scan, at(3));
  expect(await refreshCoverage(db, id, at(3))).toBe(false);
  expect(await closeDeadlines(db, id, at(3))).toBe(0);
  expect((await getIntent(db, id, paid.id)).snapshot.state).toBe("EXACT");
  expect((await getIntent(db, id, paid.id)).run.coverage).toBe("DEGRADED");

  const second = await claimPoll(db, id, at(4));
  await commitPage(db, id, second!.leaseToken, {
    cursor: "first", drained: true, candidates: []
  }, { ...scan, closedAt: at(2) }, at(4));
  const unknown = await requestVerification(db, id, empty.id, "c".repeat(64), at(4));
  expect(unknown.status).toBe("QUEUED");
  expect(await refreshCoverage(db, id, at(4))).toBe(true);
  expect(await closeDeadlines(db, id, at(4))).toBe(1);
  expect(await closeDeadlines(db, id, at(5))).toBe(0);
  expect(await db.exception.findMany({ where: { runId: id, code: "OVERDUE" } }))
    .toMatchObject([{ intentId: empty.id }]);
  await db.workItem.update({ where: { runId_id: { runId: id, id: unknown.jobId } }, data: { status: "DONE" } });
});

test("T15 repeated discovery and concurrent manual checks share one lease and one hash job", async () => {
  const { id } = await run();
  const intent = await order(id);
  const hash = "a".repeat(64);
  const requests = await Promise.all(Array.from({ length: 20 },
    () => requestVerification(db, id, intent.id, hash, at(0))));
  expect(new Set(requests.map(request => request.jobId)).size).toBe(1);
  const lease = await claimPoll(db, id, at(0));
  await commitPage(db, id, lease!.leaseToken, { cursor: "opaque", drained: true, candidates: [candidate(hash)] }, scan, at(0));
  const jobs = await Promise.all(Array.from({ length: 5 }, () => claimJob(db, at(0), id)));
  expect(jobs.filter(Boolean)).toHaveLength(1);
  const job = jobs.find(Boolean)!;
  await completeJob(db, job, { code: "FAILED" }, at(1));
  expect(await db.workItem.count({ where: { runId: id } })).toBe(1);
  expect(await db.verificationRequest.count({ where: { runId: id, status: "DONE" } })).toBe(20);
});

test("T16 page rollback, restart from cursor and expired lease fencing", async () => {
  const { id } = await run();
  const hash = "d".repeat(64);
  const first = await claimPoll(db, id, at(0));
  expect(first?.cursor).toBeNull();
  expect(await claimPoll(db, id, at(1))).toBeUndefined();
  // Simulate process loss before the page commits, then a late result from that process.
  const recovered = await claimPoll(db, id, at(31));
  const page = { cursor: "opaque-1", candidates: [candidate(hash)], drained: false };
  expect(recovered?.cursor).toBeNull();
  expect(await commitPage(db, id, first!.leaseToken, page, scan, at(31))).toBe(false);
  await db.$executeRaw`ALTER TABLE work_items ADD CONSTRAINT inject_discovery_failure
    CHECK (key <> repeat('d', 64)) NOT VALID`;
  try {
    await expect(commitPage(db, id, recovered!.leaseToken, page, scan, at(31))).rejects.toThrow(/inject_discovery_failure/);
  } finally {
    await db.$executeRaw`ALTER TABLE work_items DROP CONSTRAINT inject_discovery_failure`;
  }
  expect((await checkpoint(id)).cursor).toBeNull();
  expect(await db.workItem.count({ where: { runId: id } })).toBe(0);
  expect(await commitPage(db, id, recovered!.leaseToken, page, scan, at(31))).toBe(true);

  // A fresh worker sees the committed cursor and the still-pending job.
  const resumed = await claimPoll(db, id, at(32));
  expect(resumed?.cursor).toBe("opaque-1");
  await commitPage(db, id, resumed!.leaseToken, { ...page, cursor: "opaque-2", drained: true }, scan, at(32));
  expect(await db.workItem.count({ where: { runId: id } })).toBe(1);
  const lost = await claimJob(db, at(32), id);
  const replacement = await claimJob(db, at(63), id);
  expect(replacement?.leaseToken).not.toBe(lost?.leaseToken);
  expect(await completeJob(db, lost!, { code: "FAILED" }, at(63))).toBe(false);
  expect(await completeJob(db, replacement!, { code: "FAILED" }, at(63))).toBe(true);
  expect((await checkpoint(id)).cursor).toBe("opaque-2");
});

test("retry honours Retry-After, exhausts six retries and can be requested again", async () => {
  const { id } = await run();
  const intent = await order(id);
  const hash = "e".repeat(64);
  const check = await requestVerification(db, id, intent.id, hash, at(0));
  let now = at(1);
  for (let attempt = 1; attempt <= 7; attempt++) {
    const job = await claimJob(db, now, id);
    expect(job?.attempts).toBe(attempt - 1);
    const error = new ProviderError("HTTP_429", retryAfter("90", +now));
    await completeJob(db, job!, { code: error.code, retryAfterMs: error.retryAfterMs, retry: true }, now);
    const row = await db.workItem.findUniqueOrThrow({ where: { runId_id: { runId: id, id: check.jobId } } });
    expect(row.status).toBe(attempt <= 6 ? "PENDING" : "NEEDS_REVIEW");
    if (attempt <= 6) {
      expect(row.availableAt.getTime()).toBe(now.getTime() + 90_000);
      expect(await claimJob(db, now, id)).toBeUndefined();
    }
    now = row.availableAt;
  }
  expect(await claimJob(db, now, id)).toBeUndefined();
  await requestVerification(db, id, intent.id, hash, now);
  const again = await claimJob(db, now, id);
  expect(again?.attempts).toBe(0);
  await completeJob(db, again!, { code: "FAILED" }, now);

  const poll = await claimPoll(db, id, now);
  await failPoll(db, id, poll!.leaseToken, 1, now, "HTTP_429", 90_000);
  expect(await claimPoll(db, id, now)).toBeUndefined();
  expect((await checkpoint(id)).cursor).toBeNull();
});

test("the worker quarantines a discovered history gap and routes unsupported evidence for review", async () => {
  const { id } = await run();
  const unsupported = "1".repeat(64), expired = "2".repeat(64);
  const poll = await claimPoll(db, id, at(0));
  await commitPage(db, id, poll!.leaseToken, {
    cursor: "opaque", candidates: [candidate(unsupported), candidate(expired)], drained: true
  }, scan, at(0));
  const jobs = await Promise.all([claimJob(db, at(1), id), claimJob(db, at(1), id)]);
  const first = jobs.find(job => job?.hash === unsupported)!;
  await completeJob(db, first, {
    code: "SUCCESS", delivery: { runId: id, observedAt: at(1), provider: "TEST_FIXTURE",
      event: { runId: id, mode: "LIVE_TESTNET", network: "testnet", hash: unsupported,
        envelopeHash: unsupported, envelopeType: "unsupported", status: "SUCCESS",
        ledger: scan.ledger, applicationOrder: 1, ledgerClosedAt: epoch, source: "", memo: null, operations: [] } }
  }, at(1));
  expect(await db.exception.findMany({ where: { runId: id } }))
    .toMatchObject([{ code: "UNSUPPORTED", intentId: null }]);
  const second = jobs.find(job => job?.hash === expired)!;
  await completeJob(db, second, { code: "RPC_HISTORY_GAP", gap: true }, at(1));
  expect((await db.run.findUniqueOrThrow({ where: { id } })).coverage).toBe("NEEDS_RESYNC");
  expect(await refreshCoverage(db, id, at(2))).toBe(false);
  expect(await db.allocation.count({ where: { runId: id } })).toBe(0);
});

test("C07 independent scan sees a missing worker cycle, then a replacement worker recovers exactly once", async () => {
  const rpc = auditFixture();
  const first = rpc.payments[0]!;
  const second = rpc.payments[1]!;
  const firstRequest = rpc.request(first.ledger);
  const laterRequest = rpc.request(103);
  const createdAt = new Date(firstRequest.createdAt);
  const dueAt = new Date(firstRequest.dueAt);
  const session = await db.run.create({ data: {
    mode: "LIVE_TESTNET", merchantG: firstRequest.destination, issuerG: firstRequest.asset.issuer,
    assetCode: firstRequest.asset.code, startedAt: createdAt, asOf: createdAt
  } });
  const intent = await db.paymentIntent.create({ data: {
    runId: session.id, externalId: firstRequest.externalId, memo: firstRequest.memo, expectedUnits: 1_000_000_000n,
    createdAt, dueAt, snapshot: { create: { rulesVersion: "v1", computedAt: createdAt } }
  } });
  const request = ({ requestDigest: _digest, ...body }: typeof firstRequest) => sealAuditRequest({ ...body, intentId: intent.id });
  const wrap = (req: typeof firstRequest, evidence: Awaited<ReturnType<typeof exportEvidence>>) => sealAuditEvidence({
    ...auditVersion, type: "audit-evidence", fromLedger: req.fromLedger, toLedger: req.toLedger,
    cutoffTime: req.cutoffTime, provenance: "OBSERVATION_PROJECTION", evidence
  });
  let visible = [first];
  let head = firstRequest.toLedger;
  const providers: Providers = {
    state: async () => ({ passphrase: "Test SDF Network ; September 2015", horizonOldest: 100,
      horizonLatest: head.sequence, rpcLatest: head.sequence, closedAt: new Date(head.closedAt), lag: 0,
      oldestHorizonAt: new Date(firstRequest.fromLedger.closedAt), oldestRpcAt: new Date(firstRequest.fromLedger.closedAt) }),
    async page(merchant, cursor) {
      return { cursor: merchant === session.merchantG ? String(visible.length) : cursor, drained: true,
        candidates: merchant === session.merchantG ? visible.map(tx => ({ hash: tx.txHash, closedAt: new Date(tx.createdAt * 1000) })) : [] };
    },
    async receipt(hash) {
      const tx = visible.find(item => item.txHash === hash);
      return tx ? { ...tx, createdAt: String(tx.createdAt) } : missing(hash);
    }
  };
  const count = () => db.allocation.count({ where: { runId: session.id } });
  await workerCycle(db, providers, randomUUID(), () => new Date(firstRequest.cutoffTime));
  const firstExport = await exportEvidence(db, session.id, intent.id);
  expect(firstExport.result.received).toBe("60.0000000");
  expect(await count()).toBe(1);

  // No worker cycles occur between the two independent provider observations.
  visible = [first, second];
  head = laterRequest.toLedger;
  const cutoff = request(laterRequest);
  const historical = wrap(firstRequest, firstExport);
  const stale = await auditSettlement(cutoff, historical, rpc.transport());
  expect(stale).toMatchObject({ auditOutcome: "INCONCLUSIVE", snapshotComparison: "STALE_SNAPSHOT",
    rangeCoverage: "OBSERVED_RANGE_COMPLETE", observedAmounts: { receivedUnits: "1000000000" },
    differences: { missingOperations: [], newOperations: [{ txHash: second.txHash, opIndex: 0, units: "400000000" }] } });
  expect(await exportEvidence(db, session.id, intent.id)).toEqual(firstExport);
  expect(await count()).toBe(1);

  const restarted = randomUUID();
  await workerCycle(db, providers, restarted, () => new Date(laterRequest.cutoffTime));
  const recovered = await exportEvidence(db, session.id, intent.id);
  expect(recovered.result.received).toBe("100.0000000");
  expect(await count()).toBe(2);
  expect(await auditSettlement(cutoff, wrap(cutoff, recovered), rpc.transport())).toMatchObject({
    auditOutcome: "MATCH", rangeCoverage: "OBSERVED_RANGE_COMPLETE", differences: { missingOperations: [], newOperations: [] }
  });
  for (const delay of [5_000, 10_000]) {
    await workerCycle(db, providers, restarted, () => new Date(Date.parse(laterRequest.cutoffTime) + delay));
    expect(await count()).toBe(2);
    const repeated = await exportEvidence(db, session.id, intent.id);
    expect(repeated.order.version).toBe(recovered.order.version);
    expect(repeated.result.received).toBe("100.0000000");
  }
});

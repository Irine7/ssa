import { createHash, randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { assessAmounts, formatAmount, match, type CheckedTransaction, type PaymentIntent, type Success } from "@ssa/domain";
import { PrismaClient, type Prisma } from "../generated/client.ts";
import { auditReview } from "./review-policy.ts";

export type Tx = Prisma.TransactionClient;
export const transactionOptions = { isolationLevel: "ReadCommitted", maxWait: 15_000, timeout: 15_000 } as const;

export function connect(connectionString: string) {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 24 }) });
}

function fail(status: number, code: string): never {
  throw Object.assign(new Error(code), { code, status });
}

function digest(fields: unknown[]) {
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

function fingerprint(event: Success) {
  return digest([
    event.network, event.hash, event.ledger, event.applicationOrder, event.ledgerClosedAt,
    event.envelopeType, event.source, event.memo?.type,
    event.memo?.type === "text" ? event.memo.value : null,
    event.operations.map(op => op.kind === "payment"
      ? [op.kind, op.source, op.destination, op.asset.code, op.asset.issuer, String(op.units)]
      : [op.kind])
  ]);
}

type NewIntent = {
  runId: string; key: string; externalId: string; expectedUnits: bigint; createdAt: Date; dueAt: Date;
  actor?: string;
};

export async function createIntent(db: PrismaClient, input: NewIntent) {
  const { runId, key, externalId, expectedUnits, createdAt, dueAt } = input;
  const route = "POST /intents";
  const requestDigest = digest([externalId, String(expectedUnits), dueAt.toISOString()]);
  return db.$transaction(async tx => {
    // Only intent creation takes the run lock. Replays return the original public response.
    await tx.$queryRaw`SELECT id FROM runs WHERE id = ${runId}::uuid FOR NO KEY UPDATE`;
    const run = await tx.run.findUnique({ where: { id: runId } }) ?? fail(404, "NOT_FOUND");
    if (run.mode === "RECORDED_TESTNET") fail(403, "READ_ONLY");
    const instruction = {
      runId, mode: run.mode, network: run.networkId, destination: run.merchantG,
      asset: { code: run.assetCode, issuer: run.issuerG }, memoType: "text", amountState: "UNPAID"
    };
    const prior = await tx.idempotency.findUnique({ where: { runId_route_key: { runId, route, key } } });
    if (prior) {
      if (prior.requestDigest !== requestDigest) fail(409, "IDEMPOTENCY_CONFLICT");
      const saved = prior.responseBody as { id: string; memo: string; externalId: string; amount: string; dueAt: string };
      return { ...instruction, ...saved, dueAt: saved.dueAt.replace(".000Z", "Z") };
    }
    // An identical retry is valid even if the original deadline has now passed.
    if (dueAt <= createdAt) fail(422, "DUE_AT_NOT_FUTURE");
    if (await tx.paymentIntent.findUnique({ where: { runId_externalId: { runId, externalId } } })) {
      fail(409, "EXTERNAL_ID_EXISTS");
    }
    let memo: string;
    do {
      memo = randomBytes(12).toString("hex");
    } while (await tx.paymentIntent.findUnique({ where: { runId_memo: { runId, memo } } }));
    const { id } = await tx.paymentIntent.create({
      data: { runId, externalId, memo, expectedUnits, createdAt, dueAt }
    });
    await tx.intentSnapshot.create({
      data: { runId, intentId: id, computedAt: createdAt, rulesVersion: run.rulesVersion }
    });
    const body = {
      ...instruction, id, memo, externalId, amount: formatAmount(expectedUnits),
      dueAt: dueAt.toISOString().replace(".000Z", "Z")
    };
    await tx.idempotency.create({
      data: { runId, route, key, requestDigest, responseStatus: 201, responseBody: body, createdAt }
    });
    await tx.auditEvent.create({
      data: { runId, actor: input.actor ?? "merchant", action: "INTENT_CREATED", entityId: id, occurredAt: createdAt }
    });
    return body;
  }, transactionOptions);
}

export async function getIntent(db: Tx, runId: string, id: string) {
  const row = await db.paymentIntent.findUnique({
    where: { runId_id: { runId, id } }, include: { snapshot: true, run: true }
  }) ?? fail(404, "NOT_FOUND");
  if (!row.snapshot) fail(500, "MISSING_SNAPSHOT");
  return { ...row, snapshot: row.snapshot };
}

export async function summary(db: Tx, runId: string) {
  // Subtract per intent before summing. The two sides of a discrepancy never cancel.
  const [row] = await db.$queryRaw<{
    expected: string; received: string; outstanding: string; excess: string; missing: boolean;
  }[]>`
    SELECT COALESCE(sum(i.expected_units),0)::text AS expected,
           COALESCE(sum(s.received_units),0)::text AS received,
           COALESCE(sum(greatest(i.expected_units - s.received_units,0)),0)::text AS outstanding,
           COALESCE(sum(greatest(s.received_units - i.expected_units,0)),0)::text AS excess,
           bool_or(i.id IS NOT NULL AND s.intent_id IS NULL) AS missing
      FROM runs r LEFT JOIN payment_intents i ON i.run_id = r.id
      LEFT JOIN intent_snapshots s ON s.run_id = i.run_id AND s.intent_id = i.id
     WHERE r.id = ${runId}::uuid GROUP BY r.id`;
  if (!row) fail(404, "NOT_FOUND");
  if (row.missing) fail(500, "MISSING_SNAPSHOT");
  return {
    expectedUnits: BigInt(row.expected), receivedUnits: BigInt(row.received),
    outstandingUnits: BigInt(row.outstanding), excessUnits: BigInt(row.excess)
  };
}

export async function allocationTotals(tx: Tx, runId: string, ids: string[]) {
  const rows = await tx.$queryRaw<{ id: string; received: string; timely: string }[]>`
    SELECT a.intent_id AS id, sum(o.units)::text AS received,
           COALESCE(sum(o.units) FILTER (WHERE c.closed_at <= i.due_at),0)::text AS timely
      FROM allocations a
      JOIN payment_intents i ON (i.run_id,i.id) = (a.run_id,a.intent_id)
      JOIN observations o ON (o.run_id,o.id) = (a.run_id,a.observation_id)
      JOIN tx_checks c ON (c.run_id,c.hash) = (o.run_id,o.tx_hash)
     WHERE a.run_id = ${runId}::uuid AND a.intent_id = ANY(${ids}::uuid[])
     GROUP BY a.intent_id`;
  return new Map(rows.map(row => [row.id, { received: BigInt(row.received), timely: BigInt(row.timely) }]));
}

export type Delivery = {
  runId: string; intentId?: string; event: CheckedTransaction; observedAt: Date;
  provider: string; envelopeXdr?: string; feeBump?: boolean;
};

// Internal verified adapter input. The settlement and job completion can share a transaction.
export async function record(db: PrismaClient, delivery: Delivery) {
  return db.$transaction(tx => recordInTransaction(tx, delivery), transactionOptions);
}

export async function recordInTransaction(tx: Tx, delivery: Delivery) {
  const { runId, event, observedAt, provider, envelopeXdr, feeBump } = delivery;
  const { hash } = event;
  if (event.runId !== runId) fail(404, "NOT_FOUND");
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${runId + ":" + hash}, 0))`;
  const run = await tx.run.findUnique({ where: { id: runId } }) ?? fail(404, "NOT_FOUND");
  if (event.mode !== run.mode) fail(404, "NOT_FOUND");
  if (run.rulesVersion !== "v1") fail(409, "UNKNOWN_RULES");

  const memo = event.status === "SUCCESS" && event.memo?.type === "text" ? event.memo.value : null;
  const owner = !delivery.intentId && memo
    ? await tx.paymentIntent.findUnique({ where: { runId_memo: { runId, memo } }, select: { id: true } })
    : null;
  const intentId = delivery.intentId ?? owner?.id;
  if (intentId) {
    await tx.$queryRaw`SELECT id FROM payment_intents
      WHERE run_id = ${runId}::uuid AND id = ${intentId}::uuid FOR UPDATE`;
  }
  const row = intentId ? await getIntent(tx, runId, intentId) : null;
  const intent: PaymentIntent = {
    id: intentId ?? runId, runId, mode: run.mode, externalId: row?.externalId ?? "",
    destination: run.merchantG, asset: { code: run.assetCode, issuer: run.issuerG },
    expectedUnits: row?.expectedUnits ?? 1n, createdAt: row ? row.createdAt.getTime() / 1000 : 0,
    dueAt: row ? row.dueAt.getTime() / 1000 : 0, memo: row?.memo ?? ""
  };
  const asOf = Math.floor(observedAt.getTime() / 1000);
  const result = match(intent, event, asOf);
  const where = { runId_hash: { runId, hash } };
  const prior = await tx.txCheck.findUnique({ where });
  const stamp = event.status === "SUCCESS" ? fingerprint(event) : null;
  if (result.outcome === "NETWORK_MISMATCH" || result.outcome === "HASH_MISMATCH" ||
      (prior?.status === "SUCCESS" && stamp !== null && stamp !== prior.digest)) {
    const code = result.outcome === "NETWORK_MISMATCH" ? "NETWORK_MISMATCH" : "HASH_MISMATCH";
    await tx.run.update({ where: { id: runId }, data: { coverage: "NEEDS_RESYNC" } });
    await tx.auditEvent.create({
      data: { runId, actor: "verifier", action: code, entityId: intentId ?? runId, occurredAt: observedAt }
    });
    return code;
  }
  if (event.status === "SUCCESS" && event.memo?.type === "text" && row && event.memo.value !== row.memo) {
    const owner = await tx.paymentIntent.findUnique({
      where: { runId_memo: { runId, memo: event.memo.value } }
    });
    if (owner) return "REFERENCE_MISMATCH";
  }
  if (prior?.status === "SUCCESS") return "ALREADY_PROCESSED";
  if (result.outcome === "REFERENCE_MISMATCH") return result.outcome;
  const base = { runId, hash, provenance: event.mode, observedAt, provider };
  if (event.status !== "SUCCESS" || result.outcome === "UNVERIFIED") {
    const status = result.outcome;
    if (prior?.status !== status) {
      await tx.txCheck.upsert({ where, create: { ...base, status }, update: { status, observedAt, provider } });
    }
    return status;
  }
  const check = {
    ...base, status: event.status, digest: stamp, ledger: BigInt(event.ledger),
    applicationOrder: event.applicationOrder, closedAt: new Date(event.ledgerClosedAt * 1000),
    envelopeXdr: envelopeXdr ?? null, feeBump: feeBump ?? false
  };
  await tx.txCheck.upsert({ where, create: check, update: check });
  let linked = false;
  for (const op of result.observations) {
    if (!delivery.intentId && op.destination !== run.merchantG) continue;
    const accepted = op.disposition === "ACCEPTED" && intentId !== undefined;
    const linkedId = accepted || op.linkedReason ? intentId ?? null : null;
    const observation = await tx.observation.create({ data: {
      runId, txHash: hash, opIndex: op.opIndex, fromG: op.source, toG: op.destination,
      assetCode: op.asset.code, issuerG: op.asset.issuer, units: op.units, intentId: linkedId,
      memoType: event.memo?.type ?? "none", memo: event.memo?.type === "text" ? event.memo.value : null,
      disposition: op.disposition, reason: accepted ? null : op.disposition
    } });
    if (linkedId) linked = true;
    if (accepted && intentId) {
      await tx.allocation.create({
        data: { runId, observationId: observation.id, intentId, allocatedAt: observedAt }
      });
    } else if (op.destination === run.merchantG) {
      const item = await tx.exception.create({ data: {
        runId, observationId: observation.id, intentId: linkedId, code: op.disposition,
        dedupeKey: observation.id + ":" + op.disposition, openedAt: observedAt
      } });
      await auditReview(tx, item, { actor: "verifier", action: "EXCEPTION_OPENED", occurredAt: observedAt });
    }
  }
  if (!linked || !row || !intentId) return result.outcome;
  const { snapshot } = row;
  const sums = await allocationTotals(tx, runId, [intentId]);
  const { received, timely } = sums.get(intentId) ?? { received: 0n, timely: 0n };
  const computedAt = new Date(Math.max(snapshot.computedAt.getTime(), observedAt.getTime()));
  const amounts = assessAmounts(intent, received, timely, {
    asOf: run.mode === "LIVE_TESTNET" ? run.asOf.getTime() / 1000 : Math.floor(computedAt.getTime() / 1000),
    coverage: run.coverage
  });
  for (const code of amounts.amountReasons) {
    const dedupeKey = intentId + ":" + code;
    const where = { runId_dedupeKey: { runId, dedupeKey } };
    const before = await tx.exception.findUnique({ where });
    if (!before) {
      const item = await tx.exception.create({ data: { runId, intentId, code, dedupeKey, openedAt: computedAt } });
      await auditReview(tx, item, { actor: "verifier", action: "EXCEPTION_OPENED", occurredAt: observedAt });
    } else if (code === "OVERPAYMENT" && received > BigInt(snapshot.receivedUnits.toFixed(0))) {
      const item = await tx.exception.update({
        where, data: { status: "OPEN", version: { increment: 1 }, resolvedAt: null, reason: null }
      });
      await auditReview(tx, item, {
        actor: "verifier", action: before.status === "OPEN" ? "EXCEPTION_UPDATED" : "REOPENED",
        occurredAt: observedAt, before
      });
    }
  }
  if (received >= row.expectedUnits) {
    const blockers = await tx.exception.findMany({
      where: { runId, intentId, code: { in: ["SHORT_PAYMENT", "OVERDUE"] }, status: { in: ["OPEN", "ACKNOWLEDGED"] } }
    });
    for (const before of blockers) {
      const item = await tx.exception.update({
        where: { runId_id: { runId, id: before.id } },
        data: { status: "AUTO_RESOLVED", resolvedAt: computedAt, version: { increment: 1 } }
      });
      await auditReview(tx, item, { actor: "verifier", action: "AUTO_RESOLVED", occurredAt: observedAt, before });
    }
  }
  const next = await tx.intentSnapshot.update({
    where: { runId_intentId: { runId, intentId } },
    data: { receivedUnits: String(received), state: amounts.amountState, version: { increment: 1 }, computedAt }
  });
  await tx.auditEvent.create({ data: {
    runId, actor: "verifier", action: "RECONCILED", entityId: intentId, occurredAt: observedAt,
    before: { version: snapshot.version, received: snapshot.receivedUnits.toFixed(0) },
    after: { version: next.version, received: String(received), hash }
  } });
  return result.outcome;
}

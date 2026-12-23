import * as v1 from "@ssa/contracts/v1";
import { allocationTotals, summary, type Tx } from "@ssa/db";
import { currentCoverage, workerReady } from "@ssa/db/worker";
import { assessAmounts, canSuggestFulfillment, formatAmount } from "@ssa/domain";
import { reject } from "./security.ts";

const iso = (date: Date) => date.toISOString().replace(".000Z", "Z");
type Run = NonNullable<Awaited<ReturnType<Tx["run"]["findUnique"]>>>;

export function describeRun(row: Run) {
  return v1.run.parse({
    id: row.id, mode: row.mode, network: row.networkId, destination: row.merchantG,
    asset: { code: row.assetCode, issuer: row.issuerG }, startedAt: iso(row.startedAt),
    asOf: iso(row.asOf), coverage: row.coverage, rulesVersion: row.rulesVersion
  });
}

export async function listRuns(tx: Tx, query: Pick<v1.OrderQuery, "limit" | "cursor">, now: Date,
  pilotOrganizationId: string | null = null) {
  const { limit, cursor } = query;
  const where = { pilotOrganizationId };
  if (cursor && !await tx.run.findFirst({ where: { ...where, id: cursor }, select: { id: true } })) {
    reject(404, "NOT_FOUND");
  }
  const rows = await tx.run.findMany({
    where,
    orderBy: [{ startedAt: "desc" }, { id: "desc" }], take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {})
  });
  const items = [];
  for (const row of rows.slice(0, limit)) {
    items.push(describeRun({ ...row, coverage: await currentCoverage(tx, row, now) }));
  }
  return v1.runs.parse({
    items, asOf: iso(now),
    nextCursor: rows.length > limit ? rows[limit - 1]!.id : null
  });
}

async function scope(tx: Tx, id: string) {
  const row = await tx.run.findUnique({ where: { id } }) ?? reject(404, "NOT_FOUND");
  return describeRun({ ...row, coverage: await currentCoverage(tx, row, new Date()) });
}

export async function readSummary(tx: Tx, runId: string) {
  const run = await scope(tx, runId);
  const sums = await summary(tx, runId);
  const openCases = await tx.exception.count({ where: { runId, status: { in: ["OPEN", "ACKNOWLEDGED"] } } });
  return v1.summary.parse({
    runId, mode: run.mode, network: run.network, asset: run.asset, destination: run.destination,
    rulesVersion: run.rulesVersion, coverage: run.coverage, asOf: run.asOf,
    expected: formatAmount(sums.expectedUnits), received: formatAmount(sums.receivedUnits),
    outstanding: formatAmount(sums.outstandingUnits), excess: formatAmount(sums.excessUnits), openCases
  });
}

// Use the run clock so recorded payments stay on their original UTC ledger dates.
export async function readDashboard(tx: Tx, runId: string) {
  const totals = await readSummary(tx, runId);
  const dayMs = 86400000;
  const start = Date.parse(totals.asOf.slice(0, 10)) - 13 * dayMs;
  const rows = await tx.$queryRaw<{ day: string; units: string }[]>`
    SELECT to_char(c.closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, SUM(o.units)::text AS units
    FROM allocations a
    JOIN observations o ON o.run_id = a.run_id AND o.id = a.observation_id
    JOIN tx_checks c ON c.run_id = o.run_id AND c.hash = o.tx_hash
    WHERE a.run_id = ${runId}::uuid AND c.closed_at >= ${new Date(start)}
      AND c.closed_at < ${new Date(start + 14 * dayMs)}
    GROUP BY 1`;
  const values = new Map(rows.map(row => [row.day, row.units]));
  const daily = Array.from({ length: 14 }, (_, i) => {
    const day = new Date(start + i * dayMs).toISOString().slice(0, 10);
    return { day, amount: formatAmount(BigInt(values.get(day) ?? "0")) };
  });
  return v1.dashboard.parse({ ...totals, daily });
}

export async function readActivity(tx: Tx, runId: string, query: v1.ActivityQuery) {
  const run = await scope(tx, runId);
  const { limit, cursor, memo, txHash, opIndex, intentId } = query;
  const hash = txHash ? { startsWith: txHash } : undefined;
  const where = { runId, ...(hash && { txHash: hash }), ...(memo && { memo }), ...(intentId && { intentId }),
    ...(opIndex !== undefined && { opIndex }) };
  if (cursor && !await tx.observation.findFirst({ where: { ...where, id: cursor }, select: { id: true } })) {
    reject(404, "NOT_FOUND");
  }
  const rows = await tx.observation.findMany({
    where, orderBy: [{ check: { observedAt: "desc" } }, { id: "desc" }], take: limit + 1,
    ...(cursor ? { cursor: { runId_id: { runId, id: cursor } }, skip: 1 } : {}),
    include: { check: { select: { ledger: true, closedAt: true, observedAt: true } },
      intent: { select: { id: true, externalId: true } } }
  });
  const unassigned = await tx.$queryRaw<{ code: string; issuer: string | null; units: string; count: number }[]>`
    SELECT asset_code AS code, issuer_g AS issuer, SUM(units)::text AS units, COUNT(*)::int AS count
      FROM observations
      WHERE run_id = ${runId}::uuid AND intent_id IS NULL AND to_g = ${run.destination}
      GROUP BY asset_code, issuer_g ORDER BY asset_code, issuer_g`;
  const checks = await tx.verificationRequest.findMany({
    where: { runId, ...(hash && { txHash: hash }), ...(memo && { intent: { memo } }), ...(intentId && { intentId }) },
    orderBy: [{ requestedAt: "desc" }, { id: "desc" }], take: 10
  });
  const unconfirmed = memo || intentId || opIndex !== undefined ? [] : await tx.txCheck.findMany({
    where: { runId, status: { not: "SUCCESS" }, ...(hash && { hash }) },
    orderBy: [{ observedAt: "desc" }, { hash: "desc" }], take: 10,
    select: { hash: true, status: true, observedAt: true }
  });
  let source = null;
  if (run.mode === "LIVE_TESTNET") {
    const checkpoint = await tx.sourceCheckpoint.findUnique({ where: { runId_source: { runId, source: "horizon" } } });
    const pending = await tx.workItem.aggregate({
      where: { runId, kind: "VERIFY", discoveredAt: { not: null }, status: { not: "DONE" } },
      _count: true, _min: { discoveredAt: true }
    });
    source = {
      lastSuccess: checkpoint?.lastOkAt ? iso(checkpoint.lastOkAt) : null,
      lastAttempt: checkpoint?.lastAttemptAt ? iso(checkpoint.lastAttemptAt) : null,
      lastError: checkpoint?.lastErrorCode ?? null, workerReady: await workerReady(tx, new Date()),
      pending: pending._count, oldestPending: pending._min.discoveredAt ? iso(pending._min.discoveredAt) : null
    };
  }
  const page = rows.slice(0, limit);
  return v1.activity.parse({
    mode: run.mode, coverage: run.coverage, asOf: run.asOf, source,
    nextCursor: rows.length > limit ? page.at(-1)!.id : null,
    items: page.map(row => ({
      id: row.id, txHash: row.txHash, opIndex: row.opIndex, ledger: Number(row.check.ledger),
      closedAt: iso(row.check.closedAt!), observedAt: iso(row.check.observedAt),
      amount: formatAmount(row.units), asset: { code: row.assetCode, issuer: row.issuerG },
      disposition: row.disposition, reason: row.reason, memo: row.memo, order: row.intent
    })),
    unassigned: unassigned.map(row => ({
      asset: { code: row.code, issuer: row.issuer }, amount: formatAmount(BigInt(row.units)), operations: row.count
    })),
    checks: checks.map(row => ({
      checkId: row.id, intentId: row.intentId, txHash: row.txHash, status: row.status,
      result: row.result, requestedAt: iso(row.requestedAt)
    })),
    unconfirmed: unconfirmed.map(row => ({ txHash: row.hash, outcome: row.status, observedAt: iso(row.observedAt) }))
  });
}

export async function readOrders(tx: Tx, runId: string, query: v1.OrderQuery, id?: string) {
  const run = await scope(tx, runId);
  const { cursor, externalId, amountState, balance, limit } = query;
  const balanceStates = balance === "OUTSTANDING" ? ["UNPAID", "PARTIAL"] : balance === "EXCESS" ? ["OVERPAID"] : undefined;
  const states = balanceStates?.filter(state => !amountState || state === amountState) ?? (amountState ? [amountState] : undefined);
  const where = {
    runId, ...(id && { id }), ...(externalId && { externalId }),
    ...(states && { snapshot: { state: { in: states } } })
  };
  if (cursor && !await tx.paymentIntent.findFirst({ where: { ...where, id: cursor }, select: { id: true } })) {
    reject(404, "NOT_FOUND");
  }
  const rows = await tx.paymentIntent.findMany({
    where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: id ? 1 : limit + 1,
    ...(cursor ? { cursor: { runId_id: { runId, id: cursor } }, skip: 1 } : {}),
    include: { snapshot: true }
  });
  // Keep reads sequential on one repeatable-read connection and aggregate per page.
  const page = rows.slice(0, limit);
  const ids = page.map(row => row.id);
  const sums = await allocationTotals(tx, runId, ids);
  const cases = await tx.exception.findMany({
    where: { runId, intentId: { in: ids }, status: { in: ["OPEN", "ACKNOWLEDGED"] } },
    select: { intentId: true, code: true }
  });
  const items = page.map(row => {
    const snapshot = row.snapshot ?? reject(503, "MISSING_SNAPSHOT");
    const { received, timely } = sums.get(row.id) ?? { received: 0n, timely: 0n };
    const amounts = assessAmounts(
      { expectedUnits: row.expectedUnits, dueAt: row.dueAt.getTime() / 1000 }, received, timely,
      { asOf: snapshot.computedAt.getTime() / 1000, coverage: run.coverage }
    );
    if (snapshot.receivedUnits.toFixed(0) !== String(received) || amounts.amountState !== snapshot.state) {
      reject(503, "SNAPSHOT_MISMATCH");
    }
    const openReasons = [...new Set(cases.filter(item => item.intentId === row.id).map(item => item.code))].sort();
    return {
      runId, id: row.id, externalId: row.externalId, mode: run.mode, network: run.network,
      asset: run.asset, destination: run.destination, memoType: "text", memo: row.memo,
      createdAt: iso(row.createdAt), dueAt: iso(row.dueAt), updatedAt: iso(snapshot.computedAt),
      amountState: snapshot.state, coverage: run.coverage, version: snapshot.version,
      expected: formatAmount(row.expectedUnits), received: formatAmount(received),
      outstanding: formatAmount(amounts.outstandingUnits), excess: formatAmount(amounts.excessUnits),
      openReasons, reviewRequired: openReasons.length > 0, lateReceipt: amounts.lateReceipt,
      overdue: openReasons.includes("OVERDUE"),
      readyForReviewFreeFulfillment: canSuggestFulfillment(amounts, run.coverage, openReasons.length > 0)
    };
  });

  if (!id) return v1.orders.parse({
    items, asOf: run.asOf, nextCursor: rows.length > limit ? items.at(-1)!.id : null
  });
  if (!items[0]) reject(404, "NOT_FOUND");
  const history = await tx.auditEvent.findMany({
    where: { runId, entityId: id }, orderBy: { eventNo: "asc" },
    select: { eventNo: true, action: true, occurredAt: true }
  });
  const operations = await tx.observation.findMany({
    where: { runId, intentId: id },
    orderBy: [{ check: { ledger: "asc" } }, { check: { applicationOrder: "asc" } }, { opIndex: "asc" }, { txHash: "asc" }],
    include: { check: { select: { ledger: true, closedAt: true } } }
  });
  return v1.detail.parse({
    ...items[0],
    history: history.map(e => ({ eventNo: String(e.eventNo), action: e.action, occurredAt: iso(e.occurredAt) })),
    operations: operations.map(op => ({
      txHash: op.txHash, opIndex: op.opIndex, ledger: Number(op.check.ledger), closedAt: iso(op.check.closedAt!),
      amount: formatAmount(op.units), asset: { code: op.assetCode, issuer: op.issuerG }, disposition: op.disposition
    }))
  });
}

import * as v1 from "@ssa/contracts/v1";
import { allocationTotals, summary, type Tx } from "@ssa/db";
import { currentCoverage } from "@ssa/db/worker";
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

export async function listRuns(tx: Tx, query: Pick<v1.OrderQuery, "limit" | "cursor">, now: Date) {
  const { limit, cursor } = query;
  const rows = await tx.run.findMany({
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

export async function readOrders(tx: Tx, runId: string, query: v1.OrderQuery, id?: string) {
  const run = await scope(tx, runId);
  const { cursor, externalId, amountState, limit } = query;
  const where = {
    runId, ...(id && { id }), ...(externalId && { externalId }),
    ...(amountState && { snapshot: { state: amountState } })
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

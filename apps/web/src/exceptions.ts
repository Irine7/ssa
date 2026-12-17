import { reviewCases, reviewDetail, type ReviewQuery } from "@ssa/contracts/review";
import { type Tx } from "@ssa/db";
import { automaticallyClosed } from "@ssa/db/review";
import { formatAmount } from "@ssa/domain";
import { reject } from "./security.ts";

const iso = (date: Date) => date.toISOString().replace(".000Z", "Z");

export async function readExceptions(tx: Tx, runId: string, query: ReviewQuery, id?: string) {
  const run = await tx.run.findUnique({ where: { id: runId }, select: { mode: true, asOf: true } });
  if (!run) reject(404, "NOT_FOUND");
  const { status, code, externalId, cursor, limit } = query;
  const where = {
    runId,
    ...(id ? { id } : {
      ...(status === "ACTIVE" ? { status: { in: ["OPEN", "ACKNOWLEDGED"] } }
        : status === "ALL" ? {} : { status }),
      ...(code ? { code } : {}),
      ...(externalId ? { intent: { externalId } } : {})
    })
  };
  if (cursor && !await tx.exception.findFirst({ where: { ...where, id: cursor }, select: { id: true } })) {
    reject(404, "NOT_FOUND");
  }

  const rows = await tx.exception.findMany({
    where, orderBy: [{ openedAt: "desc" }, { id: "desc" }], take: id ? 1 : limit + 1,
    ...(cursor ? { cursor: { runId_id: { runId, id: cursor } }, skip: 1 } : {})
  });
  const page = rows.slice(0, limit);
  const intentIds = page.flatMap(item => item.intentId ? [item.intentId] : []);
  const observationIds = page.flatMap(item => item.observationId ? [item.observationId] : []);
  const orders = intentIds.length ? await tx.paymentIntent.findMany({
    where: { runId, id: { in: intentIds } }, include: { snapshot: true }
  }) : [];
  const observations = observationIds.length ? await tx.observation.findMany({
    where: { runId, id: { in: observationIds } },
    select: { id: true, txHash: true, opIndex: true, units: true, assetCode: true, issuerG: true }
  }) : [];
  const readOnly = run.mode === "RECORDED_TESTNET";
  const items = page.map(item => {
    const order = orders.find(row => row.id === item.intentId);
    const payment = observations.find(row => row.id === item.observationId);
    if (item.intentId && !order?.snapshot) reject(503, "MISSING_SNAPSHOT");
    return {
      id: item.id, runId, status: item.status, code: item.code, version: item.version,
      openedAt: iso(item.openedAt), resolvedAt: item.resolvedAt ? iso(item.resolvedAt) : null,
      canAcknowledge: !readOnly && item.status === "OPEN",
      canResolve: !readOnly && item.status === "ACKNOWLEDGED" && !automaticallyClosed(item.code),
      order: order?.snapshot ? {
        id: order.id, externalId: order.externalId, dueAt: iso(order.dueAt), expected: formatAmount(order.expectedUnits),
        amountState: order.snapshot.state, received: formatAmount(BigInt(order.snapshot.receivedUnits.toFixed(0)))
      } : null,
      payment: payment ? {
        txHash: payment.txHash, opIndex: payment.opIndex, amount: formatAmount(payment.units),
        asset: { code: payment.assetCode, issuer: payment.issuerG }
      } : null
    };
  });

  if (!id) return reviewCases.parse({ items, asOf: iso(run.asOf), nextCursor: rows.length > limit ? items.at(-1)?.id : null });
  if (!items[0]) reject(404, "NOT_FOUND");
  const history = await tx.auditEvent.findMany({
    where: { runId, entityId: id }, orderBy: { eventNo: "asc" },
    select: { eventNo: true, action: true, actor: true, reason: true, occurredAt: true, after: true }
  });
  return reviewDetail.parse({
    ...items[0],
    history: history.map(({ eventNo, action, actor, reason, occurredAt, after }) => {
      const state = after && typeof after === "object" && !Array.isArray(after) ? after : {};
      return {
        eventNo: String(eventNo), action, actor, reason, occurredAt: iso(occurredAt),
        status: state.status ?? null, version: state.version ?? null
      };
    })
  });
}

import type { PrismaClient } from "../generated/client.ts";
import { transactionOptions } from "./index.ts";
import { auditReview, automaticallyClosed } from "./review-policy.ts";

export { automaticallyClosed } from "./review-policy.ts";

function reject(status: number, code: string): never {
  throw Object.assign(new Error(code), { status, code });
}

export function changeReview(
  db: PrismaClient, runId: string, id: string,
  input: { action: "ACK" | "RESOLVE"; reason: string; expectedVersion: number },
  now: Date
) {
  return db.$transaction(async tx => {
    const where = { runId_id: { runId, id } };
    const scoped = await tx.exception.findUnique({ where, select: { intentId: true, run: { select: { mode: true } } } });
    if (!scoped) reject(404, "NOT_FOUND");
    if (scoped.run.mode === "RECORDED_TESTNET") reject(403, "READ_ONLY");

    // Settlement and deadline recalculation lock the intent before touching its cases.
    if (scoped.intentId) {
      await tx.$queryRaw`SELECT id FROM payment_intents
        WHERE run_id = ${runId}::uuid AND id = ${scoped.intentId}::uuid FOR UPDATE`;
    }
    await tx.$queryRaw`SELECT id FROM exceptions WHERE run_id = ${runId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const before = await tx.exception.findUnique({ where }) ?? reject(404, "NOT_FOUND");
    if (before.version !== input.expectedVersion) reject(409, "VERSION_CONFLICT");
    const ack = input.action === "ACK";
    if (!ack && automaticallyClosed(before.code)) reject(409, "AUTO_RESOLVE_ONLY");
    if (before.status !== (ack ? "OPEN" : "ACKNOWLEDGED")) reject(409, "INVALID_REVIEW_TRANSITION");

    const next = await tx.exception.update({
      where,
      data: { status: ack ? "ACKNOWLEDGED" : "RESOLVED", version: { increment: 1 },
        reason: input.reason, resolvedAt: ack ? null : now }
    });
    if (before.intentId) {
      await tx.intentSnapshot.update({
        where: { runId_intentId: { runId, intentId: before.intentId } },
        data: { version: { increment: 1 } }
      });
    }
    await auditReview(tx, next, { actor: "operator", action: input.action, occurredAt: now, reason: input.reason, before });
    return next;
  }, transactionOptions);
}

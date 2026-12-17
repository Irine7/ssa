import type { Tx } from "./index.ts";

export function automaticallyClosed(code: string) {
  return code === "SHORT_PAYMENT" || code === "OVERDUE";
}

type ReviewState = { status: string; version: number };
type AuditItem = ReviewState & { runId: string; id: string };

export function auditReview(tx: Tx, item: AuditItem, input: {
  actor: "operator" | "verifier" | "worker";
  action: "EXCEPTION_OPENED" | "ACK" | "RESOLVE" | "AUTO_RESOLVED" | "REOPENED" | "EXCEPTION_UPDATED";
  occurredAt: Date;
  before?: ReviewState;
  reason?: string;
}) {
  const { actor, action, occurredAt, before, reason } = input;
  return tx.auditEvent.create({
    data: {
      runId: item.runId, entityId: item.id, actor, action, occurredAt,
      ...(before ? { before: { status: before.status, version: before.version } } : {}),
      after: { status: item.status, version: item.version },
      reason: reason ?? null
    }
  });
}

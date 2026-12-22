import { parseAmount } from "@ssa/domain";
import { z } from "zod";
import { evidence } from "./evidence-schema.ts";
import { detail, id, run } from "./v1.ts";

export const auditLimits = { ledgers: 60, transactions: 3000, requests: 40, milliseconds: 30_000,
  networkBytes: 32 * 1024 * 1024, documentBytes: 2 * 1024 * 1024 } as const;
const hash = evidence.shape.digest;
const instant = run.shape.asOf;
const uint = z.int().nonnegative().max(0xffffffff);
const positiveInt = uint.positive();
const units = z.string().regex(/^(0|[1-9][0-9]{0,37})$/);
const auditVersion = {
  schemaVersion: z.literal(1), scopeVersion: z.literal("testnet-classic-payments/v1")
};
export const ledgerAnchor = z.strictObject({ sequence: positiveInt, hash, closedAt: instant });
const window = { fromLedger: ledgerAnchor, toLedger: ledgerAnchor, cutoffTime: instant };
const context = {
  intentId: id, externalId: detail.shape.externalId, destination: detail.shape.destination,
  asset: detail.shape.asset, memoType: detail.shape.memoType, memo: detail.shape.memo,
  expected: detail.shape.expected.refine(value => {
    try { parseAmount(value); return true; } catch { return false; }
  }),
  createdAt: detail.shape.createdAt, dueAt: detail.shape.dueAt, rulesVersion: run.shape.rulesVersion
};
export function consistentWindow(value: { fromLedger: LedgerAnchor; toLedger: LedgerAnchor; cutoffTime: string }) {
  const { fromLedger: from, toLedger: to, cutoffTime } = value;
  return from.sequence <= to.sequence && to.sequence - from.sequence < auditLimits.ledgers &&
    cutoffTime === to.closedAt && (from.sequence === to.sequence
      ? from.hash === to.hash && from.closedAt === to.closedAt
      : from.closedAt < to.closedAt && from.hash !== to.hash);
}
export const auditRequestPayload = z.strictObject({ ...auditVersion, type: z.literal("audit-request"),
  ...context, requestId: id, network: run.shape.network, ...window });
export const auditRequest = auditRequestPayload.extend({ requestDigest: hash }).refine(value =>
  consistentWindow(value) && value.fromLedger.closedAt <= value.createdAt && value.createdAt <= value.cutoffTime &&
  value.createdAt < value.dueAt && value.destination !== value.asset.issuer);
export const auditEvidence = z.strictObject({
  ...auditVersion, type: z.literal("audit-evidence"), ...window,
  provenance: z.enum(["OBSERVATION_PROJECTION", "TRAINING_OMITTED_OPERATION"]),
  evidence: evidence.extend({
    operations: evidence.shape.operations.max(auditLimits.transactions),
    transactions: evidence.shape.transactions.max(auditLimits.transactions),
    exceptions: evidence.shape.exceptions.max(auditLimits.transactions)
  }), digest: hash
}).refine(consistentWindow);
export const auditOperation = evidence.shape.operations.element.omit({ allocated: true });
const operationKey = auditOperation.pick({ txHash: true, opIndex: true });
export const auditReason = z.enum([
  "INVALID_DOCUMENT", "UNSUPPORTED_VERSION", "DIGEST_MISMATCH", "INTENT_MISMATCH", "LOCAL_MISMATCH",
  "STALE_SNAPSHOT", "OUTSIDE_SCOPE", "UNVERIFIED_SNAPSHOT", "UNSUPPORTED_RELEVANT", "MISSING_OPERATION",
  "UNEXPECTED_OPERATION", "DIFFERING_FIELDS", "CONTRACT_UNVERIFIED", "ANCHOR_MISMATCH", "HISTORY_UNAVAILABLE",
  "NETWORK_MISMATCH", "PROVIDER_UNAVAILABLE", "RATE_LIMITED", "TIME_LIMIT", "SIZE_LIMIT", "REQUEST_LIMIT",
  "TRANSACTION_LIMIT", "LEDGER_GAP", "TRANSACTION_GAP", "CURSOR_STALLED", "TRANSACTION_CONFLICT",
  "RECEIPTS_UNAVAILABLE", "RECEIPT_MISMATCH"
]);
export const auditResult = z.strictObject({
  ...auditVersion, type: z.literal("audit-result"), rulesVersion: run.shape.rulesVersion,
  network: run.shape.network, ...window, requestDigest: hash, evidenceDigest: hash.nullable(), mode: run.shape.mode,
  verifiedAt: instant, localConsistency: z.enum(["LOCAL_MATCH", "LOCAL_MISMATCH"]),
  receiptVerification: z.enum(["NETWORK_CONFIRMED", "NETWORK_UNAVAILABLE", "NETWORK_MISMATCH"]),
  intentComparison: z.enum(["MATCH", "MISMATCH", "UNVERIFIED"]),
  snapshotComparison: z.enum(["SAME_CUTOFF", "STALE_SNAPSHOT", "OUTSIDE_SCOPE", "UNVERIFIED"]),
  rangeCoverage: z.enum(["OBSERVED_RANGE_COMPLETE", "INCOMPLETE", "NOT_RUN"]),
  auditOutcome: z.enum(["MATCH", "MISMATCH", "INCONCLUSIVE"]),
  reasons: z.array(auditReason), progress: z.strictObject({
    ledgers: uint, expectedTransactions: uint, observedTransactions: uint, pages: uint, requests: uint, bytes: uint,
    providerRange: z.strictObject({ oldestLedger: positiveInt, latestLedger: positiveInt })
      .refine(range => range.oldestLedger <= range.latestLedger).optional()
  }),
  observedAmounts: z.strictObject({ expectedUnits: units, receivedUnits: units, outstandingUnits: units,
    excessUnits: units, onTimeUnits: units, amountState: detail.shape.amountState, lateReceipt: z.boolean() }),
  differences: z.strictObject({
    missingOperations: z.array(auditOperation), unexpectedOperations: z.array(auditOperation),
    differingFields: z.array(z.string()), newOperations: z.array(auditOperation),
    unhandledRelevantOperations: z.array(operationKey.extend({ ledger: positiveInt })),
    excludedOperations: z.array(operationKey.extend({ ledger: positiveInt,
      reason: z.enum(["UNKNOWN_MEMO", "MISSING_MEMO", "FAILED"]) }))
  }),
  timings: z.strictObject({ startedAt: instant, finishedAt: instant, scanMs: uint, receiptMs: uint }),
  digest: hash
});

export type LedgerAnchor = z.infer<typeof ledgerAnchor>;
export type AuditRequest = z.infer<typeof auditRequest>;
export type AuditEvidence = z.infer<typeof auditEvidence>;
export type AuditOperation = z.infer<typeof auditOperation>;
export type AuditReason = z.infer<typeof auditReason>;
export type AuditResult = z.infer<typeof auditResult>;

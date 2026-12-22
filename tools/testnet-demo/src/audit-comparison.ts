import { isDeepStrictEqual } from "node:util";
import {
  auditResult, sealAuditEvidence, type AuditOperation,
  type AuditReason, type AuditRequest, type AuditResult
} from "@ssa/contracts/audit";
import { canonicalDigest, compareEvidenceOperations, evidenceDigest, type Evidence } from "@ssa/contracts/evidence";
import { assessAmounts, canSuggestFulfillment, formatAmount } from "@ssa/domain";
import { auditIntent, auditVersion, compareSnapshot, inside, intentDifferences, readAuditEvidence, seconds } from "./audit-input.ts";
import { verifyEvidence } from "./verify-evidence.ts";

export { auditIntent, auditVersion, compareSnapshot, intentDifferences, readAuditEvidence, readAuditRequest, seconds, utc } from "./audit-input.ts";

type Operations = AuditResult["differences"];
const key = (operation: Pick<AuditOperation, "txHash" | "opIndex">) =>
  operation.txHash + ":" + operation.opIndex;

function amounts(request: AuditRequest, operations: readonly AuditOperation[]) {
  const intent = auditIntent(request);
  let receivedUnits = 0n;
  let onTimeUnits = 0n;
  for (const op of operations) {
    if (op.disposition !== "ACCEPTED") continue;
    const units = BigInt(op.units);
    receivedUnits += units;
    if (op.closedAt <= request.dueAt) onTimeUnits += units;
  }
  const assessment = assessAmounts(intent, receivedUnits, onTimeUnits, { asOf: seconds(request.cutoffTime), coverage: "READY" });
  return { assessment, receivedUnits, onTimeUnits, expectedUnits: intent.expectedUnits };
}

export function compareAudit(
  request: AuditRequest, input: ReturnType<typeof readAuditEvidence> | null,
  scan: { operations: AuditOperation[]; rangeCoverage: AuditResult["rangeCoverage"]; reasons: AuditReason[];
    unhandledRelevantOperations: Operations["unhandledRelevantOperations"]; excludedOperations: Operations["excludedOperations"] },
  receiptVerification: AuditResult["receiptVerification"]
) {
  const doc = input?.doc;
  const observed = scan.operations.filter(op => inside(request, op)).sort(compareEvidenceOperations);
  const { assessment, receivedUnits, onTimeUnits, expectedUnits } = amounts(request, observed);
  const observedAmounts = {
    expectedUnits: String(expectedUnits), receivedUnits: String(receivedUnits),
    outstandingUnits: String(assessment.outstandingUnits), excessUnits: String(assessment.excessUnits),
    onTimeUnits: String(onTimeUnits), amountState: auditResult.shape.observedAmounts.shape.amountState.parse(assessment.amountState),
    lateReceipt: assessment.lateReceipt
  };
  const differences: Operations = {
    missingOperations: [], unexpectedOperations: [], differingFields: doc ? intentDifferences(request, doc) : [],
    newOperations: [], unhandledRelevantOperations: scan.unhandledRelevantOperations,
    excludedOperations: scan.excludedOperations
  };
  const intentComparison = !doc ? "UNVERIFIED" : differences.differingFields.length ? "MISMATCH" : "MATCH";
  const snapshotComparison = doc && input ? compareSnapshot(request, doc, input.wrapped) : "UNVERIFIED";
  const complete = scan.rangeCoverage === "OBSERVED_RANGE_COMPLETE";
  const reasons = new Set(scan.reasons);
  const invalidEvidence = !doc && !reasons.has("UNSUPPORTED_VERSION");
  if (invalidEvidence) reasons.add("LOCAL_MISMATCH");
  if (intentComparison === "MISMATCH") reasons.add("INTENT_MISMATCH");
  if (snapshotComparison === "STALE_SNAPSHOT") reasons.add("STALE_SNAPSHOT");
  if (snapshotComparison === "OUTSIDE_SCOPE") reasons.add("OUTSIDE_SCOPE");
  if (snapshotComparison === "UNVERIFIED") reasons.add("UNVERIFIED_SNAPSHOT");
  if (receiptVerification === "NETWORK_UNAVAILABLE") reasons.add("RECEIPTS_UNAVAILABLE");
  if (receiptVerification === "NETWORK_MISMATCH") reasons.add("RECEIPT_MISMATCH");
  if (scan.unhandledRelevantOperations.length) reasons.add("UNSUPPORTED_RELEVANT");
  if (doc && intentComparison === "MATCH" && snapshotComparison === "STALE_SNAPSHOT") {
    differences.newOperations = observed.filter(op => op.closedAt > doc.asOf);
  }
  if (doc && intentComparison === "MATCH" && snapshotComparison === "SAME_CUTOFF") {
    const reported = new Map(doc.operations.map(({ allocated: _allocated, ...op }) => [key(op), op]));
    for (const op of observed) {
      const previous = reported.get(key(op));
      if (!previous) differences.missingOperations.push(op);
      else if (!isDeepStrictEqual(previous, op)) differences.differingFields.push("operation." + key(op));
      reported.delete(key(op));
    }
    if (complete) {
      differences.unexpectedOperations = [...reported.values()];
      const result = {
        received: formatAmount(receivedUnits), outstanding: formatAmount(assessment.outstandingUnits),
        excess: formatAmount(assessment.excessUnits), amountState: assessment.amountState, lateReceipt: assessment.lateReceipt
      };
      for (const field of Object.keys(result) as (keyof typeof result)[]) {
        if (result[field] !== doc.result[field]) differences.differingFields.push("result." + field);
      }
    }
    if (differences.missingOperations.length) reasons.add("MISSING_OPERATION");
    if (differences.unexpectedOperations.length) reasons.add("UNEXPECTED_OPERATION");
    if (differences.differingFields.length) reasons.add("DIFFERING_FIELDS");
  }
  const mismatch = invalidEvidence || intentComparison === "MISMATCH" || receiptVerification === "NETWORK_MISMATCH" ||
    reasons.has("ANCHOR_MISMATCH") || reasons.has("NETWORK_MISMATCH") || reasons.has("MISSING_OPERATION") ||
    reasons.has("UNEXPECTED_OPERATION") || reasons.has("DIFFERING_FIELDS");
  const auditOutcome = mismatch ? "MISMATCH" : complete && snapshotComparison === "SAME_CUTOFF" &&
    receiptVerification === "NETWORK_CONFIRMED" && !reasons.size ? "MATCH" : "INCONCLUSIVE";
  return { intentComparison, snapshotComparison, auditOutcome, reasons: [...reasons].sort(), differences, observedAmounts } as const;
}

function projectionCaseId(label: string, order: string) {
  const hash = canonicalDigest({ label, order });
  return hash.slice(0, 8) + "-" + hash.slice(8, 12) + "-4" + hash.slice(13, 16) +
    "-8" + hash.slice(17, 20) + "-" + hash.slice(20, 32);
}

export function boundedSnapshot(source: Evidence, request: AuditRequest, omitHash?: string) {
  const doc = verifyEvidence(source);
  if (intentDifferences(request, doc).length || doc.mode === "SYNTHETIC" || doc.coverage !== "READY" ||
      doc.asOf < request.cutoffTime || doc.exceptions.some(item => item.status === "ACKNOWLEDGED" || item.status === "RESOLVED")) {
    throw new Error("PROJECTION_SOURCE_UNAVAILABLE");
  }
  const candidates = doc.operations.filter(op => inside(request, op));
  if (omitHash && candidates.filter(op => op.txHash === omitHash && op.allocated).length !== 1) {
    throw new Error("TRAINING_OPERATION_NOT_FOUND");
  }
  if (omitHash && candidates.filter(op => op.txHash === omitHash).length !== 1) throw new Error("TRAINING_TRANSACTION_NOT_SINGLE");
  const operations = candidates.filter(op => op.txHash !== omitHash);
  const keys = new Set(operations.map(key));
  const hashes = new Set(operations.map(op => op.txHash));
  const transactions = doc.transactions.filter(tx => hashes.has(tx.txHash));
  const { assessment, receivedUnits } = amounts(request, operations);
  const exceptions: Evidence["exceptions"] = doc.exceptions.filter(item => item.operation && keys.has(key(item.operation)));
  for (const reason of assessment.amountReasons) {
    const item = doc.exceptions.find(item => !item.operation && item.code === reason && item.status === "OPEN" &&
      item.openedAt <= request.cutoffTime && (reason !== "OVERDUE" || item.openedAt > doc.order.dueAt));
    exceptions.push(item ?? {
      id: projectionCaseId(reason, doc.order.id), code: reason, status: "OPEN", version: 1,
      openedAt: request.cutoffTime, resolvedAt: null, operation: null
    });
  }
  exceptions.sort((a, b) => a.id.localeCompare(b.id));
  const openReasons = [...new Set(exceptions.map(item => item.code))].sort();
  const { digest: _digest, ...sourcePayload } = doc;
  const payload = {
    ...sourcePayload, asOf: request.cutoffTime, operations, transactions, exceptions,
    result: { received: formatAmount(receivedUnits), outstanding: formatAmount(assessment.outstandingUnits),
      excess: formatAmount(assessment.excessUnits), amountState: auditResult.shape.observedAmounts.shape.amountState.parse(assessment.amountState),
      lateReceipt: assessment.lateReceipt, overdue: assessment.overdue, openReasons,
      reviewRequired: !!openReasons.length,
      readyForReviewFreeFulfillment: canSuggestFulfillment(assessment, doc.coverage, !!openReasons.length)
    }
  };
  const projected = verifyEvidence({ ...payload, digest: evidenceDigest(payload) });
  return sealAuditEvidence({
    ...auditVersion, type: "audit-evidence", fromLedger: request.fromLedger, toLedger: request.toLedger,
    cutoffTime: request.cutoffTime, provenance: omitHash ? "TRAINING_OMITTED_OPERATION" : "OBSERVATION_PROJECTION", evidence: projected
  });
}

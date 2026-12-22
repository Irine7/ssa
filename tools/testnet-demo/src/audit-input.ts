import { auditEvidence, auditRequest, type AuditEvidence, type AuditOperation,
  type AuditRequest, type AuditResult } from "@ssa/contracts/audit-schema";
import { canonicalJson } from "@ssa/contracts/canonical-json";
import type { Evidence } from "@ssa/contracts/evidence-schema";
import { parseAmount, type PaymentIntent } from "@ssa/domain";
import { validAccount } from "@ssa/stellar/decoder";
import { auditDigest } from "./audit-digest.ts";
import { verifyEvidence } from "./verify-evidence.ts";

export const auditVersion = { schemaVersion: 1, scopeVersion: "testnet-classic-payments/v1" } as const;
export const seconds = (value: string) => Date.parse(value) / 1000;
export const utc = (value: number) => new Date(value * 1000).toISOString().replace(".000Z", "Z");

function checkVersion(input: unknown, type: AuditRequest["type"] | AuditEvidence["type"]) {
  if (input === null || typeof input !== "object" || !("type" in input) || input.type !== type) {
    throw new Error("INVALID_DOCUMENT");
  }
  if (!("schemaVersion" in input) || input.schemaVersion !== 1 ||
      !("scopeVersion" in input) || input.scopeVersion !== auditVersion.scopeVersion) {
    throw new Error("UNSUPPORTED_VERSION");
  }
}

export function readAuditRequest(input: unknown) {
  checkVersion(input, "audit-request");
  const { requestDigest, ...request } = auditRequest.parse(input);
  if (auditDigest(request) !== requestDigest) throw new Error("DIGEST_MISMATCH");
  if (!validAccount(request.destination) || !validAccount(request.asset.issuer)) throw new Error("INVALID_DOCUMENT");
  return { ...request, requestDigest };
}

export function readAuditEvidence(input: unknown) {
  if (input !== null && typeof input === "object" && "type" in input) {
    checkVersion(input, "audit-evidence");
    const wrapped = auditEvidence.parse(input);
    const { digest, ...payload } = wrapped;
    if (auditDigest(payload) !== digest) throw new Error("DIGEST_MISMATCH");
    return { doc: verifyEvidence(wrapped.evidence), wrapped };
  }
  if (input !== null && typeof input === "object" && "schemaVersion" in input && input.schemaVersion !== 1) {
    throw new Error("UNSUPPORTED_VERSION");
  }
  return { doc: verifyEvidence(input), wrapped: null };
}

export function auditIntent(request: AuditRequest): PaymentIntent {
  return {
    id: request.intentId, externalId: request.externalId, runId: request.requestId, mode: "LIVE_TESTNET",
    destination: request.destination, asset: request.asset, memo: request.memo,
    expectedUnits: parseAmount(request.expected), createdAt: seconds(request.createdAt), dueAt: seconds(request.dueAt)
  };
}

export function intentDifferences(request: AuditRequest, doc: Evidence) {
  const { order } = doc;
  const expected = {
    id: request.intentId, externalId: request.externalId, destination: request.destination, asset: request.asset,
    memoType: request.memoType, memo: request.memo, expected: request.expected, createdAt: request.createdAt, dueAt: request.dueAt
  };
  const fields = (Object.keys(expected) as (keyof typeof expected)[])
    .filter(field => field === "asset"
      ? canonicalJson(expected.asset) !== canonicalJson(order.asset)
      : expected[field] !== order[field])
    .map(field => "order." + field);
  if (doc.networkId !== request.network) fields.push("network");
  if (doc.rulesVersion !== request.rulesVersion) fields.push("rulesVersion");
  return fields;
}

function sameAnchor(a: AuditRequest["fromLedger"], b: AuditRequest["fromLedger"]) {
  return a.sequence === b.sequence && a.hash === b.hash && a.closedAt === b.closedAt;
}

export function inside(request: Pick<AuditRequest, "fromLedger" | "toLedger">, op: Pick<AuditOperation, "ledger" | "closedAt">) {
  return op.ledger >= request.fromLedger.sequence && op.ledger <= request.toLedger.sequence &&
    op.closedAt >= request.fromLedger.closedAt && op.closedAt <= request.toLedger.closedAt;
}

export function compareSnapshot(
  request: AuditRequest, doc: Evidence, wrapped: AuditEvidence | null
): AuditResult["snapshotComparison"] {
  if (wrapped && (!sameAnchor(wrapped.fromLedger, request.fromLedger) || doc.asOf !== wrapped.cutoffTime ||
      doc.operations.some(op => !inside(wrapped, op)))) return "OUTSIDE_SCOPE";
  if (doc.asOf < request.cutoffTime) {
    return wrapped && wrapped.toLedger.sequence >= request.toLedger.sequence ? "OUTSIDE_SCOPE" : "STALE_SNAPSHOT";
  }
  if (doc.asOf > request.cutoffTime || (wrapped && !sameAnchor(wrapped.toLedger, request.toLedger))) return "OUTSIDE_SCOPE";
  return wrapped ? "SAME_CUTOFF" : "UNVERIFIED";
}

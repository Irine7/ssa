import { canonicalDigest } from "./evidence.ts";
import { auditEvidence, auditRequest, auditRequestPayload, auditResult,
  type AuditEvidence, type AuditRequest, type AuditResult } from "./audit-schema.ts";

export * from "./audit-schema.ts";

export function sealAuditRequest(payload: Omit<AuditRequest, "requestDigest">) {
  const body = auditRequestPayload.parse(payload);
  return auditRequest.parse({ ...body, requestDigest: canonicalDigest(body) });
}

export function sealAuditEvidence(payload: Omit<AuditEvidence, "digest">) {
  return auditEvidence.parse({ ...payload, digest: canonicalDigest(payload) });
}

export function sealAuditResult(payload: Omit<AuditResult, "digest">) {
  return auditResult.parse({ ...payload, digest: canonicalDigest(payload) });
}

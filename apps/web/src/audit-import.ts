import { auditEvidence, auditLimits, auditRequest, auditResult,
  type AuditEvidence, type AuditRequest, type AuditResult } from "@ssa/contracts/audit-schema";
import { canonicalJson, parseEvidenceJson } from "@ssa/contracts/canonical-json";

export type AuditFiles = { request: AuditRequest; evidence: AuditEvidence; result: AuditResult };

async function digest(payload: object) {
  const bytes = new TextEncoder().encode(canonicalJson(payload));
  const sum = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(sum), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function readFile(file: File) {
  if (file.size === 0 || file.size > auditLimits.documentBytes) {
    throw new Error("Choose JSON files no larger than 2 MiB each.");
  }
  try {
    const bytes = await file.arrayBuffer();
    return parseEvidenceJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error("Each file must contain valid JSON with unique keys.");
  }
}

export async function importAuditFiles(files: File[]): Promise<AuditFiles> {
  if (files.length !== 3) throw new Error("Choose the request, evidence and result JSON files together.");
  const entries = await Promise.all(files.map(readFile));
  let request: AuditRequest | undefined;
  let evidence: AuditEvidence | undefined;
  let result: AuditResult | undefined;
  for (const entry of entries) {
    if (entry === null || typeof entry !== "object" || !("type" in entry)) continue;
    if (entry.type === "audit-request") request = auditRequest.safeParse(entry).data;
    if (entry.type === "audit-evidence") evidence = auditEvidence.safeParse(entry).data;
    if (entry.type === "audit-result") result = auditResult.safeParse(entry).data;
  }
  if (!request || !evidence || !result) throw new Error("Choose three valid Ledger Audit v1 files.");
  if (result.mode !== "LIVE_TESTNET") throw new Error("Live Testnet requires a Live Testnet result from the CLI.");

  const { requestDigest, ...requestData } = request;
  const { digest: evidenceDigest, ...evidenceData } = evidence;
  const { digest: originalDigest, ...originalData } = evidence.evidence;
  const { digest: resultDigest, ...resultData } = result;
  const [requestSum, evidenceSum, originalSum, resultSum] = await Promise.all(
    [requestData, evidenceData, originalData, resultData].map(digest)
  );
  if (requestDigest !== requestSum || evidenceDigest !== evidenceSum || originalDigest !== originalSum ||
      resultDigest !== resultSum || result.requestDigest !== requestDigest || result.evidenceDigest !== evidenceDigest) {
    throw new Error("File digests do not match. Choose the exact files used by the CLI.");
  }
  if (result.cutoffTime !== request.cutoffTime || result.rulesVersion !== request.rulesVersion ||
      canonicalJson(result.fromLedger) !== canonicalJson(request.fromLedger) ||
      canonicalJson(result.toLedger) !== canonicalJson(request.toLedger)) {
    throw new Error("The result and request describe different ledger ranges.");
  }
  return { request, evidence, result };
}

import { auditLimits, auditRequest, auditRequestPayload, type AuditEvidence } from "@ssa/contracts/audit-schema";
import { canonicalJson } from "@ssa/contracts/canonical-json";
import { merchantManifest, portfolioLimits, portfolioRequest, type Finding, type Manifest,
  type PortfolioResult } from "@ssa/contracts/portfolio";
import { validAccount } from "@ssa/stellar/decoder";
import { auditDigest } from "./audit-digest.ts";
import { compareSnapshot, intentDifferences, readAuditEvidence } from "./audit-input.ts";

export const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const assetKey = (asset: { code: string; issuer: string | null }) => asset.code + ":" + asset.issuer;
export const operationKey = (op: { txHash: string; opIndex: number }) => op.txHash + ":" + op.opIndex;
export function finding(code: Finding["code"], intentIds: string[], certainty: Finding["certainty"] = "LOGICAL",
  op?: { txHash: string; opIndex: number; units: string; asset: Finding["asset"] }): Finding {
  return { code, intentIds: [...new Set(intentIds)].sort(), certainty,
    operation: op ? { txHash: op.txHash, opIndex: op.opIndex } : null,
    units: op?.units ?? null, asset: op?.asset ?? null };
}

export function inspectRoutes(input: unknown) {
  const parsed = merchantManifest.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path.at(-1);
      if (field === "network") throw new Error("NETWORK_MISMATCH");
      if (field === "intents" && issue.code === "too_big") throw new Error("LIMIT_REACHED");
      if (field === "memoType" || field === "destination" && String((input as Manifest).intents[Number(issue.path[1])]?.destination).startsWith("M")) {
        throw new Error("UNSUPPORTED_ROUTE");
      }
      if (field === "destination") throw new Error("INVALID_DESTINATION");
      if (field === "memo") throw new Error("INVALID_MEMO");
      if (issue.path.includes("asset")) throw new Error("INVALID_ASSET");
    }
    throw new Error("INVALID_MANIFEST");
  }
  const { digest, ...body } = parsed.data;
  const ids = new Set<string>();
  const index = new Map<string, string[]>();
  for (const item of body.intents) {
    const id = item.intentId.toLowerCase();
    if (ids.has(id) || id !== item.intentId) throw new Error("INVALID_MANIFEST");
    ids.add(id);
    if (!validAccount(item.destination)) throw new Error("INVALID_DESTINATION");
    if (!validAccount(item.asset.issuer) || item.asset.issuer === item.destination) throw new Error("INVALID_ASSET");
    if (item.createdAt >= item.dueAt) throw new Error("INVALID_WINDOW");
    const route = auditDigest({ network: body.network, destination: item.destination, asset: item.asset,
      memoType: item.memoType, memo: item.memo });
    const group = index.get(route) ?? [];
    group.push(id);
    index.set(route, group);
  }
  body.intents.sort((a, b) => compareText(a.intentId, b.intentId));
  if (auditDigest(body) !== digest) throw new Error("DIGEST_MISMATCH");
  const routes = [...index].sort(([a],[b]) => compareText(a,b)).map(([route, ids]) => ({ route, intentIds: ids.sort() }));
  const conflicts = routes.filter(r => r.intentIds.length > 1).map(r => finding("AMBIGUOUS_REFERENCE", r.intentIds));
  return { manifest: { ...body, digest }, routes, conflicts };
}

export function preparePortfolio(manifestInput: unknown, requestInput: unknown, documents: readonly unknown[],
  contextOrigin: PortfolioResult["contextOrigin"] = "UNAUTHENTICATED") {
  if (documents.length > portfolioLimits.reports) throw new Error("LIMIT_REACHED");
  const { manifest, conflicts } = inspectRoutes(manifestInput);
  const parsed = portfolioRequest.safeParse(requestInput);
  if (!parsed.success) {
    if (parsed.error.issues.some(i => i.path[0] === "network")) throw new Error("NETWORK_MISMATCH");
    throw new Error("INVALID_WINDOW");
  }
  const { requestDigest, manifestDigest, ...scope } = parsed.data;
  if (manifestDigest !== manifest.digest || auditDigest({ ...scope, manifestDigest }) !== requestDigest) {
    throw new Error("DIGEST_MISMATCH");
  }
  const { network, fromLedger, toLedger, cutoffTime } = scope;
  if (toLedger.sequence - fromLedger.sequence >= portfolioLimits.ledgers) throw new Error("LIMIT_REACHED");
  const historyWindowDigest = auditDigest({ network, fromLedger, toLedger, cutoffTime });
  const requests = manifest.intents.map(item => {
    if (item.createdAt < fromLedger.closedAt || item.createdAt > cutoffTime) throw new Error("SCOPE_INCOMPLETE");
    const payload = auditRequestPayload.parse({ ...scope, ...item, type: "audit-request" });
    return auditRequest.parse({ ...payload, requestDigest: auditDigest(payload) });
  });

  const reports: PortfolioResult["reports"] = [];
  const groups = new Map<string, AuditEvidence[]>();
  const bytesByDigest = new Map<string, string>();
  let total = 0;
  const utf8 = new TextEncoder();
  for (const input of documents) {
    const bytes = JSON.stringify(input);
    const length = utf8.encode(bytes).byteLength;
    total += length;
    if (length > auditLimits.documentBytes || total > portfolioLimits.bytes) throw new Error("LIMIT_REACHED");
    const report: PortfolioResult["reports"][number] = { digest: null, intentId: null, mode: null,
      localConsistency: "LOCAL_MISMATCH", status: "REJECTED" };
    reports.push(report);
    let wrapped: AuditEvidence | null;
    try {
      wrapped = readAuditEvidence(input).wrapped;
    } catch {
      const raw = input as Partial<AuditEvidence> | null;
      if (typeof raw?.digest === "string" && /^[0-9a-f]{64}$/.test(raw.digest)) report.digest = raw.digest;
      conflicts.push(finding(raw?.evidence?.networkId && raw.evidence.networkId !== network
        ? "NETWORK_MISMATCH" : "LOCAL_MISMATCH", []));
      continue;
    }
    if (!wrapped) {
      conflicts.push(finding("OUTSIDE_SCOPE", []));
      report.localConsistency = "LOCAL_MATCH";
      continue;
    }
    const { evidence: doc, digest } = wrapped;
    const id = doc.order.id;
    Object.assign(report, { digest, intentId: id, mode: doc.mode, localConsistency: "LOCAL_MATCH" });
    const request = requests.find(r => r.intentId === id);
    if (!request) { conflicts.push(finding("ORPHAN_REPORT", [id])); continue; }
    if (intentDifferences(request, doc).length) { conflicts.push(finding("INTENT_MISMATCH", [id])); continue; }
    const snapshot = compareSnapshot(request, doc, wrapped);
    if (snapshot !== "SAME_CUTOFF") {
      if (snapshot === "STALE_SNAPSHOT") report.status = snapshot;
      conflicts.push(finding(snapshot === "STALE_SNAPSHOT" ? snapshot : "OUTSIDE_SCOPE", [id]));
      continue;
    }
    const canonical = canonicalJson(wrapped);
    if (bytesByDigest.has(digest)) {
      if (bytesByDigest.get(digest) !== canonical) throw new Error("DIGEST_MISMATCH");
      report.status = "SAME_REPORT_REPLAY";
      conflicts.push(finding("SAME_REPORT_REPLAY", [id]));
      continue;
    }
    bytesByDigest.set(digest, canonical);
    report.status = "ELIGIBLE";
    const group = groups.get(id) ?? [];
    group.push(wrapped);
    groups.set(id, group);
  }
  const eligible = new Map<string, AuditEvidence>();
  for (const { intentId } of requests) {
    const group = groups.get(intentId);
    if (!group) conflicts.push(finding("MISSING_REPORT", [intentId]));
    else if (group.length > 1) {
      conflicts.push(finding("REVISION_CONFLICT", [intentId]));
      for (const row of reports) if (row.intentId === intentId && row.status === "ELIGIBLE") row.status = "REVISION_CONFLICT";
    } else {
      eligible.set(intentId, group[0]!);
      if (group[0]!.evidence.coverage !== "READY") conflicts.push(finding("SCOPE_INCOMPLETE", [intentId]));
    }
  }
  return { manifest, request: parsed.data, requests, historyWindowDigest, contextOrigin, reports, conflicts, groups, eligible };
}

export type PortfolioInput = ReturnType<typeof preparePortfolio> & Pick<PortfolioResult, "signatures">;

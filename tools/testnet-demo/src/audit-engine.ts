import { extractBaseAddress, Networks } from "@stellar/stellar-sdk";
import { auditLimits, sealAuditResult, type AuditOperation, type AuditReason, type AuditResult } from "@ssa/contracts/audit";
import type { Evidence } from "@ssa/contracts/evidence";
import { match } from "@ssa/domain";
import { decodeTestnetReceipt } from "@ssa/stellar";
import {
  assertAuditNetwork, auditRpc, LedgerAuditError, readAuditEnvelope, scanLedgerWindow,
  type AuditCapture, type AuditRpc, type LedgerAuditTransaction
} from "@ssa/stellar/ledger-audit";
import { auditIntent, auditVersion, compareAudit, readAuditEvidence, readAuditRequest, seconds, utc } from "./audit-comparison.ts";

type Differences = AuditResult["differences"];
type Scan = Awaited<ReturnType<typeof scanLedgerWindow>>;
const noProgress: Scan["progress"] = { ledgers: 0, expectedTransactions: 0, observedTransactions: 0, pages: 0 };

function classify(transactions: LedgerAuditTransaction[], intent: ReturnType<typeof auditIntent>, asOf: number) {
  const operations: AuditOperation[] = [];
  const unhandledRelevantOperations: Differences["unhandledRelevantOperations"] = [];
  const excludedOperations: Differences["excludedOperations"] = [];
  for (const tx of transactions) {
    const envelope = readAuditEnvelope(tx.envelopeXdr);
    const decoded = decodeTestnetReceipt(Networks.TESTNET, tx.txHash, { ...tx, createdAt: String(tx.createdAt) });
    const memo = envelope.transaction.memo;
    const matchesMemo = memo.type === "text" && memo.value !== null && Buffer.from(memo.value).toString("utf8") === intent.memo;
    if (tx.status === "SUCCESS" && decoded.status !== "SUCCESS") throw new LedgerAuditError("CONTRACT_UNVERIFIED");
    const observations = decoded.status === "SUCCESS" ? match(intent, { ...decoded, mode: intent.mode, runId: intent.runId }, asOf).observations : [];
    for (const op of observations) {
      if (!op.linkedReason && op.disposition !== "ACCEPTED") continue;
      if (op.disposition === "WRONG_DESTINATION" || op.disposition === "REFERENCE_MISMATCH" ||
          op.disposition === "UNKNOWN_MEMO" || op.disposition === "MISSING_MEMO") continue;
      operations.push({
        txHash: tx.txHash, opIndex: op.opIndex, ledger: tx.ledger, applicationOrder: tx.applicationOrder,
        closedAt: utc(tx.createdAt), source: op.source, destination: op.destination, asset: op.asset,
        units: String(op.units), memo: { type: "text", value: intent.memo }, disposition: op.disposition
      });
    }
    for (const [opIndex, op] of envelope.transaction.operations.entries()) {
      if (!("destination" in op) || typeof op.destination !== "string" ||
          !(op.type === "payment" || op.type === "pathPaymentStrictSend" || op.type === "pathPaymentStrictReceive")) continue;
      const destination = op.destination.startsWith("M") ? extractBaseAddress(op.destination) : op.destination;
      if (destination !== intent.destination) continue;
      const key = { txHash: tx.txHash, ledger: tx.ledger, opIndex };
      if (tx.status === "FAILED") excludedOperations.push({ ...key, reason: "FAILED" });
      else if (!matchesMemo) excludedOperations.push({ ...key, reason: memo.type !== "text" ||
        memo.value === null || !Buffer.from(memo.value).length ? "MISSING_MEMO" : "UNKNOWN_MEMO" });
      else if (decoded.status === "SUCCESS" && decoded.envelopeType === "unsupported") unhandledRelevantOperations.push(key);
    }
  }
  return { operations, unhandledRelevantOperations, excludedOperations };
}

export function verifyAuditReceipt(receipt: Evidence["transactions"][number], actual: Record<string, unknown>):
  AuditResult["receiptVerification"] {
  if (actual.status === "NOT_FOUND") return "NETWORK_UNAVAILABLE";
  const tx = decodeTestnetReceipt(Networks.TESTNET, receipt.txHash, actual);
  if (tx.status === "UNVERIFIED") return "NETWORK_UNAVAILABLE";
  if (tx.status !== "SUCCESS" || tx.ledger !== receipt.ledger || tx.applicationOrder !== receipt.applicationOrder ||
      tx.ledgerClosedAt !== seconds(receipt.closedAt) || actual.feeBump !== receipt.feeBump ||
      actual.envelopeXdr !== receipt.envelopeXdr) return "NETWORK_MISMATCH";
  return "NETWORK_CONFIRMED";
}

async function verifyReceipts(rpc: AuditRpc, evidence: Evidence): Promise<AuditResult["receiptVerification"]> {
  if (evidence.mode === "SYNTHETIC" || !evidence.transactions.length) return "NETWORK_UNAVAILABLE";
  for (const receipt of evidence.transactions) {
    const actual = await rpc.call("getTransaction", { hash: receipt.txHash });
    const status = verifyAuditReceipt(receipt, actual);
    if (status !== "NETWORK_CONFIRMED") return status;
  }
  return "NETWORK_CONFIRMED";
}

function reason(error: unknown): AuditReason {
  if (error instanceof LedgerAuditError) return error.code;
  if (error instanceof Error && (error.message === "DIGEST_MISMATCH" || error.message === "UNSUPPORTED_VERSION")) {
    return error.message;
  }
  return "INVALID_DOCUMENT";
}

const now = () => utc(Math.floor(Date.now() / 1000));
export async function auditSettlement(
  requestInput: unknown, evidenceInput: unknown,
  options: { transport?: typeof fetch; capture?: (row: AuditCapture) => void; replayed?: true } = {}
) {
  const startedAt = now();
  const request = readAuditRequest(requestInput);
  let input: ReturnType<typeof readAuditEvidence> | null = null;
  const reasons: AuditReason[] = [];
  try { input = readAuditEvidence(evidenceInput); } catch (error) { reasons.push(reason(error)); }
  const rpc = auditRpc(auditLimits, options.transport, options.capture);
  let receiptVerification: AuditResult["receiptVerification"] = "NETWORK_UNAVAILABLE";
  let rangeCoverage: AuditResult["rangeCoverage"] = "NOT_RUN";
  let scanMs = 0;
  let receiptMs = 0;
  let scan = { operations: [] as AuditOperation[], unhandledRelevantOperations: [] as Differences["unhandledRelevantOperations"],
    excludedOperations: [] as Differences["excludedOperations"] };
  let progress = noProgress;
  if (input) {
    rangeCoverage = "INCOMPLETE";
    try {
      await assertAuditNetwork(rpc);
      const receiptStart = performance.now();
      try { receiptVerification = await verifyReceipts(rpc, input.doc); } catch (error) { reasons.push(reason(error)); }
      receiptMs = Math.round(performance.now() - receiptStart);
      const scanStart = performance.now();
      const scanned = await scanLedgerWindow(rpc, request, auditLimits);
      progress = scanned.progress;
      if (scanned.reason) reasons.push(scanned.reason);
      scan = classify(scanned.transactions, auditIntent(request), seconds(request.cutoffTime));
      rpc.ensureTime();
      if (!scanned.reason) rangeCoverage = "OBSERVED_RANGE_COMPLETE";
      scanMs = Math.round(performance.now() - scanStart);
    } catch (error) {
      reasons.push(reason(error));
    }
  }
  const comparison = compareAudit(request, input, { ...scan, rangeCoverage, reasons }, receiptVerification);
  const finishedAt = now();
  return sealAuditResult({
    ...auditVersion, type: "audit-result", rulesVersion: request.rulesVersion, network: request.network,
    fromLedger: request.fromLedger, toLedger: request.toLedger, cutoffTime: request.cutoffTime,
    requestDigest: request.requestDigest, evidenceDigest: input?.wrapped?.digest ?? input?.doc.digest ?? null,
    mode: options.transport ? options.replayed ? "RECORDED_TESTNET" : "SYNTHETIC" : "LIVE_TESTNET", verifiedAt: finishedAt,
    localConsistency: input ? "LOCAL_MATCH" : "LOCAL_MISMATCH", receiptVerification, rangeCoverage,
    ...comparison, progress: { ...progress, ...rpc.usage() }, timings: { startedAt, finishedAt, scanMs, receiptMs }
  });
}

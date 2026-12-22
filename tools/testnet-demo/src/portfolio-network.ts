import { extractBaseAddress, Networks } from "@stellar/stellar-sdk";
import { auditLimits, type AuditReason } from "@ssa/contracts/audit";
import { portfolioLimits } from "@ssa/contracts/portfolio";
import { match } from "@ssa/domain";
import { decodeTestnetReceipt } from "@ssa/stellar";
import { assertAuditNetwork, auditRpc, LedgerAuditError, readAuditEnvelope, scanLedgerWindow,
  type AuditCapture, type LedgerAuditTransaction } from "@ssa/stellar/ledger-audit";
import { auditIntent, seconds, utc } from "./audit-comparison.ts";
import { verifyAuditReceipt } from "./audit-engine.ts";
import { comparePortfolio, type NetworkFacts } from "./portfolio-comparison.ts";
import { assetKey, finding, operationKey, type PortfolioInput } from "./portfolio-input.ts";

function observe(input: PortfolioInput, transactions: LedgerAuditTransaction[], facts: NetworkFacts) {
  const intents = input.requests.map(auditIntent);
  const destinations = new Set(intents.map(i => i.destination));
  const assets = new Map(input.requests.map(i => [assetKey(i.asset),i.asset]));
  const cutoff = seconds(input.request.cutoffTime);
  const claimed = new Map<string, { id: string; ledger: number; closedAt: string; applicationOrder: number }[]>();
  for (const { evidence } of input.eligible.values()) for (const op of evidence.operations) {
    if (!op.allocated) continue;
    const key = operationKey(op);
    const entries = claimed.get(key) ?? [];
    entries.push({ id: evidence.order.id, ledger: op.ledger, closedAt: op.closedAt, applicationOrder: op.applicationOrder });
    claimed.set(key,entries);
  }
  for (const tx of transactions) {
    if (tx.status !== "SUCCESS") continue;
    const decoded = decodeTestnetReceipt(Networks.TESTNET,tx.txHash,{ ...tx, createdAt: String(tx.createdAt) });
    if (decoded.status !== "SUCCESS") throw new LedgerAuditError("CONTRACT_UNVERIFIED");
    if (decoded.envelopeType !== "classic") {
      const { transaction } = readAuditEnvelope(tx.envelopeXdr);
      for (const op of transaction.operations) {
        if (!("destination" in op) || typeof op.destination !== "string") continue;
        const dest = op.destination.startsWith("M") ? extractBaseAddress(op.destination) : op.destination;
        if (destinations.has(dest)) {
          facts.conflicts.push(finding("UNSUPPORTED_RELEVANT", intents.filter(i => i.destination === dest).map(i => i.id), "NETWORK_CONFIRMED"));
          facts.rangeCoverage = "INCOMPLETE";
        }
      }
      continue;
    }
    const candidates = new Map<number,string[]>();
    for (const intent of intents) {
      const result = match(intent,{ ...decoded, mode: intent.mode, runId: intent.runId },cutoff);
      for (const op of result.observations) {
        if (op.disposition === "ACCEPTED") {
          const ids = candidates.get(op.opIndex) ?? [];
          ids.push(intent.id);
          candidates.set(op.opIndex,ids);
        }
      }
    }
    for (const [opIndex,op] of decoded.operations.entries()) {
      if (op.kind !== "payment" || !destinations.has(op.destination)) continue;
      const source = op.source ?? decoded.source;
      if (source === op.destination || source === op.asset.issuer || op.destination === op.asset.issuer) continue;
      const asset = assets.get(assetKey(op.asset));
      const ids = candidates.get(opIndex) ?? [];
      if (!asset) {
        const memo = decoded.memo;
        const linked = intents.filter(i => i.destination === op.destination && memo?.type === "text" && i.memo === memo.value);
        if (linked.length) facts.conflicts.push(finding(linked.some(i => i.asset.code === op.asset.code) ?
          "WRONG_ISSUER" : "WRONG_ASSET",linked.map(i => i.id),"NETWORK_CONFIRMED"));
        continue;
      }
      const observed = { txHash: tx.txHash, opIndex, asset, units: String(op.units), closedAt: utc(tx.createdAt), candidates: ids };
      facts.observed.push(observed);
      const invalid = (claimed.get(operationKey(observed)) ?? []).filter(e => !ids.includes(e.id) ||
        e.ledger !== tx.ledger || e.applicationOrder !== tx.applicationOrder || e.closedAt !== observed.closedAt).map(e => e.id);
      if (invalid.length) facts.conflicts.push(finding("FIELD_CONFLICT",invalid,"NETWORK_CONFIRMED",observed));
    }
  }
}

export async function auditPortfolio(input: PortfolioInput, mode: "RECEIPT_CHECK" | "BOUNDED_SCAN",
  options: { transport?: typeof fetch; capture?: (row: AuditCapture) => void } = {}) {
  const receiptReports = [...input.eligible].filter(([, { evidence }]) =>
    evidence.mode !== "SYNTHETIC" && evidence.transactions.length > 0);
  const facts: NetworkFacts = { mode, source: options.transport ? "SYNTHETIC" : "LIVE_TESTNET", verifiedAt: null,
    rangeCoverage: mode === "BOUNDED_SCAN" ? "INCOMPLETE" : "NOT_RUN", progress: null,
    receiptVerification: receiptReports.length ? "NETWORK_UNAVAILABLE" : "NOT_RUN", reasons: [],
    confirmed: new Set(), observed: [], conflicts: [] };
  if (mode === "RECEIPT_CHECK" && !receiptReports.length) {
    return comparePortfolio(input, { ...facts, source: "FILES", reasons: ["RECEIPTS_UNAVAILABLE"] });
  }
  const limits = { ...auditLimits, ledgers: portfolioLimits.ledgers };
  const rpc = auditRpc(limits,options.transport,options.capture);
  const reasons = new Set<AuditReason>();
  const fail = (error: unknown) => reasons.add(error instanceof LedgerAuditError ? error.code : "CONTRACT_UNVERIFIED");
  try {
    await assertAuditNetwork(rpc);
    const receipts = new Map<string,Record<string,unknown>>();
    let unavailable = [...input.eligible.values()].some(({ evidence }) => evidence.mode === "SYNTHETIC");
    let mismatch = false;
    try {
      for (const [id, { digest, evidence }] of receiptReports) {
        for (const receipt of evidence.transactions) {
          const hash = receipt.txHash;
          const actual = receipts.get(hash) ?? await rpc.call("getTransaction",{ hash });
          receipts.set(hash,actual);
          const status = verifyAuditReceipt(receipt,actual);
          if (status === "NETWORK_CONFIRMED") facts.confirmed.add(digest + ":" + hash);
          else if (status === "NETWORK_MISMATCH") {
            mismatch = true;
            facts.conflicts.push(finding("RECEIPT_MISMATCH",[id],"NETWORK_CONFIRMED"));
          } else unavailable = true;
        }
      }
    } catch (error) { unavailable = true; fail(error); }
    if (unavailable || !receiptReports.length) reasons.add("RECEIPTS_UNAVAILABLE");
    if (receiptReports.length) {
      facts.receiptVerification = mismatch ? "NETWORK_MISMATCH" : unavailable ? "NETWORK_UNAVAILABLE" : "NETWORK_CONFIRMED";
    }
    if (mode === "BOUNDED_SCAN") {
      const scan = await scanLedgerWindow(rpc,input.request,limits);
      facts.progress = { ...scan.progress,...rpc.usage() };
      if (scan.reason) reasons.add(scan.reason);
      else facts.rangeCoverage = "OBSERVED_RANGE_COMPLETE";
      observe(input,scan.transactions,facts);
      rpc.ensureTime();
    }
  } catch (error) {
    fail(error);
    if (mode === "BOUNDED_SCAN") facts.rangeCoverage = "INCOMPLETE";
  }
  facts.reasons = [...reasons].sort();
  facts.verifiedAt = utc(Math.floor(Date.now()/1000));
  return comparePortfolio(input,facts);
}

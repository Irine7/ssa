import { Address, Asset, Networks, StrKey } from "@stellar/stellar-sdk";
import { ledgerAnchor, auditLimits } from "@ssa/contracts/audit-schema";
import { circleTestnetUsdc } from "@ssa/contracts/v1";
import { parseAmount, reconcileWindow, type ObservedEntry, type StatementEntry } from "@ssa/domain";
import { assertAuditNetwork, auditRpc, LedgerAuditError, readAuditEnvelope, scanLedgerWindow,
  type AuditCapture, type AuditRpc, type LedgerAuditTransaction } from "@ssa/stellar/ledger-audit";
import { auditedInvocation, directSacTransfer, ledgerTransfers, muxedDestination } from "@ssa/stellar/sac-transfers";

export const mixedScope = "testnet-circle-usdc-classic-sac-direct/v1";
const asset = new Asset(circleTestnetUsdc.code, circleTestnetUsdc.issuer);
const contract = asset.contractId(Networks.TESTNET);
const hashPattern = /^[0-9a-f]{64}$/;
export type MixedTerms = { orderId: string; account: string; memo: string; sacDestination: string; expectedUnits: string };
type Anchor = ReturnType<typeof ledgerAnchor.parse>;
export type MixedRequest = { scope: typeof mixedScope; terms: MixedTerms; fromLedger: Anchor; toLedger: Anchor };

export function readMixedRequest(value: MixedRequest) {
  const { terms } = value;
  if (value.scope !== mixedScope || !StrKey.isValidEd25519PublicKey(terms.account) ||
      !StrKey.isValidMed25519PublicKey(terms.sacDestination) || !/^[0-9a-f]{24}$/.test(terms.memo) ||
      !/^[\w-]{1,60}$/.test(terms.orderId) || !/^[1-9]\d{0,18}$/.test(terms.expectedUnits) ||
      muxedDestination(Address.fromString(terms.sacDestination)).base !== terms.account) throw new Error("INVALID_MIXED_REQUEST");
  const fromLedger = ledgerAnchor.parse(value.fromLedger);
  const toLedger = ledgerAnchor.parse(value.toLedger);
  if (toLedger.sequence < fromLedger.sequence || toLedger.sequence - fromLedger.sequence >= auditLimits.ledgers) {
    throw new Error("INVALID_MIXED_WINDOW");
  }
  return { scope: mixedScope, terms, fromLedger, toLedger };
}

function readReport(value: StatementEntry[]) {
  if (!Array.isArray(value) || value.length > auditLimits.transactions || value.some(row =>
    typeof row?.txHash !== "string" || !hashPattern.test(row.txHash) || !Number.isInteger(row.opIndex) ||
    row.opIndex < 0 || row.opIndex >= 100 || typeof row.units !== "string" ||
    !/^[1-9]\d{0,18}$/.test(row.units))) throw new Error("INVALID_MIXED_REPORT");
  return value;
}

export async function auditAnchor(rpc: AuditRpc, sequence: number) {
  const page = await rpc.call("getLedgers", { startLedger: sequence, pagination: { limit: 1 } });
  const row = Array.isArray(page.ledgers) ? page.ledgers[0] : null;
  if (row?.sequence !== sequence || typeof row.ledgerCloseTime !== "string") throw new Error("ANCHOR_NOT_AVAILABLE");
  return ledgerAnchor.parse({ sequence, hash: row.hash,
    closedAt: new Date(Number(row.ledgerCloseTime) * 1000).toISOString().replace(".000Z", "Z") });
}

export function observeMixedTransaction(tx: LedgerAuditTransaction, terms: MixedTerms): ObservedEntry[] {
  if (tx.status !== "SUCCESS") return [];
  const envelope = readAuditEnvelope(tx.envelopeXdr);
  const route = muxedDestination(Address.fromString(terms.sacDestination));
  const observed: ObservedEntry[] = [];
  function record(rail: ObservedEntry["rail"], opIndex: number, units: bigint, disposition: ObservedEntry["disposition"]) {
    observed.push({ txHash: tx.txHash, ledger: tx.ledger, opIndex, rail, units: String(units), disposition });
  }
  const memo = envelope.transaction.memo;
  const matchesMemo = memo.type === "text" && memo.value !== null && (typeof memo.value==="string" ? memo.value : new TextDecoder().decode(memo.value)) === terms.memo;
  for (const [index, op] of envelope.transaction.operations.entries()) {
    if (op.type === "payment" && op.destination === terms.account) {
      const disposition = !matchesMemo ? "WRONG_REFERENCE" : !op.asset.equals(asset) ? "WRONG_ASSET" :
        (op.source ?? envelope.transaction.source) === terms.account ? "SELF_PAYMENT" :
          envelope.feeBump || envelope.transaction.operations.some(item => item.type !== "payment") ? "UNSUPPORTED" : "ACCEPTED";
      record("classic", index, parseAmount(op.amount), disposition);
    }
  }
  const invocation = auditedInvocation(tx);
  const to = invocation?.args[1];
  const recipient = invocation?.method === "transfer" && to?.type === "scvAddress"
    ? muxedDestination(Address.fromScVal(to)) : null;
  if (recipient?.base === route.base && invocation) {
    if (invocation.contract !== contract) {
      if (recipient.id === route.id) record("sac", 0, 0n, "WRONG_CONTRACT");
      return observed;
    }
    const transfer = directSacTransfer(tx);
    if (!transfer) throw new LedgerAuditError("CONTRACT_UNVERIFIED");
    record("sac", transfer.opIndex, transfer.units, transfer.muxedId !== route.id ? "WRONG_REFERENCE" :
      transfer.source === route.base ? "SELF_PAYMENT" : "ACCEPTED");
    return observed;
  }
  for (const event of ledgerTransfers(tx)) {
    if (event.contract === contract && event.destination === route.base && event.muxedId === route.id) {
      record("sac", event.opIndex, event.units, "UNSUPPORTED");
    }
  }
  return observed;
}

export async function auditMixedSettlement(input: MixedRequest, claims: StatementEntry[],
  options: { transport?: typeof fetch; capture?: (row: AuditCapture) => void } = {}) {
  const request = readMixedRequest(input);
  const report = readReport(claims);
  const rpc = auditRpc(auditLimits, options.transport, options.capture);
  const mode = options.transport ? "RECORDED_TESTNET" : "LIVE_TESTNET";
  let observed: ObservedEntry[] = [];
  try {
    await assertAuditNetwork(rpc);
    const scan = await scanLedgerWindow(rpc, request, auditLimits, true);
    observed = scan.transactions.flatMap(tx => observeMixedTransaction(tx, request.terms));
    const reason = scan.reason ?? (observed.some(row => row.disposition === "UNSUPPORTED") ? "UNSUPPORTED_TRANSFER" : null);
    return { mode, reason, progress: scan.progress, observed, ...reconcileWindow(report, observed, !reason) };
  } catch (error) {
    return { mode, reason: error instanceof LedgerAuditError ? error.code : "CONTRACT_UNVERIFIED",
      progress: null, observed, ...reconcileWindow(report, observed, false) };
  }
}

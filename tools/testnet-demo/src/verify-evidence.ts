import { canonicalJson } from "@ssa/contracts/canonical-json";
import { compareEvidenceOperations, evidence, type Evidence } from "@ssa/contracts/evidence-schema";
import { assessAmounts, canSuggestFulfillment, formatAmount, match, parseAmount,
  type PaymentIntent, type PaymentObservation, type Success } from "@ssa/domain";
import { decodeTestnetReceipt, validAccount } from "@ssa/stellar/decoder";
import { Networks } from "@stellar/stellar-sdk/base";
import { auditDigest } from "./audit-digest.ts";

type Operation = Evidence["operations"][number];
type Receipt = Evidence["transactions"][number];
const seconds = (value: string) => Date.parse(value) / 1000;
const key = (operation: { txHash: string; opIndex: number }) => operation.txHash + ":" + operation.opIndex;

export { parseEvidenceJson } from "@ssa/contracts/canonical-json";

function check(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}

function checkedOperation(row: Operation, actual: PaymentObservation | undefined, memo: Success["memo"]) {
  check(actual && (actual.linkedReason || actual.disposition === "ACCEPTED"), "OPERATION_MISMATCH");
  check(row.source === actual.source && row.destination === actual.destination &&
    canonicalJson(row.asset) === canonicalJson(actual.asset) && row.units === actual.units.toString() &&
    row.disposition === actual.disposition && row.allocated === (actual.disposition === "ACCEPTED") &&
    canonicalJson(row.memo) === canonicalJson(memo ?? { type: "none" }), "OPERATION_MISMATCH");
  return actual;
}

function verifyTransaction(intent: PaymentIntent, receipt: Receipt, rows: Operation[]) {
  const { txHash, ledger, applicationOrder, closedAt, observedAt, envelopeXdr, feeBump } = receipt;
  const asOf = seconds(observedAt);
  const ledgerClosedAt = seconds(closedAt);
  const scope = { runId: intent.runId, mode: intent.mode };
  check(rows.length && rows.every(op => op.ledger === ledger && op.applicationOrder === applicationOrder &&
    op.closedAt === closedAt), "RECEIPT_MISMATCH");
  check(receipt.verification === (intent.mode === "RECORDED_TESTNET" ? "RECORDED_RPC"
    : intent.mode === "LIVE_TESTNET" ? "TESTNET_RPC" : "SYNTHETIC"), "PROVENANCE_MISMATCH");

  if (envelopeXdr !== null) {
    const tx = decodeTestnetReceipt(Networks.TESTNET, txHash, {
      status: receipt.status, txHash, ledger, applicationOrder, createdAt: String(ledgerClosedAt), envelopeXdr, feeBump
    });
    check(tx.status === "SUCCESS", "ENVELOPE_MISMATCH");
    const linked = match(intent, { ...tx, ...scope }, asOf).observations
      .filter(op => op.linkedReason || op.disposition === "ACCEPTED");
    check(rows.length === linked.length, "OPERATION_MISMATCH");
    return rows.map((row, i) => {
      check(row.opIndex === linked[i]?.opIndex, "OPERATION_MISMATCH");
      return checkedOperation(row, linked[i], tx.memo);
    });
  }

  check(intent.mode === "SYNTHETIC" && !feeBump, "MISSING_ENVELOPE");
  const unsupported = rows.some(row => row.disposition === "UNSUPPORTED");
  // Synthetic receipts carry normalized observations instead of ledger envelopes.
  return rows.map(row => {
    const memo = row.memo.type === "none" ? null : row.memo;
    const tx: Success = {
      ...scope, status: "SUCCESS", network: "testnet", hash: txHash, envelopeHash: txHash,
      source: row.source, memo, ledger, applicationOrder, ledgerClosedAt,
      envelopeType: unsupported ? "unsupported" : "classic",
      operations: [{ kind: "payment", destination: row.destination, asset: row.asset, units: BigInt(row.units) }]
    };
    return { ...checkedOperation(row, match(intent, tx, asOf).observations[0], memo), opIndex: row.opIndex };
  });
}

function verifyResult(doc: Evidence, intent: PaymentIntent, observations: PaymentObservation[]) {
  const observed = new Map(observations.map(op => [key({ txHash: op.hash, opIndex: op.opIndex }), op]));
  const linkedCases = new Set<string>();
  const amountCases = new Map<string, Evidence["exceptions"][number]>();
  const active = new Set<string>();
  for (const [i, item] of doc.exceptions.entries()) {
    const open = item.status === "OPEN" || item.status === "ACKNOWLEDGED";
    check(!i || doc.exceptions[i - 1]!.id < item.id, "CASE_ORDER_MISMATCH");
    check((item.resolvedAt === null) === open && (!item.resolvedAt || item.resolvedAt >= item.openedAt),
      "CASE_STATUS_MISMATCH");
    const automatic = item.code === "SHORT_PAYMENT" || item.code === "OVERDUE";
    check(open || (automatic ? item.status === "AUTO_RESOLVED" : item.status === "RESOLVED"), "CASE_STATUS_MISMATCH");
    if (item.operation) {
      const opKey = key(item.operation);
      check(!linkedCases.has(opKey) && observed.get(opKey)?.linkedReason === item.code, "CASE_OPERATION_MISMATCH");
      linkedCases.add(opKey);
    } else {
      check(!amountCases.has(item.code) && ["SHORT_PAYMENT", "OVERDUE", "LATE_RECEIPT", "OVERPAYMENT"].includes(item.code),
        "CASE_OPERATION_MISMATCH");
      amountCases.set(item.code, item);
    }
    if (open) active.add(item.code);
  }
  check(observations.every(op => !op.linkedReason || linkedCases.has(key({ txHash: op.hash, opIndex: op.opIndex }))),
    "MISSING_CASE");
  let received = 0n;
  let onTime = 0n;
  for (const op of observations) {
    if (op.disposition !== "ACCEPTED") continue;
    received += op.units;
    if (op.ledgerClosedAt <= intent.dueAt) onTime += op.units;
  }
  const amounts = assessAmounts(intent, received, onTime, { asOf: seconds(doc.asOf), coverage: doc.coverage });
  check((amounts.amountState === "PARTIAL") === active.has("SHORT_PAYMENT") &&
    (amounts.amountState === "OVERPAID") === amountCases.has("OVERPAYMENT") &&
    amounts.lateReceipt === amountCases.has("LATE_RECEIPT") &&
    (!active.has("OVERDUE") || (received < intent.expectedUnits && amountCases.get("OVERDUE")!.openedAt > doc.order.dueAt)),
  "CASE_STATUS_MISMATCH");
  const result = {
    received: formatAmount(received), outstanding: formatAmount(amounts.outstandingUnits), excess: formatAmount(amounts.excessUnits),
    amountState: amounts.amountState, lateReceipt: amounts.lateReceipt, overdue: active.has("OVERDUE"),
    reviewRequired: active.size > 0, openReasons: [...active].sort(),
    readyForReviewFreeFulfillment: canSuggestFulfillment(amounts, doc.coverage, active.size > 0)
  };
  check(canonicalJson(result) === canonicalJson(doc.result), "SETTLEMENT_MISMATCH");
}

export function verifyEvidence(input: unknown) {
  const doc = evidence.parse(input);
  const { digest, ...payload } = doc;
  check(auditDigest(payload) === digest, "DIGEST_MISMATCH");
  const { order, mode, runId } = doc;
  const { destination, asset, memo, externalId, id } = order;
  const intent: PaymentIntent = {
    runId, mode, id, externalId, destination, asset, memo, expectedUnits: parseAmount(order.expected),
    createdAt: seconds(order.createdAt), dueAt: seconds(order.dueAt)
  };
  check(validAccount(destination) && validAccount(asset.issuer) && destination !== asset.issuer &&
    intent.dueAt > intent.createdAt && order.updatedAt >= order.createdAt, "ORDER_MISMATCH");

  const groups = new Map<string, Operation[]>();
  for (const [i, row] of doc.operations.entries()) {
    check(!i || compareEvidenceOperations(doc.operations[i - 1]!, row) < 0, "OPERATION_ORDER_MISMATCH");
    const group = groups.get(row.txHash) ?? [];
    group.push(row);
    groups.set(row.txHash, group);
  }
  const observations = doc.transactions.flatMap((receipt, i) => {
    check(!i || doc.transactions[i - 1]!.txHash < receipt.txHash, "TRANSACTION_ORDER_MISMATCH");
    const rows = groups.get(receipt.txHash) ?? [];
    groups.delete(receipt.txHash);
    return verifyTransaction(intent, receipt, rows);
  });
  check(groups.size === 0, "MISSING_RECEIPT");
  verifyResult(doc, intent, observations);
  return doc;
}

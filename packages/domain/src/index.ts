import {
  match, type CheckedTransaction, type Outcome, type PaymentIntent, type PaymentObservation, type Success
} from "./match.ts";
import { positiveUnits } from "./money.ts";

export * from "./match.ts";
export { parseAmount, formatAmount, MAX_UNITS } from "./money.ts";
export { reconcileWindow, reviewStatement, merchantRegister, type ObservedEntry, type StatementEntry } from "./reconcile-window.ts";

export type SnapshotInput = Readonly<{
  rulesVersion: "v1";
  asOf: number;
  coverage: "READY" | "DEGRADED" | "NEEDS_RESYNC";
  events: readonly (CheckedTransaction | null)[];
}>;

type Reason = NonNullable<PaymentObservation["linkedReason"]>
  | "SHORT_PAYMENT" | "OVERPAYMENT" | "OVERDUE" | "LATE_RECEIPT";

function ledgerOrder(a: PaymentObservation, b: PaymentObservation) {
  return a.ledger - b.ledger || a.applicationOrder - b.applicationOrder || a.opIndex - b.opIndex ||
    (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0);
}

function sameEnvelope(a: Success, b: Success) {
  return a.ledger === b.ledger && a.applicationOrder === b.applicationOrder &&
    a.ledgerClosedAt === b.ledgerClosedAt && a.envelopeType === b.envelopeType &&
    a.source === b.source && a.memo?.type === b.memo?.type &&
    (a.memo?.type !== "text" || (b.memo?.type === "text" && a.memo.value === b.memo.value)) &&
    a.operations.length === b.operations.length && a.operations.every((op, index) => {
      const other = b.operations[index];
      if (op.kind !== "payment") return other?.kind === op.kind;
      return other?.kind === "payment" && op.source === other.source &&
        op.destination === other.destination && op.units === other.units &&
        op.asset.code === other.asset.code && op.asset.issuer === other.asset.issuer;
    });
}

// A null event recomputes the snapshot at asOf without adding a transaction.
export function reduce(intent: PaymentIntent, input: SnapshotInput) {
  const { rulesVersion, asOf, events } = input;
  let coverage = input.coverage;
  const expectedUnits = positiveUnits(intent.expectedUnits);
  if (rulesVersion !== "v1" || !Number.isSafeInteger(asOf) || !Number.isSafeInteger(intent.createdAt) ||
      !Number.isSafeInteger(intent.dueAt) || intent.dueAt <= intent.createdAt || asOf < intent.createdAt ||
      !/^[0-9a-f]{24}$/.test(intent.memo) || !intent.destination || !intent.asset.issuer ||
      !intent.asset.code || intent.asset.issuer === intent.destination) {
    throw new RangeError("Invalid intent or snapshot");
  }

  // match() scopes the run. Each hash supplies the entire zero-based array once.
  const seen = new Map<string, Success>();
  const observations: PaymentObservation[] = [];
  let outcome: Outcome = "NO_EVENT";
  for (const event of events) {
    if (event === null) {
      outcome = "NO_EVENT";
      continue;
    }
    const result = match(intent, event, asOf);
    outcome = result.outcome;
    if (outcome === "NETWORK_MISMATCH" || outcome === "HASH_MISMATCH") coverage = "NEEDS_RESYNC";
    if (event.status !== "SUCCESS" || (!result.observations.length && outcome !== "UNSUPPORTED")) continue;
    const previous = seen.get(event.hash);
    if (previous) {
      if (sameEnvelope(previous, event)) {
        outcome = "ALREADY_PROCESSED";
      } else {
        outcome = "HASH_MISMATCH";
        coverage = "NEEDS_RESYNC";
      }
      continue;
    }
    seen.set(event.hash, event);
    observations.push(...result.observations);
  }

  observations.sort(ledgerOrder);
  const allocations = observations.filter(op => op.disposition === "ACCEPTED");
  const reasons = new Set<Reason>();
  for (const op of observations) if (op.linkedReason) reasons.add(op.linkedReason);

  let receivedUnits = 0n;
  let onTimeUnits = 0n;
  for (const op of allocations) {
    receivedUnits += op.units;
    if (op.ledgerClosedAt <= intent.dueAt) onTimeUnits += op.units;
  }
  const amounts = assessAmounts(intent, receivedUnits, onTimeUnits, { asOf, coverage });
  for (const reason of amounts.amountReasons) reasons.add(reason);
  const { amountState, outstandingUnits, excessUnits, lateReceipt, overdue } = amounts;
  const reviewRequired = reasons.size > 0;
  return {
    rulesVersion, asOf, coverage, outcome, observations, allocations, expectedUnits,
    receivedUnits, outstandingUnits, excessUnits, onTimeUnits, amountState, overdue, lateReceipt,
    openReasons: [...reasons], reviewRequired,
    readyForReviewFreeFulfillment: canSuggestFulfillment(amounts, coverage, reviewRequired)
  };
}

export function canSuggestFulfillment(
  amounts: ReturnType<typeof assessAmounts>, coverage: SnapshotInput["coverage"], reviewRequired: boolean
) {
  return amounts.amountState === "EXACT" && !reviewRequired && !amounts.lateReceipt && coverage === "READY";
}

// SQL-backed snapshots use the same rules with sums from persisted allocations.
export function assessAmounts(
  intent: Pick<PaymentIntent, "expectedUnits" | "dueAt">, receivedUnits: bigint, onTimeUnits: bigint,
  { asOf, coverage }: Pick<SnapshotInput, "asOf" | "coverage">
) {
  const { expectedUnits } = intent;
  const outstandingUnits = expectedUnits > receivedUnits ? expectedUnits - receivedUnits : 0n;
  const excessUnits = receivedUnits > expectedUnits ? receivedUnits - expectedUnits : 0n;
  const amountState = receivedUnits === 0n ? "UNPAID" : outstandingUnits > 0n ? "PARTIAL"
    : excessUnits > 0n ? "OVERPAID" : "EXACT";
  const lateReceipt = receivedUnits > onTimeUnits;
  const overdue = coverage === "READY" && asOf > intent.dueAt &&
    onTimeUnits < expectedUnits && outstandingUnits > 0n;
  const amountReasons: Reason[] = [];
  if (amountState === "PARTIAL") amountReasons.push("SHORT_PAYMENT");
  if (amountState === "OVERPAID") amountReasons.push("OVERPAYMENT");
  if (overdue) amountReasons.push("OVERDUE");
  if (lateReceipt) amountReasons.push("LATE_RECEIPT");
  return { amountState, outstandingUnits, excessUnits, lateReceipt, overdue, amountReasons };
}

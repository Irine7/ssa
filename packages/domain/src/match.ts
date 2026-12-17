import { MAX_UNITS } from "./money.ts";

type Scope = {
  runId: string;
  mode: "SYNTHETIC" | "RECORDED_TESTNET" | "LIVE_TESTNET";
};

type Asset = { code: string; issuer: string | null };

export type PaymentIntent = Readonly<Scope & {
  id: string;
  externalId: string;
  destination: string;
  asset: Readonly<{ code: string; issuer: string }>;
  memo: string;
  expectedUnits: bigint;
  createdAt: number;
  dueAt: number;
}>;

// The adapter validates address syntax and keeps all slots in their original order.
export type Payment = Readonly<{
  kind: "payment";
  source?: string;
  destination: string;
  asset: Readonly<Asset>;
  units: bigint;
}>;

type Verification = "FAILED" | "NOT_FOUND" | "UNVERIFIED" | "NETWORK_MISMATCH" | "HASH_MISMATCH";
export type Success = Readonly<Scope & {
  network: string;
  hash: string;
  status: "SUCCESS";
  envelopeHash: string;
  envelopeType: "classic" | "unsupported";
  source: string;
  memo: { type: "text"; value: string } | { type: "other" } | null;
  ledger: number;
  applicationOrder: number;
  ledgerClosedAt: number;
  operations: readonly (Payment | { kind: "unsupported" })[];
  // A manual lookup may already have identified a different order with this memo.
  memoIntentId?: string;
}>;

export type CheckedTransaction = Success | Readonly<Scope & {
  network: string;
  hash: string;
  status: Verification;
}>;

type LinkedReason = "WRONG_ASSET" | "WRONG_ISSUER" | "PRE_INTENT" | "SELF_TRANSFER"
  | "DIRECT_ISSUANCE" | "UNSUPPORTED";
type UnlinkedReason = "WRONG_DESTINATION" | "REFERENCE_MISMATCH" | "UNKNOWN_MEMO" | "MISSING_MEMO";
type Disposition = "ACCEPTED" | LinkedReason | UnlinkedReason;
export type Outcome = Disposition | Verification | "ALREADY_PROCESSED" | "NO_EVENT";

export type PaymentObservation = Readonly<Payment & {
  source: string;
  runId: string;
  hash: string;
  opIndex: number;
  ledger: number;
  applicationOrder: number;
  ledgerClosedAt: number;
  disposition: Disposition;
  linkedReason: LinkedReason | null;
}>;

function classify(intent: PaymentIntent, tx: Success, op: Payment, unsupported: boolean) {
  const source = op.source ?? tx.source;
  const incoming = op.destination === intent.destination;
  const memo = tx.memo?.type === "text" ? tx.memo.value : null;
  const linked = incoming && memo === intent.memo;
  const reject = (disposition: LinkedReason) => ({
    disposition, linkedReason: linked ? disposition : null
  });
  const unlinked = (disposition: UnlinkedReason) => ({ disposition, linkedReason: null });

  if (!incoming) return unlinked("WRONG_DESTINATION");
  if (unsupported) return reject("UNSUPPORTED");
  if (source === op.destination) return reject("SELF_TRANSFER");
  if (op.asset.issuer === source || op.asset.issuer === op.destination) return reject("DIRECT_ISSUANCE");
  if (memo === null || memo === "") return unlinked("MISSING_MEMO");
  if (tx.memoIntentId !== undefined && tx.memoIntentId !== intent.id) return unlinked("REFERENCE_MISMATCH");
  if (!linked) return unlinked("UNKNOWN_MEMO");
  if (op.asset.issuer === null || op.asset.code !== intent.asset.code) return reject("WRONG_ASSET");
  if (op.asset.issuer !== intent.asset.issuer) return reject("WRONG_ISSUER");
  if (tx.ledgerClosedAt < intent.createdAt) return reject("PRE_INTENT");
  return { disposition: "ACCEPTED" as const, linkedReason: null };
}

type Match = { outcome: Outcome; observations: PaymentObservation[] };

export function match(intent: PaymentIntent, tx: CheckedTransaction, asOf: number): Match {
  const skip = (outcome: Outcome): Match => ({ outcome, observations: [] });
  if (tx.runId !== intent.runId || tx.mode !== intent.mode) return skip("UNVERIFIED");
  if (tx.network !== "testnet") return skip("NETWORK_MISMATCH");
  if (tx.status !== "SUCCESS") return skip(tx.status);
  if (!tx.hash || tx.hash !== tx.envelopeHash) return skip("HASH_MISMATCH");
  if (!Number.isSafeInteger(tx.ledgerClosedAt) || tx.ledgerClosedAt > asOf ||
      !Number.isSafeInteger(tx.ledger) || tx.ledger < 1 ||
      !Number.isSafeInteger(tx.applicationOrder) || tx.applicationOrder < 0) return skip("UNVERIFIED");

  const unsupported = tx.envelopeType !== "classic" || !tx.source || tx.operations.some(op =>
    op.kind !== "payment" || !(op.source ?? tx.source) || !op.destination ||
    typeof op.units !== "bigint" || op.units < 1n || op.units > MAX_UNITS
  );
  const observations: PaymentObservation[] = [];
  tx.operations.forEach((op, opIndex) => {
    if (op.kind !== "payment") return;
    observations.push({
      ...op, source: op.source ?? tx.source, runId: tx.runId, hash: tx.hash, opIndex,
      ledger: tx.ledger, applicationOrder: tx.applicationOrder, ledgerClosedAt: tx.ledgerClosedAt,
      ...classify(intent, tx, op, unsupported)
    });
  });
  if (unsupported || !observations.length) return { outcome: "UNSUPPORTED", observations };
  const incoming = observations.filter(op => op.destination === intent.destination);
  return {
    outcome: incoming.some(op => op.disposition === "ACCEPTED")
      ? "ACCEPTED" : incoming[0]?.disposition ?? "WRONG_DESTINATION",
    observations
  };
}

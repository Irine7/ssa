import { createHash } from "node:crypto";
import canonicalize from "canonicalize";
import { z } from "zod";
import { reviewCodes, reviewStatuses } from "./review.ts";
import { detail, id, run } from "./v1.ts";

const hash = z.string().regex(/^[0-9a-f]{64}$/);
const uint32 = z.int().nonnegative().max(0xffffffff);
const instant = run.shape.asOf;
const account = run.shape.destination;
const asset = z.strictObject({ code: z.string().regex(/^[A-Za-z0-9]{1,12}$/), issuer: account.nullable() });
const operationKey = z.strictObject({ txHash: hash, opIndex: uint32.max(99) });

const operation = operationKey.extend({
  ledger: uint32.positive(), applicationOrder: uint32, closedAt: instant,
  source: account, destination: account, asset, units: z.string().regex(/^[1-9][0-9]{0,18}$/),
  memo: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("text"), value: detail.shape.memo }),
    z.strictObject({ type: z.literal("none") }),
    z.strictObject({ type: z.literal("other") })
  ]),
  disposition: z.enum(["ACCEPTED", "WRONG_ASSET", "WRONG_ISSUER", "UNSUPPORTED", "SELF_TRANSFER",
    "DIRECT_ISSUANCE", "PRE_INTENT"]),
  allocated: z.boolean()
});

const transaction = z.strictObject({
  txHash: hash, ledger: uint32.positive(), applicationOrder: uint32, closedAt: instant, observedAt: instant,
  status: z.literal("SUCCESS"), feeBump: z.boolean(), envelopeXdr: z.base64().min(1).max(262144).nullable(),
  verification: z.enum(["SYNTHETIC", "RECORDED_RPC", "TESTNET_RPC", "UNVERIFIED"])
});

const exception = z.strictObject({
  id, code: z.enum(reviewCodes), status: z.enum(reviewStatuses), version: z.int().positive(),
  openedAt: instant, resolvedAt: instant.nullable(), operation: operationKey.nullable()
});

export const evidencePayload = z.strictObject({
  schemaVersion: z.literal(1), rulesVersion: run.shape.rulesVersion, runId: id,
  mode: run.shape.mode, networkId: run.shape.network, asOf: instant, coverage: run.shape.coverage,
  order: detail.pick({ id: true, externalId: true, destination: true, asset: true, memoType: true, memo: true,
    createdAt: true, dueAt: true, updatedAt: true, expected: true, version: true }),
  operations: z.array(operation), transactions: z.array(transaction), exceptions: z.array(exception),
  result: detail.pick({ received: true, outstanding: true, excess: true, amountState: true,
    reviewRequired: true, openReasons: true, lateReceipt: true, overdue: true, readyForReviewFreeFulfillment: true })
});

export const evidence = evidencePayload.extend({ digest: hash });
export type Evidence = z.infer<typeof evidence>;
export type EvidencePayload = z.infer<typeof evidencePayload>;

export function evidenceDigest(payload: EvidencePayload) {
  const json = canonicalize(payload);
  if (json === undefined) throw new Error("INVALID_EVIDENCE_PAYLOAD");
  return createHash("sha256").update(json).digest("hex");
}

type OperationOrder = Pick<Evidence["operations"][number], "ledger" | "applicationOrder" | "opIndex" | "txHash">;

export function compareEvidenceOperations(a: OperationOrder, b: OperationOrder) {
  return a.ledger - b.ledger || a.applicationOrder - b.applicationOrder || a.opIndex - b.opIndex ||
    (a.txHash < b.txHash ? -1 : a.txHash > b.txHash ? 1 : 0);
}

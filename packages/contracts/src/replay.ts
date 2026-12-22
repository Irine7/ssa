import { z } from "zod";
import { detail, id } from "./v1.ts";

const capturedAt = z.iso.datetime({ precision: 0 });
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const captureId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const recordedMode = z.literal("RECORDED_TESTNET");
const network = z.literal("testnet");
const demoAmount = z.enum(["60.0000000", "40.0000000"]);
const address = detail.shape.destination;
const outcome = z.enum(["ACCEPTED", "ALREADY_PROCESSED"]);

export const replayImport = z.strictObject({ captureId });
export const replayNext = z.strictObject({});
export const archiveAvailability = z.strictObject({
  checkedAt: capturedAt,
  receipts: z.array(z.strictObject({
    hash, status: z.enum(["CONFIRMED", "NOT_FOUND", "MISMATCH", "UNAVAILABLE"])
  })).max(3)
});

const source = {
  runId: id, intentId: id, mode: recordedMode, captureId, asOf: capturedAt,
  completedSteps: z.int().nonnegative(), totalSteps: z.int().positive(), complete: z.boolean()
};

export const replayImported = z.strictObject(source);
export const replayAdvanced = z.strictObject({
  ...source, txHash: hash, outcome, amountState: detail.shape.amountState,
  received: detail.shape.received, outstanding: detail.shape.outstanding, excess: detail.shape.excess,
  allocations: z.int().nonnegative(), version: z.int().positive()
});
export const replayOverview = z.strictObject({
  ...source, externalId: detail.shape.externalId, expected: detail.shape.expected,
  steps: z.array(replayAdvanced.pick({
    txHash: true, outcome: true, amountState: true, received: true, outstanding: true, allocations: true, asOf: true
  }))
});

const capturedState = detail.pick({
  expected: true, received: true, outstanding: true, excess: true, amountState: true,
  reviewRequired: true, overdue: true, lateReceipt: true,
  readyForReviewFreeFulfillment: true, openReasons: true, operations: true, version: true
}).extend({ asOf: capturedAt, coverage: z.literal("READY") });

const publicAddresses = { issuer: address, payer: address, merchant: address };

const recording = z.strictObject({
  mode: recordedMode, network,
  expected: z.strictObject({ ...publicAddresses, hash, memo: detail.shape.memo, amount: demoAmount }),
  receipt: z.strictObject({
    txHash: hash, status: z.literal("SUCCESS"), ledger: z.int().positive(),
    applicationOrder: z.int().nonnegative(), createdAt: z.string().regex(/^[1-9]\d{0,11}$/),
    feeBump: z.literal(false), envelopeXdr: z.string().min(1).max(262144)
  }),
  operation: z.strictObject({
    ...publicAddresses, hash, ledger: z.int().positive(), applicationOrder: z.int().nonnegative(),
    ledgerClosedAt: z.int().positive(), opIndex: z.literal(0), amount: demoAmount, code: z.literal("SSAUSD")
  })
});

const captureStep = z.strictObject({
  txHash: hash, outcome, via: z.enum(["HORIZON", "VERIFY_HASH"]), state: capturedState
});

export const captureV1 = z.strictObject({
  schemaVersion: z.literal(1), rulesVersion: z.literal("v1"), mode: recordedMode, network,
  sourceMode: z.literal("LIVE_TESTNET"), sourceRunId: id, startedAt: capturedAt, asOf: capturedAt,
  payer: address,
  order: detail.pick({
    id: true, externalId: true, destination: true, asset: true, memoType: true,
    memo: true, expected: true, dueAt: true, createdAt: true
  }),
  initial: capturedState,
  transactions: z.tuple([recording, recording]),
  steps: z.tuple([captureStep, captureStep, captureStep])
});

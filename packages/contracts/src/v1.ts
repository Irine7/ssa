import { parseAmount } from "@ssa/domain";
import { z } from "zod";

export const prefix = "/api/v1";
export const id = z.uuid();
export const key = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
const instant = z.iso.datetime({ precision: 0 });
const externalId = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
const amount = z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{7}$/);
const state = z.enum(["UNPAID", "PARTIAL", "EXACT", "OVERPAID"]);
const coverage = z.enum(["READY", "DEGRADED", "NEEDS_RESYNC"]);
const mode = z.enum(["SYNTHETIC", "RECORDED_TESTNET", "LIVE_TESTNET"]);
const address = z.string().regex(/^G[A-Z2-7]{55}$/);
const paymentTarget = {
  network: z.literal("testnet"), destination: address,
  asset: z.strictObject({ code: z.literal("SSAUSD"), issuer: address })
};
const memo = z.string().regex(/^[0-9a-f]{24}$/);

export const bootstrap = z.strictObject({
  ...paymentTarget, mode: z.enum(["SYNTHETIC", "LIVE_TESTNET"])
}).refine(value => value.destination !== value.asset.issuer);
export const createOrder = z.strictObject({
  externalId, dueAt: instant,
  amount: z.string().max(20).refine(value => {
    try { parseAmount(value); return true; } catch { return false; }
  })
});
const page = {
  limit: z.string().regex(/^([1-9][0-9]?|100)$/).transform(Number).default(25),
  cursor: id.optional()
};
export const runQuery = z.strictObject(page);
export const orderQuery = z.strictObject({ ...page, externalId: externalId.optional(), amountState: state.optional() });
export type OrderQuery = z.infer<typeof orderQuery>;

const scope = { ...paymentTarget, mode, coverage, asOf: instant, rulesVersion: z.literal("v1") };
export const run = z.strictObject({ ...scope, id, startedAt: instant });
const identity = { ...paymentTarget, mode, id, runId: id, externalId, dueAt: instant, memoType: z.literal("text"), memo };
export const instruction = z.strictObject({ ...identity, amount, amountState: z.literal("UNPAID") });
const totals = { expected: amount, received: amount, outstanding: amount, excess: amount };
export const summary = z.strictObject({ ...scope, runId: id, ...totals, openCases: z.int().nonnegative() });
const order = z.strictObject({
  ...identity, ...totals, createdAt: instant, updatedAt: instant, amountState: state, coverage,
  reviewRequired: z.boolean(), overdue: z.boolean(), lateReceipt: z.boolean(),
  readyForReviewFreeFulfillment: z.boolean(), openReasons: z.array(z.string()), version: z.int().positive()
});
export const detail = order.extend({
  history: z.array(z.strictObject({ action: z.string(), occurredAt: instant, eventNo: z.string().regex(/^\d+$/) })),
  operations: z.array(z.strictObject({
    txHash: z.string(), opIndex: z.int().nonnegative(), ledger: z.int().positive(), closedAt: instant,
    amount, asset: z.strictObject({ code: z.string(), issuer: z.string().nullable() }), disposition: z.string()
  }))
});
const paging = { nextCursor: id.nullable(), asOf: instant };
export const orders = z.strictObject({ ...paging, items: z.array(order) });
export const runs = z.strictObject({ ...paging, items: z.array(run) });
export const error = z.strictObject({
  error: z.strictObject({ code: z.string(), message: z.string() }), requestId: id
});
const txHash = z.string().regex(/^[0-9a-f]{64}$/i).transform(value => value.toLowerCase());
export const verifyHash = z.strictObject({ txHash });
const checkStatus = z.enum(["QUEUED", "RETRYING", "DONE", "NEEDS_REVIEW"]);
export const verificationQueued = z.strictObject({ checkId: id, status: z.literal("QUEUED"), url: z.string().startsWith(prefix + "/") });
export const verificationCheck = z.strictObject({
  checkId: id, intentId: id, txHash, status: checkStatus,
  result: z.strictObject({ outcome: z.string() }).nullable(), requestedAt: instant
});
export const health = z.strictObject({ status: z.literal("READY"), database: z.literal("READY"), worker: z.literal("READY") });

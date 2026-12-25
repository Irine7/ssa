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
export const circleTestnetUsdc = {
  code: "USDC", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
} as const;
const paymentTarget = {
  network: z.literal("testnet"), destination: address,
  asset: z.discriminatedUnion("code", [
    z.strictObject({ code: z.literal("SSAUSD"), issuer: address }),
    z.strictObject({ code: z.literal(circleTestnetUsdc.code), issuer: z.literal(circleTestnetUsdc.issuer) })
  ])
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
const orderBalance = z.enum(["OUTSTANDING", "EXCESS"]);
export const orderQuery = z.strictObject({
  ...page, externalId: externalId.optional(), amountState: state.optional(), balance: orderBalance.optional()
});
export type OrderQuery = z.infer<typeof orderQuery>;

const scope = { ...paymentTarget, mode, coverage, asOf: instant, rulesVersion: z.literal("v1") };
export const run = z.strictObject({ ...scope, id, startedAt: instant });
const identity = { ...paymentTarget, mode, id, runId: id, externalId, dueAt: instant, memoType: z.literal("text"), memo };
export const instruction = z.strictObject({ ...identity, amount, amountState: z.literal("UNPAID") });
const totals = { expected: amount, received: amount, outstanding: amount, excess: amount };
export const summary = z.strictObject({ ...scope, runId: id, ...totals, openCases: z.int().nonnegative() });
export const dashboard = summary.extend({
  daily: z.array(z.strictObject({ day: z.iso.date(), amount })).length(14)
});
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
export const activityQuery = z.strictObject({
  ...page, txHash: z.string().regex(/^[0-9a-f]{8,64}$/i).transform(value => value.toLowerCase()).optional(),
  memo: z.string().min(1).max(28).optional(), intentId: id.optional(),
  opIndex: z.string().regex(/^(0|[1-9][0-9]?)$/).transform(Number).optional()
}).refine(value => value.opIndex === undefined || value.txHash?.length === 64);
export type ActivityQuery = z.infer<typeof activityQuery>;
const observedAsset = detail.shape.operations.element.shape.asset;
export const activity = z.strictObject({
  ...paging, mode, coverage,
  items: z.array(detail.shape.operations.element.extend({
    id, memo: z.string().nullable(), observedAt: instant, reason: z.string().nullable(),
    order: z.strictObject({ id, externalId }).nullable()
  })),
  unassigned: z.array(z.strictObject({ asset: observedAsset, amount, operations: z.int().positive() })),
  checks: z.array(verificationCheck),
  unconfirmed: z.array(z.strictObject({ txHash: z.string(), outcome: z.string(), observedAt: instant })),
  source: z.strictObject({ lastSuccess: instant.nullable(), lastAttempt: instant.nullable(),
    lastError: z.string().nullable(), workerReady: z.boolean(), pending: z.int().nonnegative(),
    oldestPending: instant.nullable() }).nullable()
});
export const health = z.strictObject({ status: z.literal("READY"), database: z.literal("READY"), worker: z.literal("READY") });

const receiptKey = z.string().regex(/^[a-f0-9]{64}#(?:0|[1-9][0-9]?)$/);
const shopId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,59}$/);
export const registerRequest = z.strictObject({
  terms:z.strictObject({account:address,order:shopId,due:z.string().regex(/^[1-9][0-9]{0,18}$/),
    memo:z.string().min(1).max(28),from:z.int().positive(),to:z.int().positive()}),
  statusOnly:z.boolean().optional(),
  verified:z.array(receiptKey).max(30),
  claims:z.array(z.tuple([receiptKey,shopId])).max(500),
  resolve:z.object({source:z.enum(["Recorded WooCommerce order","WooCommerce checksum"]),
    text:z.string().max(4096).optional(),fingerprint:z.string().regex(/^[a-f0-9]{64}$/).optional()}).nullable()
}).refine(({terms:t})=>t.to>=t.from && t.to-t.from<100 && new TextEncoder().encode(t.memo).length<=28);

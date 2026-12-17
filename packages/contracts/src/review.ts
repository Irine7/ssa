import { z } from "zod";
import { id, instruction, orders, detail } from "./v1.ts";

export const reviewStatuses = ["OPEN", "ACKNOWLEDGED", "RESOLVED", "AUTO_RESOLVED"] as const;
export const reviewCodes = [
  "SHORT_PAYMENT", "OVERPAYMENT", "OVERDUE", "LATE_RECEIPT", "MISSING_MEMO", "UNKNOWN_MEMO",
  "WRONG_ASSET", "WRONG_ISSUER", "UNSUPPORTED", "SELF_TRANSFER", "DIRECT_ISSUANCE", "PRE_INTENT"
] as const;
const status = z.enum(reviewStatuses);
const instant = z.iso.datetime({ precision: 0 });
const version = z.int().positive().max(2147483647);
const amount = detail.shape.received;
const note = z.string().trim().min(1).max(500).refine(value =>
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)
);

export const reviewAction = z.strictObject({
  action: z.enum(["ACK", "RESOLVE"]), reason: note, expectedVersion: version
});
export const reviewQuery = z.strictObject({
  status: z.enum(["ACTIVE", "ALL", ...reviewStatuses]).default("ACTIVE"),
  code: z.enum(reviewCodes).optional(), externalId: instruction.shape.externalId.optional(),
  limit: z.string().regex(/^([1-9][0-9]?|100)$/).transform(Number).default(25), cursor: id.optional()
});

const order = z.strictObject({
  id, externalId: instruction.shape.externalId, expected: amount, received: amount,
  amountState: detail.shape.amountState, dueAt: instant
});

const payment = z.strictObject({
  txHash: z.string(), opIndex: z.int().nonnegative(), amount,
  asset: z.strictObject({ code: z.string(), issuer: z.string().nullable() })
});

const reviewEvent = z.strictObject({
  eventNo: z.string().regex(/^\d+$/), action: z.string(), actor: z.string(),
  status: status.nullable(), version: version.nullable(), reason: z.string().nullable(), occurredAt: instant
});

export const reviewCase = z.strictObject({
  id, runId: id, code: z.string(), status, version, openedAt: instant, resolvedAt: instant.nullable(),
  order: order.nullable(), payment: payment.nullable(), canAcknowledge: z.boolean(), canResolve: z.boolean()
});

export const reviewCases = orders.pick({ nextCursor: true, asOf: true }).extend({ items: z.array(reviewCase) });
export const reviewDetail = reviewCase.extend({ history: z.array(reviewEvent) });
export const reviewChanged = reviewCase.pick({ id: true, status: true, version: true, resolvedAt: true });

export type ReviewQuery = z.infer<typeof reviewQuery>;

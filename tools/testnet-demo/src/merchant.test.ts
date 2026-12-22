import { expect, test } from "vitest";
import type { detail } from "@ssa/contracts/v1";
import { syntheticMerchant, trackMerchantOrder } from "./merchant.ts";

test("U08 keeps independent terms and the newest observed version through review and outages", () => {
  const { mode, network, destination, asset } = syntheticMerchant();
  const initial: ReturnType<typeof detail.parse> = {
    id: "order", runId: "run", externalId: "SALE-1042", mode, network, destination, asset, memoType: "text",
    memo: "123456789012345678901234", createdAt: "2026-12-19T10:00:00Z", updatedAt: "2026-12-19T10:00:00Z",
    dueAt: "2026-12-19T11:00:00Z", expected: "100.0000000", received: "0.0000000", outstanding: "100.0000000",
    excess: "0.0000000", amountState: "UNPAID", coverage: "READY", reviewRequired: false, overdue: false,
    lateReceipt: false, readyForReviewFreeFulfillment: false, openReasons: [], version: 1, operations: [], history: []
  };
  const tracker = trackMerchantOrder(initial);
  const partial = { ...initial, version: 2, amountState: "PARTIAL", received: "60.0000000" } as const;
  const paid = { ...partial, version: 3, amountState: "EXACT", received: "100.0000000" } as const;
  const excess: typeof initial = { ...paid, version: 4, amountState: "OVERPAID", received: "120.0000000", reviewRequired: true,
    openReasons: ["OVERPAYMENT"] };
  expect(tracker.observe(initial).status).toBe("PAYMENT_PENDING");
  expect(tracker.observe(partial)).toMatchObject({ status: "PAYMENT_PENDING", received: "60.0000000" });
  expect(tracker.observe(paid).status).toBe("PAYMENT_OBSERVED");
  expect(tracker.observe(excess)).toMatchObject({ status: "REVIEW_REQUIRED", openReasons: ["OVERPAYMENT"] });
  expect(tracker.observe()).toMatchObject({ status: "STATUS_UNAVAILABLE", stale: true, received: "120.0000000", version: 4 });
  expect(tracker.observe(paid)).toMatchObject({ status: "STATUS_UNAVAILABLE", version: 4 });
  expect(tracker.observe({ ...excess, coverage: "DEGRADED", version: 5 })).toMatchObject({ status: "STATUS_UNAVAILABLE", version: 5 });
  expect(tracker.observe(excess)).toMatchObject({ status: "STATUS_UNAVAILABLE", version: 5 });
  expect(tracker.observe({ ...excess, version: 5 })).toMatchObject({ status: "REVIEW_REQUIRED", stale: false });
  expect(tracker.context).toMatchObject({ intentId: initial.id, asset, memo: initial.memo, expected: "100.0000000" });
  expect(tracker.context).not.toHaveProperty("version");
});

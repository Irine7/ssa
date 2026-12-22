import { expect, test } from "vitest";
import { activityQuery, createOrder, orderQuery } from "./v1.ts";

test("v1 accepts exact positive decimal strings and whole UTC seconds only", () => {
  const valid = { externalId: "SALE-1042", amount: "100.0000000", dueAt: "2026-12-20T14:00:00Z" };
  expect(createOrder.parse(valid)).toEqual(valid);
  for (const invalid of [
    { amount: 100 }, { amount: "1e2" }, { amount: "0" }, { amount: "922337203685.4775808" },
    { externalId: "a".repeat(65) }, { externalId: "<b>" }, { dueAt: "2026-12-20T14:00:00.001Z" },
    { dueAt: "2026-02-31T14:00:00Z" }, { dueAt: "2026-12-20T14:00:00+00:00" }, { successful: true }
  ]) expect(createOrder.safeParse({ ...valid, ...invalid }).success).toBe(false);
  expect(orderQuery.parse({}).limit).toBe(25);
  expect(orderQuery.safeParse({ limit: "101" }).success).toBe(false);
});

test("operator filters accept supported balances and a zero-based operation in a full transaction", () => {
  expect(orderQuery.parse({ balance: "OUTSTANDING", amountState: "PARTIAL" }).balance).toBe("OUTSTANDING");
  expect(orderQuery.safeParse({ balance: "REVIEW" }).success).toBe(false);
  const hash = "A".repeat(64);
  expect(activityQuery.parse({ txHash: hash, opIndex: "0" })).toMatchObject({ txHash: hash.toLowerCase(), opIndex: 0 });
  for (const invalid of [{ opIndex: "0" }, { txHash: hash.slice(0, 8), opIndex: "0" }, { txHash: hash, opIndex: "100" },
    { txHash: hash, opIndex: "-1" }, { intentId: "foreign" }]) expect(activityQuery.safeParse(invalid).success).toBe(false);
});

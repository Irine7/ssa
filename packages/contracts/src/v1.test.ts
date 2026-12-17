import { expect, test } from "vitest";
import { createOrder, orderQuery } from "./v1.ts";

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

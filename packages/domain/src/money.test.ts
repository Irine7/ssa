import { expect, test } from "vitest";
import { formatAmount, MAX_UNITS, parseAmount } from "./money.ts";

test("positive int64 endpoints, seven decimal places and wide totals", () => {
  expect(parseAmount("0.0000001")).toBe(1n);
  expect(parseAmount("100")).toBe(1_000_000_000n);
  expect(formatAmount(parseAmount("1.2"))).toBe("1.2000000");
  expect(parseAmount("922337203685.4775807")).toBe(MAX_UNITS);
  expect(formatAmount(MAX_UNITS * 2n)).toBe("1844674407370.9551614");
  expect(formatAmount(0n)).toBe("0.0000000");
  expect(() => formatAmount(-1n)).toThrow();
});

test("reject non-canonical or out-of-range amounts without rounding", () => {
  for (const value of [
    "0", "0.0000000", "922337203685.4775808", "1000000000000", "0.00000001",
    "", "-1", "+1", "01", ".5", "1.", "1,5", "1e2", "1 ", " 1", "1\n", "NaN"
  ]) expect(() => parseAmount(value), JSON.stringify(value)).toThrow();
});

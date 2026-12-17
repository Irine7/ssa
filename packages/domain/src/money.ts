const scale = 10_000_000n;
export const MAX_UNITS = 9_223_372_036_854_775_807n;

export function positiveUnits(units: bigint): bigint {
  if (typeof units !== "bigint" || units < 1n || units > MAX_UNITS) {
    throw new RangeError("Amount outside positive int64");
  }
  return units;
}

export function parseAmount(value: string): bigint {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,11})(\.[0-9]{1,7})?$/.test(value)) {
    throw new TypeError("Invalid decimal amount");
  }
  const [whole, fraction = ""] = value.split(".");
  return positiveUnits(BigInt(whole!) * scale + BigInt(fraction.padEnd(7, "0")));
}

// Aggregates can exceed a single Stellar operation's int64 range.
export function formatAmount(units: bigint): string {
  if (units < 0n) throw new RangeError("Negative total");
  return String(units / scale) + "." + String(units % scale).padStart(7, "0");
}

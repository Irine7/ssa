import * as fc from "fast-check";
import { expect, test } from "vitest";
import {
  MAX_UNITS, formatAmount, parseAmount, reduce, type CheckedTransaction, type Success
} from "../../packages/domain/src/index.ts";
import { epoch, payment, sale, success } from "./synthetic.ts";

const intent = sale("rules");
const valid = success(intent.runId, "H1", 1, [payment("100")]);
function snapshot(...events: CheckedTransaction[]) {
  return reduce(intent, { rulesVersion: "v1", coverage: "READY", asOf: epoch + 10, events });
}

test("reject PRE_INTENT and accept the exact second of creation", () => {
  const early = snapshot({ ...valid, ledgerClosedAt: epoch - 1 });
  expect(early.outcome).toBe("PRE_INTENT");
  expect(early.openReasons).toEqual(["PRE_INTENT"]);
  expect(early.allocations).toHaveLength(0);
  expect(snapshot({ ...valid, ledgerClosedAt: epoch }).outcome).toBe("ACCEPTED");
});

test("network, envelope hash, provenance and time must match before allocating", () => {
  const cases: [Partial<Success>, string][] = [
    [{ network: "other" }, "NETWORK_MISMATCH"],
    [{ envelopeHash: "H2" }, "HASH_MISMATCH"],
    [{ runId: "other" }, "UNVERIFIED"],
    [{ mode: "RECORDED_TESTNET" }, "UNVERIFIED"],
    [{ mode: "LIVE_TESTNET" }, "UNVERIFIED"],
    [{ ledgerClosedAt: epoch + 11 }, "UNVERIFIED"],
    [{ ledgerClosedAt: epoch + 0.5 }, "UNVERIFIED"]
  ];
  for (const [changes, outcome] of cases) {
    expect(snapshot({ ...valid, ...changes })).toMatchObject({ outcome, receivedUnits: 0n, observations: [] });
  }
});

test("mixed and unsupported envelopes cannot partially settle an order", () => {
  for (const event of [
    { ...valid, envelopeType: "unsupported" as const },
    { ...valid, operations: [payment("100"), { kind: "unsupported" as const }] },
    { ...valid, operations: [payment("100"), payment("1", { units: MAX_UNITS + 1n })] }
  ]) {
    expect(snapshot(event)).toMatchObject({ outcome: "UNSUPPORTED", allocations: [], receivedUnits: 0n });
  }
});

test("use the effective source and original index, ignoring other destinations", () => {
  const tx = { ...valid, source: "M", operations: [
    payment("80", { destination: "X" }), payment("100", { source: "P" })
  ] };
  const state = snapshot(tx, tx);
  expect(state).toMatchObject({
    outcome: "ALREADY_PROCESSED", amountState: "EXACT", openReasons: [],
    allocations: [{ opIndex: 1, source: "P" }]
  });
  expect(snapshot({ ...valid, source: "M" }).outcome).toBe("SELF_TRANSFER");
  expect(snapshot({ ...valid, operations: [payment("100", { source: "A" })] }).outcome).toBe("DIRECT_ISSUANCE");
});

test("a conflicting replay cannot append a new index to a previously seen hash", () => {
  const first = { ...valid, operations: [payment("60")] };
  const changed = { ...valid, operations: [payment("60"), payment("40")] };
  expect(snapshot(first, changed)).toMatchObject({
    outcome: "HASH_MISMATCH", amountState: "PARTIAL", receivedUnits: parseAmount("60"),
    readyForReviewFreeFulfillment: false
  });
  expect(snapshot(valid, first)).toMatchObject({
    outcome: "HASH_MISMATCH", receivedUnits: parseAmount("100"), readyForReviewFreeFulfillment: false
  });
});

test("unlinked memo errors precede asset errors and do not block an unrelated order", () => {
  const wrong = payment("100", { asset: { code: "other", issuer: "B" } });
  const candidate = { ...valid, hash: "H2", envelopeHash: "H2", operations: [wrong] };
  expect(snapshot({ ...candidate, memo: { type: "other" } }).outcome).toBe("MISSING_MEMO");
  const different = { ...candidate, memo: { type: "text" as const, value: intent.memo.toUpperCase() } };
  expect(snapshot(different).outcome).toBe("UNKNOWN_MEMO");
  expect(snapshot(valid, { ...different, memoIntentId: "another" })).toMatchObject({
    outcome: "REFERENCE_MISMATCH", openReasons: [], readyForReviewFreeFulfillment: true
  });
  expect(snapshot(candidate, valid)).toMatchObject({
    amountState: "EXACT", openReasons: ["WRONG_ASSET"], readyForReviewFreeFulfillment: false
  });
  expect(snapshot({ ...valid, operations: [payment("100", { asset: { code: "XLM", issuer: null } })] })
    .outcome).toBe("WRONG_ASSET");
});

test("incomplete coverage suppresses a new overdue case until recovery", () => {
  const input = { rulesVersion: "v1" as const, asOf: epoch + 101, events: [] };
  for (const coverage of ["DEGRADED", "NEEDS_RESYNC"] as const) {
    expect(reduce(intent, { ...input, coverage }).overdue).toBe(false);
  }
  expect(reduce(intent, { ...input, coverage: "READY" }).overdue).toBe(true);
});

test("amounts round-trip and duplicates and permutations preserve the ledger", () => {
  const units = fc.bigInt({ min: 1n, max: MAX_UNITS });
  const batch = fc.array(fc.record({
    units, order: fc.integer({ min: 0, max: 1000 }), copies: fc.integer({ min: 1, max: 4 })
  }), { minLength: 1, maxLength: 12 });
  fc.assert(fc.property(units, batch, (expectedUnits, rows) => {
    const order = { ...intent, expectedUnits };
    const events = rows.map((row, i) => success(intent.runId, "H" + i, 1 + i,
      [payment(formatAmount(row.units))]));
    const replay = rows.flatMap((row, i) => Array.from({ length: row.copies },
      () => ({ event: events[i]!, order: row.order })))
      .sort((a, b) => a.order - b.order).map(item => item.event);
    const input = { asOf: epoch + 20, coverage: "READY", rulesVersion: "v1" } as const;
    const original = reduce(order, { ...input, events });
    const result = reduce(order, { ...input, events: replay });
    expect(parseAmount(formatAmount(expectedUnits))).toBe(expectedUnits);
    expect(result.allocations).toEqual(original.allocations);
    expect(result.allocations).toHaveLength(rows.length);
    expect(result.amountState).toBe(original.amountState);
    expect(result.openReasons).toEqual(original.openReasons);
    const { receivedUnits, outstandingUnits, excessUnits } = result;
    expect(receivedUnits).toBe(rows.reduce((sum, row) => sum + row.units, 0n));
    expect(receivedUnits + outstandingUnits).toBe(expectedUnits + excessUnits);
    expect(outstandingUnits >= 0n && excessUnits >= 0n && outstandingUnits * excessUnits === 0n).toBe(true);
  }), { numRuns: 100, seed: 1042 });
});

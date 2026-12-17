import cases from "./scenarios.expected.json" with { type: "json" };
import { expect, test } from "vitest";
import { formatAmount, reduce, type CheckedTransaction } from "../../packages/domain/src/index.ts";
import { epoch, payment, sale, success } from "./synthetic.ts";

// The expected results are transcribed from the acceptance table.
const events: Record<string, CheckedTransaction | null> = {
  "T01.1": null,
  "T02.1": success("T02", "H1", 1, [payment("100")]),
  "T03.1": success("T03", "H1", 1, [payment("60")]),
  "T03.2": success("T03", "H1", 1, [payment("60")]),
  "T03.3": success("T03", "H2", 2, [payment("40")]),
  "T04.1": success("T04", "H1", 1, [payment("100")]),
  "T04.2": success("T04", "H2", 2, [payment("100")]),
  "T05.1": success("T05", "H1", 1, [payment("100", { asset: { code: "SSAUSD", issuer: "B" } })]),
  "T06.1": success("T06", "H1", 1, [payment("100", { asset: { code: "OTHER", issuer: "A" } })]),
  "T06.2": success("T06", "H2", 2, [payment("100", { destination: "X" })]),
  "T06.3": success("T06", "H3", 3, [payment("100")], {
    memo: { type: "text", value: "aaaaaaaaaaaaaaaaaaaaaaaa" }
  }),
  "T06.4": success("T06", "H4", 4, [payment("100")], { memo: null }),
  "T07.1": { runId: "T07", mode: "SYNTHETIC", network: "testnet", hash: "H1", status: "FAILED" },
  "T07.2": { runId: "T07", mode: "SYNTHETIC", network: "testnet", hash: "H2", status: "NOT_FOUND" },
  "T07.3": success("T07", "H2", 2, [payment("100")]),
  "T08.1": success("T08", "H1", 1, [payment("60"), payment("40")]),
  "T09.1": success("T09", "H2", 2, [payment("40")]),
  "T09.2": success("T09", "H1", 1, [payment("60")]),
  "T10.1": success("T10", "H1", 1, [payment("99.9999999")]),
  "T10.2": success("T10", "H2", 2, [payment("0.0000001")]),
  "T11a.1": success("T11a", "H1", 100, [payment("100")]),
  "T11b.1": success("T11b", "H1", 101, [payment("100")]),
  "T12.1": success("T12", "H1", 1, [payment("60")]),
  "T12.2": null,
  "T12.3": success("T12", "H2", 102, [payment("40")]),
  "T13.1": success("T13", "H1", 1, [payment("100")])
};

const ids = Object.keys(events);
expect(ids).toHaveLength(26);
expect(cases.map(row => row.id)).toEqual(ids);

test.each(cases)("$id", ({ id, asOf, coverage, outcome, received, outstanding, excess, count, amountState, open, allowed }) => {
  const index = ids.indexOf(id);
  const run = id.split(".")[0]!;
  if (coverage !== "READY" && coverage !== "DEGRADED") throw new Error("Invalid scenario coverage");
  const history = ids.slice(0, index + 1).filter(key => key.startsWith(run + "."));
  const state = reduce(sale(run), {
    rulesVersion: "v1", asOf: epoch + asOf, coverage,
    events: history.map(key => events[key]!)
  });

  expect(state).toMatchObject({
    outcome, amountState, coverage, reviewRequired: open.length > 0,
    overdue: open.includes("OVERDUE"), lateReceipt: open.includes("LATE_RECEIPT"),
    readyForReviewFreeFulfillment: allowed
  });
  expect(formatAmount(state.receivedUnits)).toBe(received);
  expect(formatAmount(state.outstandingUnits)).toBe(outstanding);
  expect(formatAmount(state.excessUnits)).toBe(excess);
  expect(state.allocations).toHaveLength(count);
  expect([...state.openReasons].sort()).toEqual(open.sort());
  if (run === "T06") expect(state.observations.at(-1)?.disposition).toBe(outcome);
  if (run === "T07" && outcome !== "ACCEPTED") expect(state.observations).toHaveLength(0);
  if (run === "T08") {
    expect(state.allocations.map(op => [op.hash, op.opIndex, formatAmount(op.units)]))
      .toEqual([["H1", 0, "60.0000000"], ["H1", 1, "40.0000000"]]);
  }
  if (id === "T09.2") expect(state.allocations.map(op => op.hash)).toEqual(["H1", "H2"]);
});

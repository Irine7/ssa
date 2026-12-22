import { readdirSync, readFileSync } from "node:fs";
import { Networks } from "@stellar/stellar-sdk";
import { decodeTestnetReceipt, verifyProbe, verifyRecordedPayment, type ProbePayment, type Receipt } from "@ssa/stellar";
import { expect, test } from "vitest";
import { formatAmount, parseAmount, reduce, type CheckedTransaction, type PaymentIntent } from "../../../packages/domain/src/index.ts";

const directory = new URL("../../../fixtures/recorded/runs/", import.meta.url);

type CapturedState = {
  asOf: string;
  coverage: "READY";
  version: number;
  operations: { txHash: string; opIndex: number; ledger: number; closedAt: string; amount: string; disposition: string }[];
};

type Capture = {
  schemaVersion: number; rulesVersion: "v1"; mode: "RECORDED_TESTNET"; sourceMode: string;
  network: string; sourceRunId: string; asOf: string; payer: string;
  order: { id: string; externalId: string; destination: string; asset: { code: string; issuer: string };
    memoType: string; memo: string; expected: string; createdAt: string; dueAt: string };
  initial: CapturedState;
  transactions: { mode: string; network: string; expected: ProbePayment; receipt: Receipt; operation: unknown }[];
  steps: { txHash: string; outcome: string; via: string; state: CapturedState }[];
};

test("a recorded two-payment run is available for offline replay", () => {
  expect(readdirSync(directory).some(file => /^[a-f0-9]{64}\.json$/.test(file))).toBe(true);
});

test("the signed Testnet receipt for SALE-1043 has the wrong issuer and credits zero", () => {
  const file = new URL("../wrong-issuer/sale-1043-v1.json", directory);
  const proof = JSON.parse(readFileSync(file, "utf8"));
  const { event, operation } = verifyRecordedPayment(proof.capture.expected, proof.capture.receipt);
  expect(operation).toEqual(proof.capture.operation);
  expect(operation.issuer).not.toBe(proof.order.asset.issuer);
  const intent: PaymentIntent = {
    ...proof.order, mode: "RECORDED_TESTNET", id: "sale-1043", runId: "wrong-issuer-proof",
    expectedUnits: parseAmount(proof.order.expected)
  };
  const result = reduce(intent, {
    rulesVersion: "v1", coverage: "DEGRADED", asOf: event.ledgerClosedAt,
    events: [{ ...event, mode: intent.mode, runId: intent.runId }]
  });
  expect(proof.result).toEqual({ outcome: result.outcome, amountState: result.amountState, received: formatAmount(result.receivedUnits) });
  expect(result).toMatchObject({ outcome: "WRONG_ISSUER", allocations: [], receivedUnits: 0n });
});

for (const file of readdirSync(directory).filter(name => /^[a-f0-9]{64}\.json$/.test(name))) {
  test("RECORDED_TESTNET T03 replays stored XDR and matches every HTTP checkpoint " + file, () => {
    const capture = JSON.parse(readFileSync(new URL(file, directory), "utf8")) as Capture;
    expect(capture).toMatchObject({
      schemaVersion: 1, rulesVersion: "v1", mode: "RECORDED_TESTNET",
      sourceMode: "LIVE_TESTNET", network: "testnet", order: { memoType: "text", externalId: "SALE-1042" }
    });
    const fromIso = (value: string) => Date.parse(value) / 1000;
    const { order } = capture;
    const intent: PaymentIntent = {
      ...order, mode: capture.mode, runId: "offline-replay", expectedUnits: parseAmount(order.expected),
      createdAt: fromIso(order.createdAt), dueAt: fromIso(order.dueAt)
    };
    expect(capture.transactions).toHaveLength(2);
    const ledger: Record<string, CheckedTransaction> = {};
    for (const { mode, network, expected, receipt, operation } of capture.transactions) {
      expect({ mode, network }).toEqual({ mode: "RECORDED_TESTNET", network: "testnet" });
      expect(expected).toMatchObject({ merchant: order.destination, issuer: order.asset.issuer, payer: capture.payer, memo: order.memo });
      expect(verifyProbe(expected, receipt, Networks.TESTNET)).toEqual(operation);
      const event = decodeTestnetReceipt(Networks.TESTNET, expected.hash, receipt);
      expect(event.status).toBe("SUCCESS");
      ledger[expected.hash] = { ...event, mode: intent.mode, runId: intent.runId };
    }
    const hashes = Object.keys(ledger);
    expect(hashes).toHaveLength(2);
    expect(file).toBe(hashes[0] + ".json");
    expect(capture.steps.map(step => [step.txHash, step.outcome, step.via])).toEqual([
      [hashes[0], "ACCEPTED", "HORIZON"],
      [hashes[0], "ALREADY_PROCESSED", "VERIFY_HASH"],
      [hashes[1], "ACCEPTED", "HORIZON"]
    ]);
    const events: CheckedTransaction[] = [];
    function check(state: CapturedState, expectedOutcome: string) {
      const result = reduce(intent, {
        rulesVersion: capture.rulesVersion, coverage: state.coverage, asOf: fromIso(state.asOf), events
      });
      expect(result.outcome).toBe(expectedOutcome);
      expect(state).toMatchObject({
        expected: formatAmount(result.expectedUnits), received: formatAmount(result.receivedUnits),
        outstanding: formatAmount(result.outstandingUnits), excess: formatAmount(result.excessUnits),
        amountState: result.amountState, openReasons: result.openReasons, reviewRequired: result.reviewRequired,
        overdue: result.overdue, lateReceipt: result.lateReceipt, version: result.allocations.length + 1,
        readyForReviewFreeFulfillment: result.readyForReviewFreeFulfillment,
        operations: result.allocations.map(op => ({
          txHash: op.hash, opIndex: op.opIndex, ledger: op.ledger, amount: formatAmount(op.units),
          closedAt: new Date(op.ledgerClosedAt * 1000).toISOString().replace(".000Z", "Z"), disposition: op.disposition
        }))
      });
    }
    check(capture.initial, "NO_EVENT");
    for (const step of capture.steps) {
      events.push(ledger[step.txHash]!);
      check(step.state, step.outcome);
    }
    expect(capture.asOf).toBe(capture.steps.at(-1)?.state.asOf);
  });
}

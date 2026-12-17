import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { captureV1 } from "@ssa/contracts/replay";
import type { ReplayPlan } from "@ssa/db/replay";
import { formatAmount, parseAmount, reduce, type CheckedTransaction, type PaymentIntent } from "@ssa/domain";
import { verifyRecordedPayment } from "@ssa/stellar";
import bundled from "../../../fixtures/recorded/runs/216f78cf1fb9f377155972c13b15cfd7b4c7bafa917b77f1b71b9a9284008df1.json" with { type: "json" };
import { reject } from "./security.ts";

const captureId = "sale-1042-v1";
const bundledDigest = "b669523741e6c499f0c520155024bf01b968d667a00e94701dbc34a17406a878";
const seconds = (value: string) => Date.parse(value) / 1000;
let cached: ReplayPlan | undefined;

export function loadCapture(id: string) {
  if (id !== captureId) reject(404, "CAPTURE_NOT_FOUND");
  if (cached) return cached;
  const digest = createHash("sha256").update(JSON.stringify(bundled)).digest("hex");
  if (digest !== bundledDigest) reject(422, "INVALID_CAPTURE_DIGEST");
  cached = validateCapture(bundled, digest);
  return cached;
}

function validateCapture(input: unknown, digest: string): ReplayPlan {
  const validated = captureV1.safeParse(input);
  if (!validated.success) reject(422, "INVALID_CAPTURE");
  const capture = validated.data;
  const { order } = capture;
  const expectedUnits = parseAmount(order.expected);
  const scope = { mode: capture.mode, runId: capture.sourceRunId } as const;
  const intent: PaymentIntent = {
    ...scope, id: order.id, externalId: order.externalId, destination: order.destination, asset: order.asset,
    memo: order.memo, createdAt: seconds(order.createdAt), dueAt: seconds(order.dueAt), expectedUnits
  };
  if (intent.createdAt < seconds(capture.startedAt) || intent.createdAt > seconds(capture.initial.asOf) ||
      capture.steps[2].state.asOf !== capture.asOf) reject(422, "INVALID_CAPTURE_TIMELINE");

  const sources = new Map<string, { event: CheckedTransaction; envelopeXdr: string }>();
  for (const { expected, receipt, operation } of capture.transactions) {
    if (expected.memo !== order.memo || expected.issuer !== order.asset.issuer ||
        expected.merchant !== order.destination || expected.payer !== capture.payer || sources.has(expected.hash)) {
      reject(422, "INVALID_CAPTURE_PAYMENT");
    }
    const verified = verifyRecordedPayment(expected, receipt);
    if (!isDeepStrictEqual(verified.operation, operation)) reject(422, "INVALID_CAPTURE_PAYMENT");
    sources.set(expected.hash, { event: { ...verified.event, ...scope }, envelopeXdr: receipt.envelopeXdr });
  }
  const [first, second] = [...sources.keys()];
  const expectedTrace = [
    { txHash: first, outcome: "ACCEPTED", via: "HORIZON" },
    { txHash: first, outcome: "ALREADY_PROCESSED", via: "VERIFY_HASH" },
    { txHash: second, outcome: "ACCEPTED", via: "HORIZON" }
  ];
  if (!isDeepStrictEqual(capture.steps.map(({ txHash, outcome, via }) => ({ txHash, outcome, via })), expectedTrace)) {
    reject(422, "INVALID_CAPTURE_TRACE");
  }

  const events: CheckedTransaction[] = [];
  let previousAsOf = seconds(capture.initial.asOf);
  function check(state: typeof capture.initial, outcome: string) {
    const asOf = seconds(state.asOf);
    if (asOf < previousAsOf) reject(422, "INVALID_CAPTURE_TIMELINE");
    previousAsOf = asOf;
    const result = reduce(intent, { rulesVersion: capture.rulesVersion, coverage: state.coverage, asOf, events });
    const recorded = {
      asOf: state.asOf, coverage: result.coverage, expected: formatAmount(result.expectedUnits),
      received: formatAmount(result.receivedUnits), outstanding: formatAmount(result.outstandingUnits),
      excess: formatAmount(result.excessUnits), amountState: result.amountState, openReasons: result.openReasons,
      reviewRequired: result.reviewRequired, overdue: result.overdue, lateReceipt: result.lateReceipt,
      readyForReviewFreeFulfillment: result.readyForReviewFreeFulfillment, version: result.allocations.length + 1,
      operations: result.allocations.map(op => ({
        txHash: op.hash, opIndex: op.opIndex, ledger: op.ledger,
        closedAt: new Date(op.ledgerClosedAt * 1000).toISOString().replace(".000Z", "Z"),
        amount: formatAmount(op.units), asset: op.asset, disposition: op.disposition
      }))
    };
    if (result.outcome !== outcome || !isDeepStrictEqual(recorded, state)) reject(422, "INVALID_CAPTURE_RESULT");
    return result;
  }

  check(capture.initial, "NO_EVENT");
  const steps = capture.steps.map(({ txHash, outcome, state }) => {
    const source = sources.get(txHash)!;
    events.push(source.event);
    const result = check(state, outcome);
    return {
      ...source, outcome, asOf: new Date(state.asOf), amountState: result.amountState,
      receivedUnits: result.receivedUnits, outstandingUnits: result.outstandingUnits, excessUnits: result.excessUnits,
      allocations: result.allocations.length, version: state.version, openReasons: result.openReasons
    };
  });
  return { captureId, digest, intent, startedAt: new Date(capture.startedAt), initialAsOf: new Date(capture.initial.asOf), steps };
}

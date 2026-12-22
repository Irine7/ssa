import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import * as v1 from "@ssa/contracts/v1";
import { reviewCases } from "@ssa/contracts/review";
import type { DemoAmount, ProbePayment, Receipt, verifyProbe } from "@ssa/stellar";
import { connectComposeApi, startLocalApi, startLocalWorker, type ApiClient } from "./local-api.ts";
import { read, reverifyProcessedPayment, sampleMerchant, waitFor } from "./merchant.ts";
import { writePublicFixture } from "./public-fixture.ts";

type RecordedPayment = {
  mode: "RECORDED_TESTNET";
  network: "testnet";
  expected: ProbePayment;
  receipt: Receipt;
  operation: ReturnType<typeof verifyProbe>;
};

type Settings = {
  step: boolean;
  serve: boolean;
  wrongIssuer?: boolean;
  setupDemo: (wrongIssuer?: boolean) => Promise<{
    issuer: string; payer: string; merchant: string;
    send: (amount: DemoAmount, memo: string, useAlternate?: boolean) => Promise<ProbePayment>;
  }>;
  verify: (payment: ProbePayment) => Promise<RecordedPayment>;
};

type Merchant = Awaited<ReturnType<typeof sampleMerchant>>;
const captures = process.env.SSA_CAPTURE_DIR
  ? pathToFileURL(process.env.SSA_CAPTURE_DIR + "/runs/")
  : new URL("../../../fixtures/recorded/runs/", import.meta.url);

async function observe(merchant: Merchant, received: string) {
  return waitFor(async () => {
    const order = await merchant.readOrder();
    if (order.received !== received || order.coverage !== "READY") return;
    const summary = await merchant.readSummary();
    if (summary.coverage !== "READY" || summary.received !== received) return;
    if (order.expected !== summary.expected || order.outstanding !== summary.outstanding ||
        order.excess !== summary.excess || +new Date(summary.asOf) < +new Date(order.createdAt) ||
        order.operations.some(op => +new Date(op.closedAt) > +new Date(summary.asOf))) {
      throw new Error("ORDER_AND_SUMMARY_DISAGREE");
    }
    const { expected, outstanding, excess, amountState, openReasons, overdue, lateReceipt,
      reviewRequired, readyForReviewFreeFulfillment, version, operations } = order;
    return {
      asOf: summary.asOf, coverage: summary.coverage, expected, received, outstanding, excess, amountState,
      openReasons, overdue, lateReceipt, reviewRequired, readyForReviewFreeFulfillment, version, operations
    };
  }, "ORDER_COVERAGE_OR_AMOUNT_TIMEOUT");
}

type Observation = Awaited<ReturnType<typeof observe>>;

function checkStep(state: Observation, hashes: string[]) {
  const count = hashes.length;
  const [received, outstanding, amountState] = count === 0 ? ["0.0000000", "100.0000000", "UNPAID"]
    : count === 1 ? ["60.0000000", "40.0000000", "PARTIAL"] : ["100.0000000", "0.0000000", "EXACT"];
  const amounts = ["60.0000000", "40.0000000"];
  if (state.expected !== "100.0000000" || state.received !== received || state.outstanding !== outstanding ||
      state.excess !== "0.0000000" || state.amountState !== amountState || state.version !== count + 1 ||
      state.overdue || state.lateReceipt || state.reviewRequired !== (count === 1) ||
      state.readyForReviewFreeFulfillment !== (count === 2) ||
      JSON.stringify(state.openReasons) !== JSON.stringify(count === 1 ? ["SHORT_PAYMENT"] : []) ||
      state.operations.length !== count || state.operations.some((op, index) =>
        op.txHash !== hashes[index] || op.opIndex !== 0 || op.disposition !== "ACCEPTED" || op.amount !== amounts[index])) {
    throw new Error("UNEXPECTED_ORDER_STATE");
  }
}

function show(stage: string, state: Observation) {
  console.log("LIVE_TESTNET", stage, {
    state: state.amountState, received: state.received, outstanding: state.outstanding,
    allocations: state.operations.length, version: state.version, coverage: state.coverage
  });
}

async function demonstrateWrongIssuer(api: ApiClient, sale: Merchant, send: Awaited<ReturnType<Settings["setupDemo"]>>["send"],
  verify: Settings["verify"]) {
  const base = v1.prefix + "/runs/" + sale.run.id;
  const input = { ...sale.input, externalId: "SALE-1043" };
  const order = v1.instruction.parse(await read(await api.post(base + "/intents", input, "demo-wrong-issuer-v1"), 201));
  const payment = await send("60.0000000", order.memo, true);
  const capture = await verify(payment);
  const [detail, review] = await waitFor(async () => {
    const detail = v1.detail.parse(await read(await api.get(base + "/intents/" + order.id), 200));
    const op = detail.operations.find(item => item.txHash === payment.hash);
    if (!op) return;
    if (payment.issuer === order.asset.issuer || op.asset.code !== order.asset.code || op.asset.issuer !== payment.issuer ||
        op.disposition !== "WRONG_ISSUER" || detail.received !== "0.0000000" || detail.amountState !== "UNPAID" ||
        !detail.openReasons.includes("WRONG_ISSUER")) throw new Error("WRONG_ISSUER_SETTLEMENT_MISMATCH");
    const queue = reviewCases.parse(await read(await api.get(base + "/exceptions?code=WRONG_ISSUER&externalId=" + order.externalId), 200));
    const review = queue.items.find(item => item.payment?.txHash === payment.hash);
    if (review) return [detail, review] as const;
  }, "WRONG_ISSUER_REVIEW_TIMEOUT");
  const first = await sale.readOrder();
  if (first.amountState !== "EXACT" || first.received !== "100.0000000") throw new Error("OTHER_ORDER_CHANGED");
  const evidence = await read(await api.get(base + "/intents/" + order.id + "/evidence"), 200);
  await writePublicFixture(new URL("../wrong-issuer/" + payment.hash + ".json", captures), { capture, detail, review, evidence });
  console.log("T05 LIVE_TESTNET PASS", {
    hash: payment.hash, ledger: capture.operation.ledger, opIndex: capture.operation.opIndex,
    expectedIssuer: order.asset.issuer, observedIssuer: payment.issuer, received: detail.received,
    order: api.origin + "/orders/" + order.id + "?run=" + sale.run.id,
    review: api.origin + "/exceptions/" + review.id + "?run=" + sale.run.id
  });
}

export async function runLiveDemo(settings: Settings) {
  const compose = process.env.SSA_COMPOSE_API !== undefined;
  if (compose && settings.serve) throw new Error("COMPOSE_SERVICES_ALREADY_RUNNING");
  if (!compose) {
    const db = new URL(process.env.DATABASE_URL ?? "postgresql://invalid");
    if (db.hostname !== "127.0.0.1" || db.pathname !== "/ssa_test") throw new Error("DISPOSABLE_DATABASE_REQUIRED");
  }
  if (settings.step && !process.stdin.isTTY) throw new Error("STEP_REQUIRES_TERMINAL");
  const localApi = compose ? undefined : await startLocalApi();
  const api = localApi ?? await connectComposeApi();
  const worker = localApi ? startLocalWorker() : undefined;
  try {
    const { issuer, payer, merchant, send } = await settings.setupDemo(settings.wrongIssuer);
    const sale = await sampleMerchant(api, {
      mode: "LIVE_TESTNET", network: "testnet", destination: merchant, asset: { code: "SSAUSD", issuer }
    });
    const { run, instruction } = sale;
    await waitFor(async () => {
      const response = await api.get(v1.prefix + "/health");
      if (response.status === 503) return;
      return v1.health.parse(await read(response, 200));
    }, "WORKER_HEALTH_TIMEOUT");
    const initial = await observe(sale, "0.0000000");
    checkStep(initial, []);

    const first = await send("60.0000000", instruction.memo);
    const firstReceipt = await settings.verify(first);
    const afterFirst = await observe(sale, "60.0000000");
    checkStep(afterFirst, [first.hash]);
    show("FIRST_PAYMENT", afterFirst);

    await reverifyProcessedPayment(api, sale, first.hash);
    const afterRepeat = await observe(sale, "60.0000000");
    checkStep(afterRepeat, [first.hash]);
    show("ALREADY_PROCESSED", afterRepeat);

    if (settings.step) {
      const input = createInterface({ input: process.stdin, output: process.stdout });
      try { await input.question("Press Enter to send the remaining 40 SSAUSD. "); }
      finally { input.close(); }
    }
    if (Date.now() >= Date.parse(instruction.dueAt)) throw new Error("ORDER_DEADLINE_PASSED");
    const second = await send("40.0000000", instruction.memo);
    const secondReceipt = await settings.verify(second);
    const afterSecond = await observe(sale, "100.0000000");
    checkStep(afterSecond, [first.hash, second.hash]);
    show("SECOND_PAYMENT", afterSecond);

    const capture = {
      schemaVersion: 1, rulesVersion: run.rulesVersion, mode: "RECORDED_TESTNET", network: run.network,
      sourceMode: run.mode, sourceRunId: run.id, startedAt: run.startedAt, asOf: afterSecond.asOf,
      order: {
        id: instruction.id, externalId: instruction.externalId, destination: merchant,
        asset: instruction.asset, memoType: instruction.memoType, memo: instruction.memo,
        expected: instruction.amount, dueAt: instruction.dueAt, createdAt: sale.order.createdAt
      },
      payer, initial, transactions: [firstReceipt, secondReceipt],
      steps: [
        { txHash: first.hash, outcome: "ACCEPTED", via: "HORIZON", state: afterFirst },
        { txHash: first.hash, outcome: "ALREADY_PROCESSED", via: "VERIFY_HASH", state: afterRepeat },
        { txHash: second.hash, outcome: "ACCEPTED", via: "HORIZON", state: afterSecond }
      ]
    };
    const file = first.hash + ".json";
    await writePublicFixture(new URL(file, captures), capture);
    const snapshot = compose ? "output/testnet/runs/" : "fixtures/recorded/runs/";
    console.log("T03 LIVE_TESTNET PASS", { runId: run.id, order: sale.url, snapshot: snapshot + file });
    for (const payment of [first, second]) {
      console.log("https://horizon-testnet.stellar.org/transactions/" + payment.hash);
    }
    if (settings.wrongIssuer) await demonstrateWrongIssuer(api, sale, send, settings.verify);
    if (settings.serve && localApi && worker) await Promise.race([localApi.exited, worker.exited]);
  } finally {
    await Promise.all([worker?.stop(), localApi?.stop()]);
  }
}

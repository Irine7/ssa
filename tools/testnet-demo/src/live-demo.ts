import { createInterface } from "node:readline/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import * as v1 from "@ssa/contracts/v1";
import type { DemoAmount, ProbePayment, Receipt, verifyProbe } from "@ssa/stellar";
import { connectComposeApi, startLocalApi, startLocalWorker } from "./local-api.ts";
import { read, sampleMerchant } from "./merchant.ts";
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
  setupDemo: () => Promise<{
    issuer: string; payer: string; merchant: string;
    send: (amount: DemoAmount, memo: string) => Promise<ProbePayment>;
  }>;
  verify: (payment: ProbePayment) => Promise<RecordedPayment>;
};

type Merchant = Awaited<ReturnType<typeof sampleMerchant>>;
const captures = process.env.SSA_CAPTURE_DIR
  ? pathToFileURL(process.env.SSA_CAPTURE_DIR + "/runs/")
  : new URL("../../../fixtures/recorded/runs/", import.meta.url);

async function waitFor<T>(check: () => Promise<T | undefined>, timeoutCode: string) {
  const end = Date.now() + 90_000;
  do {
    const value = await check();
    if (value !== undefined) return value;
    await sleep(1000);
  } while (Date.now() < end);
  throw new Error(timeoutCode);
}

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
    const { issuer, payer, merchant, send } = await settings.setupDemo();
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

    const queued = v1.verificationQueued.parse(await read(
      await api.post(sale.orderPath + "/verify", { txHash: first.hash }), 202));
    const repeatedCheck = await waitFor(async () => {
      const check = v1.verificationCheck.parse(await read(await api.get(queued.url), 200));
      if (check.status === "NEEDS_REVIEW") throw new Error("REVERIFY_NEEDS_REVIEW");
      if (check.status === "DONE") return check;
    }, "REVERIFY_TIMEOUT");
    if (repeatedCheck.txHash !== first.hash || repeatedCheck.intentId !== instruction.id ||
        repeatedCheck.result?.outcome !== "ALREADY_PROCESSED") throw new Error("REVERIFY_NOT_IDEMPOTENT");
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
    if (settings.serve && localApi && worker) await Promise.race([localApi.exited, worker.exited]);
  } finally {
    await Promise.all([worker?.stop(), localApi?.stop()]);
  }
}

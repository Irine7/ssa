import { createHash } from "node:crypto";
import { formatAmount, type CheckedTransaction, type PaymentIntent } from "@ssa/domain";
import type { PrismaClient } from "../generated/client.ts";
import { getIntent, recordInTransaction, transactionOptions, type Tx } from "./index.ts";

export type ReplayPlan = {
  captureId: string;
  digest: string;
  intent: PaymentIntent;
  startedAt: Date;
  initialAsOf: Date;
  steps: readonly {
    event: CheckedTransaction;
    envelopeXdr: string;
    asOf: Date;
    outcome: "ACCEPTED" | "ALREADY_PROCESSED";
    receivedUnits: bigint;
    outstandingUnits: bigint;
    excessUnits: bigint;
    amountState: string;
    version: number;
    allocations: number;
    openReasons: readonly string[];
  }[];
};

const route = "POST /replay/next";
const requestDigest = createHash("sha256").update("{}").digest("hex");
const iso = (date: Date) => date.toISOString().replace(".000Z", "Z");

function reject(status: number, code: string): never {
  throw Object.assign(new Error(code), { status, code });
}

function progress(runId: string, intentId: string, plan: ReplayPlan, completedSteps: number, asOf: Date) {
  return {
    runId, intentId, mode: "RECORDED_TESTNET" as const, captureId: plan.captureId, asOf: iso(asOf),
    completedSteps, totalSteps: plan.steps.length, complete: completedSteps === plan.steps.length
  };
}

export function importReplay(db: PrismaClient, plan: ReplayPlan, seedId?: string) {
  const { intent, startedAt, initialAsOf, captureId, digest } = plan;
  return db.$transaction(async tx => {
    if (seedId) {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"replay-seed:" + seedId}, 0))`;
      const state = await tx.replayState.findUnique({ where: { runId: seedId }, include: { run: true } });
      if (state) {
        if (state.captureId !== captureId || state.captureDigest !== digest) reject(409, "REPLAY_SOURCE_CHANGED");
        return progress(seedId, state.intentId, plan, state.nextStep, state.run.asOf);
      }
    }
    const run = await tx.run.create({
      data: {
        ...(seedId ? { id: seedId } : {}),
        mode: "RECORDED_TESTNET", merchantG: intent.destination, assetCode: intent.asset.code,
        issuerG: intent.asset.issuer, startedAt, asOf: initialAsOf, coverage: "READY", rulesVersion: "v1"
      }
    });
    const order = await tx.paymentIntent.create({
      data: {
        runId: run.id, externalId: intent.externalId, memo: intent.memo,
        expectedUnits: intent.expectedUnits, createdAt: new Date(intent.createdAt * 1000),
        dueAt: new Date(intent.dueAt * 1000)
      }
    });
    await tx.intentSnapshot.create({
      data: { runId: run.id, intentId: order.id, computedAt: order.createdAt, rulesVersion: run.rulesVersion }
    });
    await tx.replayState.create({
      data: { runId: run.id, intentId: order.id, captureId, captureDigest: digest }
    });
    await tx.auditEvent.create({
      data: { runId: run.id, entityId: order.id, actor: "replay", action: "INTENT_CREATED", occurredAt: order.createdAt,
        after: { captureId, captureDigest: digest, sourceRunId: intent.runId, sourceIntentId: intent.id } }
    });
    return progress(run.id, order.id, plan, 0, initialAsOf);
  }, transactionOptions);
}

export async function readReplay(tx: Tx, runId: string, loadCapture: (id: string) => ReplayPlan) {
  const state = await tx.replayState.findUnique({ where: { runId }, include: { run: true } });
  if (!state) reject(404, "NOT_FOUND");
  const plan = loadCapture(state.captureId);
  if (state.captureDigest !== plan.digest) reject(409, "REPLAY_SOURCE_CHANGED");
  return {
    ...progress(runId, state.intentId, plan, state.nextStep, state.run.asOf),
    externalId: plan.intent.externalId, expected: formatAmount(plan.intent.expectedUnits),
    steps: plan.steps.slice(0, state.nextStep).map(step => ({
      txHash: step.event.hash, outcome: step.outcome, amountState: step.amountState,
      received: formatAmount(step.receivedUnits), outstanding: formatAmount(step.outstandingUnits),
      allocations: step.allocations, asOf: iso(step.asOf)
    }))
  };
}

export function advanceReplay(db: PrismaClient, runId: string, key: string, loadCapture: (id: string) => ReplayPlan) {
  return db.$transaction(async tx => {
    // All step and retry requests for this replay serialize on one row.
    await tx.$queryRaw`SELECT run_id FROM replay_states WHERE run_id = ${runId}::uuid FOR UPDATE`;
    const state = await tx.replayState.findUnique({ where: { runId }, include: { run: true } });
    if (!state) {
      const run = await tx.run.findUnique({ where: { id: runId } });
      if (!run) reject(404, "NOT_FOUND");
      reject(403, "REPLAY_RUN_REQUIRED");
    }
    const previous = await tx.idempotency.findUnique({ where: { runId_route_key: { runId, route, key } } });
    if (previous) {
      if (previous.requestDigest !== requestDigest) reject(409, "IDEMPOTENCY_CONFLICT");
      return previous.responseBody;
    }

    const plan = loadCapture(state.captureId);
    if (plan.digest !== state.captureDigest) reject(409, "REPLAY_SOURCE_CHANGED");
    const step = plan.steps[state.nextStep];
    if (!step) reject(409, "REPLAY_COMPLETE");
    const priorAsOf = state.nextStep === 0 ? plan.initialAsOf : plan.steps[state.nextStep - 1]!.asOf;
    if (state.run.coverage !== "READY" || +state.run.asOf !== +priorAsOf) reject(409, "REPLAY_STATE_MISMATCH");

    const outcome = await recordInTransaction(tx, {
      runId, intentId: state.intentId, event: { ...step.event, runId, mode: "RECORDED_TESTNET" },
      envelopeXdr: step.envelopeXdr, observedAt: step.asOf, provider: "recorded-testnet"
    });
    const { snapshot } = await getIntent(tx, runId, state.intentId);
    const allocations = await tx.allocation.count({ where: { runId, intentId: state.intentId } });
    const cases = await tx.exception.findMany({
      where: { runId, intentId: state.intentId, status: { in: ["OPEN", "ACKNOWLEDGED"] } },
      select: { code: true }
    });
    const reasons = [...new Set(cases.map(item => item.code))].sort();
    if (outcome !== step.outcome || snapshot.receivedUnits.toFixed(0) !== String(step.receivedUnits) ||
        allocations !== step.allocations || snapshot.version !== step.version || snapshot.state !== step.amountState ||
        reasons.join(",") !== [...step.openReasons].sort().join(",")) reject(409, "REPLAY_STATE_MISMATCH");

    const completedSteps = state.nextStep + 1;
    const body = {
      ...progress(runId, state.intentId, plan, completedSteps, step.asOf),
      txHash: step.event.hash, outcome: step.outcome, amountState: snapshot.state,
      received: formatAmount(step.receivedUnits), outstanding: formatAmount(step.outstandingUnits),
      excess: formatAmount(step.excessUnits), allocations, version: snapshot.version
    };
    await tx.run.update({ where: { id: runId }, data: { asOf: step.asOf } });
    await tx.replayState.update({ where: { runId }, data: { nextStep: completedSteps } });
    await tx.idempotency.create({
      data: { runId, route, key, requestDigest, responseStatus: 200, responseBody: body, createdAt: step.asOf }
    });
    return body;
  }, transactionOptions);
}

import { setTimeout as sleep } from "node:timers/promises";
import { connect, createIntent, getIntent } from "../../../packages/db/src/index.ts";
import { currentCoverage, requestVerification, workerReady } from "../../../packages/db/src/worker.ts";
import type { ProbePayment } from "@ssa/stellar";
import { startLocalWorker } from "./local-api.ts";

async function waitFor<T>(check: () => Promise<T | undefined>) {
  const end = Date.now() + 75_000;
  do {
    const result = await check();
    if (result !== undefined) return result;
    await sleep(1000);
  } while (Date.now() < end);
  throw new Error("WORKER_EVIDENCE_TIMEOUT");
}

export async function proveWorkerRestart(
  send: (prepare: (addresses: Pick<ProbePayment, "issuer" | "merchant">) => Promise<string>) => Promise<ProbePayment>,
  verify: (payment: ProbePayment) => Promise<unknown>
) {
  const url = new URL(process.env.DATABASE_URL ?? "postgresql://invalid");
  if (url.hostname !== "127.0.0.1" || url.pathname !== "/ssa_test") throw new Error("DISPOSABLE_DATABASE_REQUIRED");
  const db = connect(url.href);
  let worker: ReturnType<typeof startLocalWorker> | undefined;
  let order: { id: string; runId: string } | undefined;

  async function stop() {
    await worker?.stop();
    worker = undefined;
  }

  const clock = () => new Date(Math.floor(Date.now() / 1000) * 1000);
  try {
    const payment = await send(async ({ issuer, merchant }) => {
      const now = clock();
      const session = await db.run.create({ data: {
        mode: "LIVE_TESTNET", merchantG: merchant, issuerG: issuer, assetCode: "SSAUSD", startedAt: now, asOf: now
      } });
      const intent = await createIntent(db, {
        runId: session.id, key: "a07-worker-restart", externalId: "SALE-1042", expectedUnits: 1_000_000_000n,
        createdAt: now, dueAt: new Date(+now + 3600000)
      });
      order = { id: intent.id, runId: session.id };
      worker = startLocalWorker();
      await waitFor(async () => {
        const { run } = await getIntent(db, session.id, intent.id);
        const point = await db.sourceCheckpoint.findUnique({ where: {
          runId_source: { runId: session.id, source: "horizon" }
        } });
        if (point?.cursor && await currentCoverage(db, run, clock()) === "READY") return point.cursor;
      });
      await stop();
      if (await workerReady(db, clock())) throw new Error("WORKER_STILL_READY");
      console.log("A07 worker stopped after a committed scan. Submitting one payment.");
      return intent.memo;
    });
    if (!order) throw new Error("MISSING_RESTART_ORDER");
    const { runId, id } = order;
    await verify(payment);
    const before = await getIntent(db, runId, id);
    if (before.snapshot.receivedUnits.toFixed(0) !== "0" ||
        await currentCoverage(db, before.run, clock()) !== "DEGRADED") throw new Error("STOPPED_STATE_MISMATCH");
    console.log("A07 stopped worker. Coverage DEGRADED and zero allocations.");

    worker = startLocalWorker();
    await waitFor(async () => {
      const row = await getIntent(db, runId, id);
      if (row.snapshot.receivedUnits.toFixed(0) === "600000000" &&
          await currentCoverage(db, row.run, clock()) === "READY") return true;
    });
    const check = await requestVerification(db, runId, id, payment.hash, clock());
    await waitFor(async () => {
      const row = await db.verificationRequest.findUniqueOrThrow({ where: { runId_id: { runId, id: check.id } } });
      if (row.status === "DONE") {
        if (JSON.stringify(row.result) !== '{"outcome":"ALREADY_PROCESSED"}') throw new Error("REVERIFY_NOT_IDEMPOTENT");
        return true;
      }
    });
    const after = await getIntent(db, runId, id);
    const allocations = await db.allocation.count({ where: { runId, intentId: id } });
    if (allocations !== 1 || after.snapshot.version !== 2 ||
        after.snapshot.receivedUnits.toFixed(0) !== "600000000" || after.snapshot.state !== "PARTIAL") {
      throw new Error("EXACTLY_ONCE_MISMATCH");
    }
    console.log("A07 RESTART PASS", { hash: payment.hash, allocations, version: 2, state: "PARTIAL", received: "60.0000000" });
  } finally {
    await stop();
    await db.$disconnect();
  }
}

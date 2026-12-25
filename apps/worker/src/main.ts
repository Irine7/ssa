import {shiftWorker} from "../../../packages/db/src/shift.ts";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { connect } from "../../../packages/db/src/index.ts";
import { retryDelay, staleMs } from "../../../packages/db/src/worker.ts";
import { testnetProviders } from "./providers.ts";
import { clock, workerCycle } from "./worker.ts";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL_REQUIRED");
const db = connect(process.env.DATABASE_URL);
const id = randomUUID();
const advanceShift=shiftWorker(db);
const stop = new AbortController();
const providers = testnetProviders();
process.once("SIGINT", () => stop.abort());
process.once("SIGTERM", () => stop.abort());
let failures = 0;
try {
  while (!stop.signal.aborted) {
    let delay = 5000;
    try {
      const result = await workerCycle(db, providers, id, clock, stop.signal);
      await advanceShift();
      failures = result.ready ? 0 : failures + 1;
      if (!result.ready) delay = retryDelay(failures, result.retryAfterMs);
      await db.workerHeartbeat.deleteMany({ where: { seenAt: { lt: new Date(+clock() - 2 * staleMs) } } });
      console.log(JSON.stringify({ kind: "WORKER_HEALTH", ready: result.ready, code: result.code }));
    } catch {
      await db.workerHeartbeat.updateMany({ where: { id }, data: { ready: false } }).catch(() => undefined);
      console.warn(JSON.stringify({ kind: "WORKER_HEALTH", ready: false, code: "WORKER_TICK_FAILED" }));
      delay = retryDelay(++failures);
    }
    await sleep(delay, undefined, { signal: stop.signal }).catch(error => {
      if (!stop.signal.aborted) throw error;
    });
  }
} finally {
  await db.workerHeartbeat.deleteMany({ where: { id } }).catch(() => undefined);
  await db.$disconnect();
}

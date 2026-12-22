import { randomUUID } from "node:crypto";
import { decodeTestnetReceipt } from "../../../packages/stellar/src/index.ts";
import { connect } from "../../../packages/db/src/index.ts";
import {
  claimJob, claimPoll, closeDeadlines, commitPage, completeJobWithOutcome, failPoll, refreshCoverage, sourceDiagnostics, staleMs,
  type Job, type Verification
} from "../../../packages/db/src/worker.ts";
import { ProviderError, type Providers, type ProviderState } from "./providers.ts";

type DB = ReturnType<typeof connect>;
export const clock = () => new Date(Math.floor(Date.now() / 1000) * 1000);

async function verify(db: DB, providers: Providers, state: ProviderState, job: Job, now: () => Date): Promise<Verification> {
  const response = await providers.receipt(job.hash);
  let decoded = decodeTestnetReceipt(state.passphrase, job.hash, response);
  let envelopeXdr = typeof response.envelopeXdr === "string" ? response.envelopeXdr : undefined;
  let feeBump = response.feeBump === true;
  if (decoded.status === "NOT_FOUND") {
    const saved = await db.txCheck.findUnique({ where: { runId_hash: { runId: job.runId, hash: job.hash } } });
    if (saved?.status === "SUCCESS" && saved.envelopeXdr && saved.closedAt && saved.applicationOrder !== null) {
      // A stale lookup never replaces previously verified evidence.
      envelopeXdr = saved.envelopeXdr;
      feeBump = saved.feeBump;
      decoded = decodeTestnetReceipt(state.passphrase, job.hash, {
        status: "SUCCESS", txHash: job.hash, ledger: Number(saved.ledger), applicationOrder: saved.applicationOrder,
        createdAt: String(saved.closedAt.getTime() / 1000), envelopeXdr, feeBump: saved.feeBump
      });
    }
  }
  const observedAt = now();
  const gap = decoded.status === "NOT_FOUND" && !!job.discoveredAt && job.discoveredAt < state.oldestRpcAt;
  const future = decoded.status === "SUCCESS" && decoded.ledgerClosedAt * 1000 > +observedAt;
  const event = { ...(future || gap ? { ...decoded, status: "UNVERIFIED" as const } : decoded),
    runId: job.runId, mode: "LIVE_TESTNET" as const };
  const retry = !gap && (event.status === "NOT_FOUND" || event.status === "UNVERIFIED");
  return { code: gap ? "RPC_HISTORY_GAP" : event.status, retry, gap, delivery: {
    runId: job.runId, observedAt, provider: "stellar-testnet-rpc", event,
    ...(decoded.status === "SUCCESS" && envelopeXdr ? { envelopeXdr, feeBump } : {})
  } };
}

export async function workerCycle(db: DB, providers: Providers, workerId: string, now = clock, signal?: AbortSignal) {
  const requestId = randomUUID();
  const started = performance.now();
  function report(runId: string | null, jobKind: string, status: string, reasonCode: string, attempts: number,
    since = started, metrics = {}) {
    console.log(JSON.stringify({ kind: "WORKER_JOB", requestId, runId, jobKind,
      durationMs: Math.round(performance.now() - since), status, reasonCode, attempts, ...metrics }));
  }
  const heartbeat = async (ready: boolean) => {
    const seenAt = now();
    await db.workerHeartbeat.upsert({ where: { id: workerId }, create: { id: workerId, ready, seenAt },
      update: { ready, seenAt } });
  };
  const runs = await db.run.findMany({
    where: { mode: "LIVE_TESTNET", coverage: { not: "NEEDS_RESYNC" } }, orderBy: { id: "asc" }
  });
  if (!runs.length) {
    await heartbeat(true);
    return { ready: true, code: "IDLE", retryAfterMs: 0 };
  }
  let state: ProviderState;
  try {
    state = await providers.state();
  } catch (error) {
    const resync = error instanceof ProviderError && error.code === "NETWORK_MISMATCH";
    await heartbeat(false);
    await db.run.updateMany({ where: { mode: "LIVE_TESTNET", coverage: { not: "NEEDS_RESYNC" } },
      data: { coverage: resync ? "NEEDS_RESYNC" : "DEGRADED" } });
    const code = error instanceof ProviderError ? error.code : "PROVIDER_UNAVAILABLE";
    report(null, "SOURCE_STATE", "DEGRADED", code, 1, started, { providerErrors: 1 });
    return { ready: false, code,
      retryAfterMs: error instanceof ProviderError ? error.retryAfterMs : 0 };
  }
  const fresh = () => +now() - +state.closedAt <= staleMs && +state.closedAt <= +now() && state.lag <= 3;
  for (const run of runs) {
    if (signal?.aborted) break;
    const checkpoint = await claimPoll(db, run.id, now());
    if (!checkpoint) continue;
    const pollStarted = performance.now();
    const minLedger = Math.min(state.horizonLatest, state.rpcLatest);
    const gap = checkpoint.scannedLedger === null ? run.startedAt < state.oldestHorizonAt
      : checkpoint.scannedLedger < BigInt(state.horizonOldest) || checkpoint.scannedLedger > BigInt(minLedger);
    if (gap) {
      await failPoll(db, run.id, checkpoint.leaseToken, 1, now(), "LEDGER_HISTORY_GAP", 0, true);
      report(run.id, "POLL", "NEEDS_RESYNC", "LEDGER_HISTORY_GAP", 1, pollStarted);
      continue;
    }
    try {
      const page = await providers.page(run.merchantG, checkpoint.cursor);
      const committed = await commitPage(db, run.id, checkpoint.leaseToken, page, {
        ledger: minLedger, closedAt: state.closedAt, fresh: fresh() && run.startedAt <= state.closedAt
      }, now());
      report(run.id, "POLL", committed ? "DONE" : "SKIPPED", committed ? "PAGE_COMMITTED" : "LEASE_LOST",
        checkpoint.pollFailures + 1, pollStarted, { candidates: page.candidates.length, drained: page.drained });
    } catch (error) {
      const code = error instanceof ProviderError ? error.code : "POLL_FAILED";
      await failPoll(db, run.id, checkpoint.leaseToken, checkpoint.pollFailures + 1, now(),
        code, error instanceof ProviderError ? error.retryAfterMs : 0);
      report(run.id, "POLL", "DEGRADED", code, checkpoint.pollFailures + 1, pollStarted, { providerErrors: 1 });
    }
  }

  for (let count = 0; count < 20 && !signal?.aborted; count++) {
    const job = await claimJob(db, now());
    if (!job) break;
    const checkStarted = performance.now();
    let result: Verification;
    try {
      result = await verify(db, providers, state, job, now);
    } catch (error) {
      result = { retry: true, code: error instanceof ProviderError ? error.code : "VERIFY_FAILED",
        retryAfterMs: error instanceof ProviderError ? error.retryAfterMs : 0 };
    }
    const completed = await completeJobWithOutcome(db, job, result, now());
    if (!completed) continue;
    report(job.runId, "VERIFY", completed.status, completed.outcome, job.attempts + 1, checkStarted, {
      checked: 1, credited: completed.outcome === "ACCEPTED" ? 1 : 0,
      duplicateDeliveries: completed.outcome === "ALREADY_PROCESSED" ? 1 : 0,
      providerErrors: result.delivery ? 0 : 1,
      ledgerAgeMs: job.discoveredAt ? Math.max(0, +now() - +job.discoveredAt) : null
    });
  }
  const ready = fresh();
  for (const run of runs) {
    if (signal?.aborted) break;
    if (!ready) {
      await db.run.updateMany({ where: { id: run.id, coverage: "READY" }, data: { coverage: "DEGRADED" } });
    } else if (await refreshCoverage(db, run.id, now())) {
      await closeDeadlines(db, run.id, now());
    }
    const { checkpoint, pending, oldestPending } = await sourceDiagnostics(db, run.id);
    report(run.id, "QUEUE", checkpoint?.coverage ?? "DEGRADED", checkpoint?.lastErrorCode ?? "QUEUE_OBSERVED",
      checkpoint?.pollFailures ?? 0, started, { pendingChecks: pending,
        oldestPendingAgeMs: oldestPending ? Math.max(0, +now() - +oldestPending) : null,
        lastSuccessfulPoll: checkpoint?.lastOkAt ?? null, scannedLedger: checkpoint?.scannedLedger?.toString() ?? null });
  }
  await heartbeat(ready);
  return { ready, code: ready ? "OK" : "SOURCE_LAG", retryAfterMs: 0 };
}

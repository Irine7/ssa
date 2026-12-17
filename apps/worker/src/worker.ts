import { decodeTestnetReceipt } from "../../../packages/stellar/src/index.ts";
import { connect } from "../../../packages/db/src/index.ts";
import {
  claimJob, claimPoll, closeDeadlines, commitPage, completeJob, failPoll, refreshCoverage, staleMs,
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
    return { ready: false, code: error instanceof ProviderError ? error.code : "PROVIDER_UNAVAILABLE",
      retryAfterMs: error instanceof ProviderError ? error.retryAfterMs : 0 };
  }
  const fresh = () => +now() - +state.closedAt <= staleMs && +state.closedAt <= +now() && state.lag <= 3;
  for (const run of runs) {
    if (signal?.aborted) break;
    const checkpoint = await claimPoll(db, run.id, now());
    if (!checkpoint) continue;
    const minLedger = Math.min(state.horizonLatest, state.rpcLatest);
    const gap = checkpoint.scannedLedger === null ? run.startedAt < state.oldestHorizonAt
      : checkpoint.scannedLedger < BigInt(state.horizonOldest) || checkpoint.scannedLedger > BigInt(minLedger);
    if (gap) {
      await failPoll(db, run.id, checkpoint.leaseToken, 1, now(), "LEDGER_HISTORY_GAP", 0, true);
      continue;
    }
    try {
      const page = await providers.page(run.merchantG, checkpoint.cursor);
      await commitPage(db, run.id, checkpoint.leaseToken, page, {
        ledger: minLedger, closedAt: state.closedAt, fresh: fresh() && run.startedAt <= state.closedAt
      }, now());
    } catch (error) {
      await failPoll(db, run.id, checkpoint.leaseToken, checkpoint.pollFailures + 1, now(),
        error instanceof ProviderError ? error.code : "POLL_FAILED",
        error instanceof ProviderError ? error.retryAfterMs : 0);
    }
  }

  for (let count = 0; count < 20 && !signal?.aborted; count++) {
    const job = await claimJob(db, now());
    if (!job) break;
    let result: Verification;
    try {
      result = await verify(db, providers, state, job, now);
    } catch (error) {
      result = { retry: true, code: error instanceof ProviderError ? error.code : "VERIFY_FAILED",
        retryAfterMs: error instanceof ProviderError ? error.retryAfterMs : 0 };
    }
    if (!await completeJob(db, job, result, now())) continue;
    console.log(JSON.stringify({ kind: "VERIFY", runId: job.runId, outcome: result.code, attempts: job.attempts + 1 }));
  }
  const ready = fresh();
  for (const run of runs) {
    if (signal?.aborted) break;
    if (!ready) {
      await db.run.updateMany({ where: { id: run.id, coverage: "READY" }, data: { coverage: "DEGRADED" } });
    } else if (await refreshCoverage(db, run.id, now())) {
      await closeDeadlines(db, run.id, now());
    }
  }
  await heartbeat(ready);
  return { ready, code: ready ? "OK" : "SOURCE_LAG", retryAfterMs: 0 };
}

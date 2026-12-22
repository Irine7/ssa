import { randomUUID } from "node:crypto";
import { match } from "@ssa/domain";
import type { PrismaClient } from "../generated/client.ts";
import { recordInTransaction, transactionOptions, type Delivery, type Tx } from "./index.ts";
import { auditReview } from "./review-policy.ts";

export const staleMs = 30_000;
const horizon = "horizon";
const verify = "VERIFY";
const seconds = (value: Date) => value.getTime() / 1000;
const later = (now: Date, ms: number) => new Date(Math.ceil((now.getTime() + ms) / 1000) * 1000);
const checkpointKey = (runId: string) => ({ runId_source: { runId, source: horizon } });

export function retryDelay(failures: number, retryAfterMs = 0, random = Math.random) {
  const base = [2, 4, 8, 16, 32, 60][Math.min(failures - 1, 5)]! * 1000;
  return Math.max(retryAfterMs, Math.round(base * (0.8 + random() * 0.4)));
}

export async function workerReady(db: Tx, now: Date) {
  return (await db.workerHeartbeat.count({ where: { ready: true, seenAt: { gte: new Date(+now - staleMs) } } })) > 0;
}

export async function currentCoverage(db: Tx, run: {
  id: string; mode: string; coverage: "READY" | "DEGRADED" | "NEEDS_RESYNC";
}, now: Date) {
  if (run.mode !== "LIVE_TESTNET" || run.coverage !== "READY") return run.coverage;
  const checkpoint = await db.sourceCheckpoint.findUnique({ where: checkpointKey(run.id) });
  return checkpoint?.lastOkAt && +now - +checkpoint.lastOkAt <= staleMs && await workerReady(db, now)
    ? "READY" : "DEGRADED";
}

export async function claimPoll(db: Tx, runId: string, now: Date) {
  const token = randomUUID();
  const [checkpoint] = await db.$queryRaw<{
    cursor: string | null; scannedLedger: bigint | null; pollFailures: number; leaseToken: string;
  }[]>`
    INSERT INTO source_checkpoints (run_id, source, last_attempt_at, lease_until, lease_token)
    VALUES (${runId}::uuid, 'horizon', ${now}, ${later(now, 30_000)}, ${token}::uuid)
    ON CONFLICT (run_id, source) DO UPDATE SET last_attempt_at = EXCLUDED.last_attempt_at,
      lease_until = EXCLUDED.lease_until, lease_token = EXCLUDED.lease_token
    WHERE (source_checkpoints.lease_until IS NULL OR source_checkpoints.lease_until <= ${now})
      AND (source_checkpoints.next_poll_at IS NULL OR source_checkpoints.next_poll_at <= ${now})
      AND source_checkpoints.coverage <> 'NEEDS_RESYNC'
    RETURNING cursor, scanned_ledger AS "scannedLedger", poll_failures AS "pollFailures", lease_token AS "leaseToken"`;
  return checkpoint;
}

export type Discovery = { hash: string; closedAt: Date };
export type Page = { cursor: string | null; candidates: Discovery[]; drained: boolean };
export type Scan = { ledger: number; closedAt: Date; fresh: boolean };

export function commitPage(db: PrismaClient, runId: string, leaseToken: string, page: Page, scan: Scan, now: Date) {
  return db.$transaction(async tx => {
    const changed = await tx.sourceCheckpoint.updateMany({
      where: { runId, source: horizon, leaseToken, leaseUntil: { gt: now } },
      data: {
        cursor: page.cursor, ...(page.drained ? { scannedLedger: scan.ledger, scannedAt: scan.closedAt, lastOkAt: now } : {}),
        coverage: page.drained && scan.fresh ? "READY" : "DEGRADED", lastErrorCode: null,
        pollFailures: 0, nextPollAt: later(now, page.drained ? 5000 : 0), leaseToken: null, leaseUntil: null
      }
    });
    if (!changed.count) return false;
    for (const { hash, closedAt } of [...page.candidates].sort((a, b) => a.hash.localeCompare(b.hash))) {
      await tx.$executeRaw`
        INSERT INTO work_items (run_id, kind, key, status, available_at, discovered_at)
        VALUES (${runId}::uuid, 'VERIFY', ${hash}, 'PENDING', ${now}, ${closedAt})
        ON CONFLICT (run_id, kind, key) DO UPDATE SET
          discovered_at = COALESCE(work_items.discovered_at, EXCLUDED.discovered_at),
          status = CASE WHEN work_items.status = 'NEEDS_REVIEW' AND work_items.discovered_at IS NULL
                        THEN 'PENDING' ELSE work_items.status END,
          attempts = CASE WHEN work_items.status = 'NEEDS_REVIEW' AND work_items.discovered_at IS NULL
                          THEN 0 ELSE work_items.attempts END,
          available_at = CASE WHEN work_items.status = 'NEEDS_REVIEW' AND work_items.discovered_at IS NULL
                              THEN EXCLUDED.available_at ELSE work_items.available_at END`;
    }
    await tx.run.updateMany({ where: { id: runId, coverage: "READY" }, data: { coverage: "DEGRADED" } });
    return true;
  }, transactionOptions);
}

export function failPoll(db: PrismaClient, runId: string, leaseToken: string, failures: number, now: Date,
  code: string, retryAfterMs = 0, resync = false) {
  return db.$transaction(async tx => {
    const coverage = resync ? "NEEDS_RESYNC" : "DEGRADED";
    const changed = await tx.sourceCheckpoint.updateMany({
      where: { runId, source: horizon, leaseToken, leaseUntil: { gt: now } },
      data: { coverage, lastErrorCode: code, pollFailures: failures,
        nextPollAt: later(now, retryDelay(failures, retryAfterMs)), leaseToken: null, leaseUntil: null }
    });
    if (changed.count) {
      await tx.run.updateMany({ where: { id: runId, coverage: { not: "NEEDS_RESYNC" } }, data: { coverage } });
    }
  }, transactionOptions);
}

export async function claimJob(db: Tx, now: Date, onlyRun?: string) {
  const [job] = await db.$queryRaw<{
    runId: string; id: string; hash: string; leaseToken: string; attempts: number; discoveredAt: Date | null;
  }[]>`
    WITH next AS (
      SELECT w.run_id, w.id FROM work_items w JOIN runs r ON r.id = w.run_id
       WHERE w.kind = 'VERIFY' AND r.mode = 'LIVE_TESTNET' AND r.coverage <> 'NEEDS_RESYNC'
         AND (${onlyRun ?? null}::uuid IS NULL OR w.run_id = ${onlyRun ?? null}::uuid)
         AND ((w.status = 'PENDING' AND w.available_at <= ${now})
           OR (w.status = 'RUNNING' AND w.lease_until <= ${now}))
       ORDER BY w.available_at, w.id LIMIT 1 FOR UPDATE OF w SKIP LOCKED
    )
    UPDATE work_items w SET status = 'RUNNING', lease_until = ${later(now, 30_000)}, lease_token = ${randomUUID()}::uuid
      FROM next WHERE (w.run_id, w.id) = (next.run_id, next.id)
    RETURNING w.run_id AS "runId", w.id, w.key AS hash, w.lease_token AS "leaseToken",
              w.attempts, w.discovered_at AS "discoveredAt"`;
  return job;
}

export type Job = NonNullable<Awaited<ReturnType<typeof claimJob>>>;
export type Verification = { delivery?: Delivery; code: string; retry?: boolean; retryAfterMs?: number; gap?: boolean };

export async function completeJob(db: PrismaClient, job: Job, result: Verification, now: Date) {
  return Boolean(await completeJobWithOutcome(db, job, result, now));
}

export function completeJobWithOutcome(db: PrismaClient, job: Job, result: Verification, now: Date) {
  return db.$transaction(async tx => {
    const [lease] = await tx.$queryRaw<{ discovered: boolean }[]>`
      SELECT discovered_at IS NOT NULL AS discovered FROM work_items
        WHERE run_id = ${job.runId}::uuid AND id = ${job.id}::uuid
          AND lease_token = ${job.leaseToken}::uuid AND lease_until > ${now} AND status = 'RUNNING'
        FOR UPDATE`;
    if (!lease) return false;
    const run = await tx.run.findUniqueOrThrow({ where: { id: job.runId } });
    if (run.coverage === "NEEDS_RESYNC") return false;
    const outcome = result.delivery ? await recordInTransaction(tx, result.delivery) : result.code;
    const tries = job.attempts + (result.retry ? 1 : 0);
    const retry = !!result.retry && tries <= 6 && !result.gap;
    const status = retry ? "PENDING" : result.retry || result.gap ? "NEEDS_REVIEW" : "DONE";
    const code = result.gap ? "UNVERIFIED" : outcome;
    await tx.workItem.update({
      where: { runId_id: { runId: job.runId, id: job.id } },
      data: { status, attempts: tries, leaseToken: null, leaseUntil: null,
        ...(retry ? { availableAt: later(now, retryDelay(tries, result.retryAfterMs)) } : {}),
        lastError: status === "DONE" ? null : result.code }
    });
    if (result.gap && lease.discovered) {
      await tx.run.update({ where: { id: job.runId }, data: { coverage: "NEEDS_RESYNC" } });
    }
    if (lease.discovered && outcome === "UNSUPPORTED" && !await tx.observation.count({
      where: { runId: job.runId, txHash: job.hash, disposition: "UNSUPPORTED" }
    })) {
      const dedupeKey = job.hash + ":UNSUPPORTED";
      const [item] = await tx.exception.createManyAndReturn({
        data: { runId: job.runId, dedupeKey, code: "UNSUPPORTED", openedAt: now }, skipDuplicates: true
      });
      if (item) await auditReview(tx, item, { actor: "worker", action: "EXCEPTION_OPENED", occurredAt: now });
    }

    const requests = await tx.verificationRequest.findMany({
      where: { runId: job.runId, jobId: job.id, status: { in: ["QUEUED", "RETRYING"] } }, include: { intent: true }
    });
    const event = result.delivery?.event;
    for (const request of requests) {
      let disposition = code;
      if (event?.status === "SUCCESS" && !["HASH_MISMATCH", "NETWORK_MISMATCH", "UNVERIFIED"].includes(outcome)) {
        const { intent } = request;
        const memo = event.memo?.type === "text" ? event.memo.value : null;
        const owner = memo && memo !== intent.memo ? await tx.paymentIntent.findUnique({
          where: { runId_memo: { runId: job.runId, memo } }, select: { id: true }
        }) : null;
        disposition = match({
          id: intent.id, runId: job.runId, mode: run.mode, externalId: intent.externalId,
          memo: intent.memo, destination: run.merchantG, asset: { code: run.assetCode, issuer: run.issuerG },
          expectedUnits: intent.expectedUnits, createdAt: seconds(intent.createdAt), dueAt: seconds(intent.dueAt)
        }, owner ? { ...event, memoIntentId: owner.id } : event, seconds(now)).outcome;
        if (disposition === "ACCEPTED" && outcome === "ALREADY_PROCESSED") disposition = outcome;
      }
      await tx.verificationRequest.update({
        where: { runId_id: { runId: job.runId, id: request.id } },
        data: { status: retry ? "RETRYING" : status, result: { outcome: disposition } }
      });
    }
    return { status, outcome };
  }, transactionOptions);
}

export async function sourceDiagnostics(db: Tx, runId: string) {
  const [checkpoint, pending] = await Promise.all([
    db.sourceCheckpoint.findUnique({ where: checkpointKey(runId) }),
    db.workItem.aggregate({
      where: { runId, kind: verify, status: { in: ["PENDING", "RUNNING", "NEEDS_REVIEW"] } },
      _count: true, _min: { discoveredAt: true, availableAt: true }
    })
  ]);
  return { checkpoint, pending: pending._count, oldestPending: pending._min.discoveredAt ?? pending._min.availableAt };
}

function reject(status: number, code: string): never {
  throw Object.assign(new Error(code), { status, code });
}

export function requestVerification(db: PrismaClient, runId: string, intentId: string, hash: string, now: Date) {
  return db.$transaction(async tx => {
    const row = await tx.paymentIntent.findUnique({
      where: { runId_id: { runId, id: intentId } }, include: { run: true }
    }) ?? reject(404, "NOT_FOUND");
    if (row.run.mode !== "LIVE_TESTNET") reject(403, "LIVE_RUN_REQUIRED");
    if (row.run.coverage === "NEEDS_RESYNC") reject(409, "NEEDS_RESYNC");
    const [item] = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO work_items (run_id, kind, key, status, available_at)
      VALUES (${runId}::uuid, ${verify}, ${hash}, 'PENDING', ${now})
      ON CONFLICT (run_id, kind, key) DO UPDATE SET
        status = CASE WHEN work_items.status IN ('DONE','NEEDS_REVIEW') THEN 'PENDING' ELSE work_items.status END,
        attempts = CASE WHEN work_items.status IN ('DONE','NEEDS_REVIEW') THEN 0 ELSE work_items.attempts END,
        available_at = CASE WHEN work_items.status IN ('DONE','NEEDS_REVIEW')
                            THEN EXCLUDED.available_at ELSE work_items.available_at END
      RETURNING id`;
    return tx.verificationRequest.create({
      data: { runId, intentId, txHash: hash, jobId: item!.id, status: "QUEUED", requestedAt: now }
    });
  }, transactionOptions);
}

export function refreshCoverage(db: PrismaClient, runId: string, now: Date) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT run_id FROM source_checkpoints
      WHERE run_id = ${runId}::uuid AND source = 'horizon' FOR UPDATE`;
    const point = await tx.sourceCheckpoint.findUnique({ where: checkpointKey(runId) });
    const pending = await tx.workItem.count({
      where: { runId, kind: verify, discoveredAt: { not: null }, status: { not: "DONE" } }
    });
    const fresh = point?.coverage === "READY" && point.lastOkAt && point.scannedAt &&
      +now - +point.lastOkAt <= staleMs && +now - +point.scannedAt <= staleMs && !pending;
    const updated = await tx.run.updateMany({
      where: { id: runId, coverage: { not: "NEEDS_RESYNC" } },
      data: fresh ? { coverage: "READY", asOf: point.scannedAt! } : { coverage: "DEGRADED" }
    });
    return !!fresh && updated.count > 0;
  }, transactionOptions);
}

export function closeDeadlines(db: PrismaClient, runId: string, now: Date) {
  return db.$transaction(async tx => {
    const [run] = await tx.$queryRaw<{ as_of: Date }[]>`
      SELECT r.as_of FROM runs r JOIN source_checkpoints p ON p.run_id = r.id AND p.source = 'horizon'
        WHERE r.id = ${runId}::uuid AND r.coverage = 'READY'
          AND p.last_ok_at >= ${new Date(+now - staleMs)}`;
    if (!run) return 0;
    const orders = await tx.$queryRaw<{ id: string }[]>`
      SELECT i.id FROM payment_intents i
        JOIN intent_snapshots s ON (s.run_id,s.intent_id) = (i.run_id,i.id)
       WHERE i.run_id = ${runId}::uuid AND i.due_at < ${run.as_of}
         AND s.received_units < i.expected_units
         AND NOT EXISTS (SELECT 1 FROM exceptions e WHERE e.run_id=i.run_id AND e.intent_id=i.id AND e.code='OVERDUE')
       ORDER BY i.due_at, i.id LIMIT 100 FOR UPDATE OF i SKIP LOCKED`;
    for (const { id } of orders) {
      const item = await tx.exception.create({ data: {
        runId, intentId: id, dedupeKey: id + ":OVERDUE", code: "OVERDUE", openedAt: now
      } });
      await auditReview(tx, item, { actor: "worker", action: "EXCEPTION_OPENED", occurredAt: now });
      await tx.intentSnapshot.update({ where: { runId_intentId: { runId, intentId: id } },
        data: { version: { increment: 1 }, computedAt: now } });
      await tx.auditEvent.create({ data: {
        runId, actor: "worker", action: "OVERDUE_OPENED", entityId: id, occurredAt: now
      } });
    }
    return orders.length;
  }, transactionOptions);
}

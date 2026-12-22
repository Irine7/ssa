import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "../generated/client.ts";
import type { Tx } from "./index.ts";

export type PilotRole = "ADMIN" | "OPERATOR" | "AUDITOR";

function digest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function provisionPilotKey(db: Tx, organizationId: string, role: PilotRole) {
  const token = "ssa_pilot_" + randomBytes(32).toString("base64url");
  const row = await db.pilotKey.create({ data: { organizationId, role, digest: digest(token) },
    select: { id: true, organizationId: true, role: true } });
  return { ...row, token };
}

export async function pilotPrincipal(db: Tx, authorization: string | null) {
  const token = /^Bearer (ssa_pilot_[A-Za-z0-9_-]{43})$/.exec(authorization ?? "")?.[1];
  if (!token) return null;
  const row = await db.pilotKey.findUnique({ where: { digest: digest(token), revokedAt: null },
    select: { id: true, organizationId: true, role: true } });
  if (!row || (row.role !== "ADMIN" && row.role !== "OPERATOR" && row.role !== "AUDITOR")) return null;
  return { ...row, role: row.role as PilotRole };
}

export function revokePilotKey(db: Tx, organizationId: string, id: string, now: Date) {
  return db.pilotKey.updateMany({ where: { id, organizationId, revokedAt: null }, data: { revokedAt: now } });
}

type OutboxClaim = {
  id: string; organizationId: string; runId: string; intentId: string;
  version: number; state: string; receivedUnits: string; occurredAt: Date; attempts: number;
};

export async function claimPilotEvent(db: PrismaClient, organizationId: string, leaseToken: string, now: Date) {
  const [event] = await db.$queryRaw<OutboxClaim[]>`
    WITH next AS (
      SELECT id FROM pilot_outbox
       WHERE organization_id = ${organizationId}::uuid AND delivered_at IS NULL AND failed_at IS NULL
         AND next_attempt_at <= ${now} AND (lease_until IS NULL OR lease_until <= ${now})
       ORDER BY next_attempt_at, sequence LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE pilot_outbox o SET lease_token = ${leaseToken}::uuid,
      lease_until = ${new Date(+now + 30_000)}, attempts = attempts + 1
      FROM next WHERE o.id = next.id
    RETURNING o.id, organization_id AS "organizationId", run_id AS "runId", intent_id AS "intentId",
      version, state, received_units::text AS "receivedUnits", occurred_at AS "occurredAt", attempts`;
  return event;
}

export function finishPilotEvent(db: Tx, event: OutboxClaim, leaseToken: string, delivered: boolean, now: Date) {
  const { id, organizationId, attempts } = event;
  const retryMs = Math.min(60 * 60_000, 2 ** attempts * 5000);
  return db.pilotOutbox.updateMany({
    where: { id, organizationId, leaseToken, leaseUntil: { gt: now } },
    data: { leaseToken: null, leaseUntil: null, ...(delivered ? { deliveredAt: now }
      : attempts >= 8 ? { failedAt: now } : { nextAttemptAt: new Date(+now + retryMs) }) }
  });
}

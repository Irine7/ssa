import type { PrismaClient } from "../generated/client.ts";

// Maintenance only. Commit the quarantine and its audit trail before reporting failure.
export async function verifySnapshots(db: PrismaClient) {
  const mismatches = await db.$executeRaw`
    WITH totals AS (
      SELECT a.run_id, a.intent_id, sum(o.units) AS received
        FROM allocations a
        JOIN observations o ON (o.run_id, o.id) = (a.run_id, a.observation_id)
       GROUP BY a.run_id, a.intent_id
    ), invalid AS (
      SELECT i.run_id, i.id, s.received_units AS stored, COALESCE(t.received, 0) AS actual
        FROM payment_intents i
        LEFT JOIN intent_snapshots s ON (s.run_id, s.intent_id) = (i.run_id, i.id)
        LEFT JOIN totals t ON (t.run_id, t.intent_id) = (i.run_id, i.id)
       WHERE s.received_units IS DISTINCT FROM COALESCE(t.received, 0)
    ), blocked AS (
      UPDATE runs SET coverage = 'NEEDS_RESYNC'
       WHERE id IN (SELECT run_id FROM invalid) RETURNING id
    )
    INSERT INTO audit_events (run_id, actor, action, entity_id, reason, occurred_at)
    SELECT run_id, 'integrity', 'SNAPSHOT_MISMATCH', invalid.id,
           concat('stored=', stored, ' allocated=', actual), now()
      FROM invalid JOIN blocked ON blocked.id = invalid.run_id`;
  if (mismatches) throw new Error("SNAPSHOT_MISMATCH: " + mismatches + " orders require review");
}

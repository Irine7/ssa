import { randomUUID } from "node:crypto";
import { pilotEndpoint, pilotEvent, signPilotDelivery } from "@ssa/contracts/pilot";
import { claimPilotEvent, finishPilotEvent } from "../../../packages/db/src/pilot.ts";
import type { connect } from "../../../packages/db/src/index.ts";

export async function relayPilotEvent(db: ReturnType<typeof connect>, config: {
  organizationId: string; endpoint: string; secret: string;
}, transport: typeof fetch = fetch, clock = () => new Date()) {
  const endpoint = pilotEndpoint(config.endpoint);
  const lease = randomUUID();
  const row = await claimPilotEvent(db, config.organizationId, lease, clock());
  if (!row) return "IDLE";
  const event = pilotEvent.parse({
    schemaVersion: "ssa-pilot-event/v1", type: "settlement.updated",
    eventId: row.id, organizationId: row.organizationId, runId: row.runId, intentId: row.intentId,
    network: "testnet", version: row.version, timestamp: row.occurredAt.toISOString().replace(".000Z", "Z"),
    amountState: row.state, receivedUnits: row.receivedUnits
  });
  const timestamp = Math.floor(+clock() / 1000);
  const body = JSON.stringify(event);
  const signature = signPilotDelivery(config.secret, body, timestamp);
  const response = await transport(endpoint, {
    method: "POST", body, redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/json", "x-ssa-timestamp": String(timestamp), "x-ssa-signature": signature }
  }).catch(() => undefined);
  await response?.body?.cancel().catch(() => undefined);
  const delivered = response?.ok === true;
  const done = await finishPilotEvent(db, row, lease, delivered, clock());
  return !done.count ? "LEASE_LOST" : delivered ? "DELIVERED" : row.attempts >= 8 ? "FAILED" : "RETRY";
}

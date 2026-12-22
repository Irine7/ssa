import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { bootstrap, id } from "@ssa/contracts/v1";
import { pilotEndpoint } from "@ssa/contracts/pilot";
import { connect } from "../../../packages/db/src/index.ts";
import { provisionPilotKey, revokePilotKey } from "../../../packages/db/src/pilot.ts";
import { validAccount } from "@ssa/stellar";
import { relayPilotEvent } from "./pilot-relay.ts";
import { backfillPilotHistory, replayPilotHistory } from "./pilot-history.ts";

async function main() {
  const [action, org, first, second, third, fourth, apply, extra] = process.argv.slice(2);
  if (action === "replay-history" && org && !first) {
    console.log(JSON.stringify(await replayPilotHistory(org)));
    return;
  }
  const database = process.env.DATABASE_URL;
  if (!database) throw new Error("DATABASE_URL_REQUIRED");
  const db = connect(database);
  try {
    if (action === "org" && org && org.length <= 100 && !first) {
      console.log(await db.pilotOrganization.create({ data: { name: org } }));
      return;
    }
    const organizationId = id.parse(org);
    if (action === "key" && (first === "ADMIN" || first === "OPERATOR" || first === "AUDITOR") && second) {
      const { token, ...record } = await provisionPilotKey(db, organizationId, first);
      try {
        await writeFile(second, token + "\n", { mode: 0o600, flag: "wx" });
      } catch {
        await revokePilotKey(db, organizationId, record.id, new Date());
        throw new Error("PILOT_KEY_FILE_FAILED");
      }
      console.log(record);
      return;
    }
    if (action === "revoke" && first && !second) {
      const revoked = await revokePilotKey(db, organizationId, id.parse(first), new Date());
      if (!revoked.count) throw new Error("PILOT_KEY_NOT_FOUND");
      console.log("REVOKED", first);
      return;
    }
    if (action === "run" && first && !second) {
      const input = bootstrap.parse(JSON.parse(await readFile(first, "utf8")));
      if (input.mode !== "LIVE_TESTNET" || !validAccount(input.destination) || !validAccount(input.asset.issuer)) {
        throw new Error("LIVE_TESTNET_REQUIRED");
      }
      const created = new Date();
      const { id: runId } = await db.run.create({ data: {
        pilotOrganizationId: organizationId, mode: input.mode, merchantG: input.destination,
        issuerG: input.asset.issuer, assetCode: input.asset.code, startedAt: created, asOf: created
      } });
      console.log("PILOT_RUN", runId);
      return;
    }
    if (action === "relay" && first && second) {
      const secret = (await readFile(second, "utf8")).trim();
      if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error("INVALID_WEBHOOK_SECRET");
      const endpoint = pilotEndpoint(first).href;
      const stop = new AbortController();
      process.once("SIGINT", () => stop.abort());
      process.once("SIGTERM", () => stop.abort());
      while (!stop.signal.aborted) {
        const status = await relayPilotEvent(db, { organizationId, endpoint, secret });
        if (status !== "IDLE") console.log(JSON.stringify({ kind: "PILOT_WEBHOOK", organizationId, status }));
        else await sleep(1000, undefined, { signal: stop.signal }).catch(() => undefined);
      }
      return;
    }
    if (action === "backfill" && first && second && third && fourth && (!apply || apply === "--apply") && !extra) {
      const result = await backfillPilotHistory(db, {
        organizationId, runId: id.parse(first), request: second, secondary: third,
        archive: pathToFileURL(fourth), apply: apply === "--apply"
      });
      console.log(JSON.stringify(result));
      if (result.status !== "AGREED" || result.outcomes.some(row => /MISMATCH/.test(row.outcome))) process.exitCode = 3;
      return;
    }
    throw new Error("INVALID_PILOT_COMMAND");
  } finally { await db.$disconnect(); }
}

main().catch(error => {
  const message = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : "PILOT_COMMAND_FAILED";
  console.error(message);
  process.exitCode = 1;
});

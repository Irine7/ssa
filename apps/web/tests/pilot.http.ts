import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createPilotClient, verifyPilotDelivery } from "@ssa/contracts/pilot";
import { prefix } from "@ssa/contracts/v1";
import { connect } from "@ssa/db";
import { provisionPilotKey } from "@ssa/db/pilot";
import { startLocalApi, type LocalApi } from "../../../tools/testnet-demo/src/local-api.ts";
import { read, syntheticMerchant } from "../../../tools/testnet-demo/src/merchant.ts";
import { relayPilotEvent } from "../../../tools/testnet-demo/src/pilot-relay.ts";

const db = connect(process.env.DATABASE_URL!);
let api: LocalApi;

beforeAll(async () => { api = await startLocalApi(); });
afterAll(async () => { await api?.stop(); await db.$disconnect(); });

async function provisionMerchant() {
  const { id } = await db.pilotOrganization.create({ data: { name: randomUUID() } });
  const mock = syntheticMerchant();
  const { id: runId } = await db.run.create({ data: {
    pilotOrganizationId: id, mode: "LIVE_TESTNET", merchantG: mock.destination,
    issuerG: mock.asset.issuer, assetCode: mock.asset.code, startedAt: new Date(), asOf: new Date()
  } });
  const [admin, operator, auditor] = await Promise.all([
    provisionPilotKey(db, id, "ADMIN"), provisionPilotKey(db, id, "OPERATOR"), provisionPilotKey(db, id, "AUDITOR")
  ]);
  return { id, runId, admin, operator, auditor };
}

test("pilot tokens restrict run discovery, data, writes, cursors and key revocation to their organization", async () => {
  const [a, b] = await Promise.all([provisionMerchant(), provisionMerchant()]);
  const operator = createPilotClient(api.origin, a.operator.token);
  const auditor = createPilotClient(api.origin, a.auditor.token);
  const other = createPilotClient(api.origin, b.auditor.token);
  const input = {
    externalId: "PILOT-ORDER", amount: "100.0000000",
    dueAt: new Date(Date.now() + 60_000).toISOString().replace(/\.\d{3}Z$/, "Z")
  };
  await expect(auditor.createOrder(a.runId, input, "pilot-order")).rejects.toMatchObject({ status: 403 });
  const instruction = await operator.createOrder(a.runId, input, "pilot-order");
  await expect(operator.createOrder(a.runId, input, "pilot-order")).resolves.toEqual(instruction);
  await expect(auditor.order(a.runId, instruction.id)).resolves.toMatchObject({ received: "0.0000000" });
  await expect(other.order(a.runId, instruction.id)).rejects.toMatchObject({ status: 404 });
  await expect(auditor.runs(b.runId)).rejects.toMatchObject({ status: 404 });
  expect((await auditor.runs()).items.map(run => run.id)).toEqual([a.runId]);
  expect((await api.get(prefix + "/runs/" + a.runId + "/intents/" + instruction.id)).status).toBe(404);
  const demo = await read(await api.get(prefix + "/runs"), 200);
  expect((demo as { items: { id: string }[] }).items.some(row => row.id === a.runId || row.id === b.runId)).toBe(false);

  function revoke(id: string, token: string) {
    return fetch(api.origin + prefix + "/pilot/keys/" + id + "/revoke", {
      method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: "{}"
    });
  }
  expect((await revoke(a.auditor.id, a.operator.token)).status).toBe(403);
  expect((await revoke(b.auditor.id, a.admin.token)).status).toBe(404);
  expect((await revoke(a.auditor.id, a.admin.token)).status).toBe(200);
  await expect(auditor.runs()).rejects.toMatchObject({ status: 403 });
});

test("pilot outbox retries the same signed event after a failed delivery and advances only on success", async () => {
  const merchant = await provisionMerchant();
  const apiClient = createPilotClient(api.origin, merchant.operator.token);
  const instruction = await apiClient.createOrder(merchant.runId, {
    externalId: "PILOT-OUTBOX", amount: "100.0000000",
    dueAt: new Date(Date.now() + 60000).toISOString().replace(/\.\d{3}Z$/, "Z")
  }, "pilot-outbox");
  const outbox = await db.pilotOutbox.findMany({ where: { organizationId: merchant.id } });
  expect(outbox).toHaveLength(1);
  const secret = randomBytes(32).toString("hex");
  const config = { organizationId: merchant.id, endpoint: "http://127.0.0.1:30123/receive", secret };
  const received: string[] = [];
  let now = new Date(Date.now() + 2000);
  const transport: typeof fetch = async (_url, init) => {
    const body = String(init!.body);
    const headers = new Headers(init?.headers);
    const input = { body, signature: headers.get("x-ssa-signature")!, timestamp: headers.get("x-ssa-timestamp")!,
      secret, organizationId: merchant.id, now: Math.floor(+now / 1000) };
    const event = verifyPilotDelivery(input);
    expect(event).toMatchObject({ intentId: instruction.id, version: 1, amountState: "UNPAID", receivedUnits: "0" });
    expect(() => verifyPilotDelivery({ ...input, body: body + " " })).toThrow("INVALID_SIGNATURE");
    expect(() => verifyPilotDelivery({ ...input, now: input.now + 301 })).toThrow("EXPIRED_PILOT_DELIVERY");
    received.push(event.eventId);
    return new Response(null, { status: received.length === 1 ? 503 : 204 });
  };
  expect(await relayPilotEvent(db, config, transport, () => now)).toBe("RETRY");
  expect(await relayPilotEvent(db, config, transport, () => now)).toBe("IDLE");
  now = new Date(+now + 11_000);
  expect(await relayPilotEvent(db, config, transport, () => now)).toBe("DELIVERED");
  expect(await relayPilotEvent(db, config, transport, () => now)).toBe("IDLE");
  expect(received).toEqual([outbox[0]!.id, outbox[0]!.id]);
});

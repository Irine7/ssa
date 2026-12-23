import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { signPilotDelivery, verifyPilotDelivery } from "@ssa/contracts/pilot";
import { merchantRegister, type ObservedEntry } from "@ssa/domain";

// Isolated merchant receiver. The ledger observations are recorded Testnet data.
// The outage and the signed snapshot are generated locally for this exercise.
export async function runDeliveryDrill(observed: ObservedEntry[]) {
  const register = merchantRegister(observed, true);
  const secret = randomBytes(32).toString("hex");
  const organizationId = randomUUID(), runId = randomUUID(), intentId = randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({ schemaVersion: "ssa-pilot-event/v1", type: "settlement.updated",
    eventId: randomUUID(), organizationId, runId, intentId, version: 2, network: "testnet",
    timestamp: new Date(now * 1000).toISOString().replace(".000Z", "Z"), amountState: "EXACT",
    receivedUnits: register.status().observedUnits });
  let offline = true;
  const server = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/events") return res.writeHead(404).end();
    try {
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 4096) throw new Error("TOO_LARGE");
      }
      const event = verifyPilotDelivery({ body: raw, signature: String(req.headers["x-ssa-signature"]),
        timestamp: String(req.headers["x-ssa-timestamp"]), secret, organizationId });
      if (event.runId !== runId || event.intentId !== intentId) throw new Error("UNEXPECTED_ORDER");
      if (offline) return res.writeHead(503).end("DELAYED");
      res.writeHead(200).end(register.notify(event));
    } catch { res.writeHead(400).end("INVALID_DELIVERY"); }
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("NO_RECEIVER");
    const endpoint = `http://127.0.0.1:${address.port}/events`;
    async function deliver() {
      const sentAt = Math.floor(Date.now() / 1000);
      const response = await fetch(endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(5000), body,
        headers: { "content-type": "application/json", "x-ssa-signature": signPilotDelivery(secret, body, sentAt),
          "x-ssa-timestamp": String(sentAt) }
      });
      return { status: response.status, result: await response.text() };
    }
    const delayed = await deliver();
    const before = register.status();
    offline = false;
    const recovered = register.recover();
    const retry = await deliver();
    const replay = await deliver();
    let ignored = Number(replay.result === "REPLAY_IGNORED");
    for (let i=1;i<100;i++) {
      const delivery=await deliver();
      if(delivery.status===200 && delivery.result==="REPLAY_IGNORED") ignored++;
    }
    if(ignored!==100) throw Error("REPLAY_COUNT_MISMATCH");
    const final = register.status();
    if (delayed.status !== 503 || before.missing.length !== 2 || recovered.outcome !== "MATCH" ||
        retry.result !== "ALREADY_RECORDED" || replay.result !== "REPLAY_IGNORED" ||
        final.reportedUnits !== "200000000" || final.outcome !== "MATCH") throw new Error("DELIVERY_DRILL_FAILED");
    return { mode: "RECORDED_TESTNET", transport: "SIMULATED_OUTAGE_LOCAL_HTTP", delayed, before, recovered, retry, replay, ignored, final };
  } finally { server.close(); }
}

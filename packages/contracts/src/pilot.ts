import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import * as v1 from "./v1.ts";
import { reviewAction, reviewChanged, reviewDetail } from "./review.ts";
import { evidence } from "./evidence-schema.ts";

export const pilotEvent = z.strictObject({
  schemaVersion: z.literal("ssa-pilot-event/v1"),
  type: z.literal("settlement.updated"),
  eventId: v1.id, organizationId: v1.id, runId: v1.id, intentId: v1.id,
  version: z.int().positive(),
  network: z.literal("testnet"),
  timestamp: z.iso.datetime({ precision: 0 }),
  amountState: v1.detail.shape.amountState,
  receivedUnits: z.string().regex(/^(0|[1-9][0-9]{0,37})$/)
});
export type PilotEvent = z.infer<typeof pilotEvent>;

export function pilotEndpoint(value: string) {
  const url = new URL(value);
  const loopback = url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
      url.username || url.password || url.search || url.hash) throw new Error("INVALID_PILOT_ENDPOINT");
  return url;
}

export function createPilotClient(origin: string, token: string, transport: typeof fetch = fetch) {
  const url = pilotEndpoint(origin);
  if (url.pathname !== "/" || !/^ssa_pilot_[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("INVALID_PILOT_CLIENT");
  async function request<T>(path: string, schema: { parse(value: unknown): T }, body?: unknown, key?: string) {
    const response = await transport(new URL(v1.prefix + "/pilot" + path, url), {
      method: body === undefined ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { authorization: "Bearer " + token, ...(key && { "idempotency-key": key }),
        ...(body !== undefined && { "content-type": "application/json" }) },
      ...(body !== undefined && { body: JSON.stringify(body) })
    });
    const payload = await response.json() as unknown;
    if (!response.ok) {
      const problem = v1.error.safeParse(payload);
      throw Object.assign(new Error(problem.success ? problem.data.error.code : "PILOT_HTTP_ERROR"), { status: response.status });
    }
    return schema.parse(payload);
  }
  const runPath = (runId: string) => "/runs/" + v1.id.parse(runId);
  const orderPath = (runId: string, intentId: string) => runPath(runId) + "/intents/" + v1.id.parse(intentId);
  return {
    runs: (cursor?: string) => request("/runs" + (cursor ? "?cursor=" + v1.id.parse(cursor) : ""), v1.runs),
    summary: (runId: string) => request(runPath(runId) + "/summary", v1.summary),
    createOrder: (runId: string, input: z.input<typeof v1.createOrder>, key: string) =>
      request(runPath(runId) + "/intents", v1.instruction, v1.createOrder.parse(input), v1.key.parse(key)),
    order: (runId: string, intentId: string) => request(orderPath(runId, intentId), v1.detail),
    evidence: (runId: string, intentId: string) => request(orderPath(runId, intentId) + "/evidence", evidence),
    review: (runId: string, caseId: string) => request(runPath(runId) + "/exceptions/" + v1.id.parse(caseId), reviewDetail),
    reviewAction: (runId: string, caseId: string, input: z.input<typeof reviewAction>) =>
      request(runPath(runId) + "/exceptions/" + v1.id.parse(caseId) + "/actions", reviewChanged, reviewAction.parse(input))
  };
}

export function signPilotDelivery(secret: string, body: string, sentAt: number) {
  if (!/^[0-9a-f]{64}$/.test(secret) || !Number.isSafeInteger(sentAt) || sentAt <= 0 ||
      Buffer.byteLength(body, "utf8") > 4096) throw new Error("INVALID_PILOT_DELIVERY");
  return createHmac("sha256", Buffer.from(secret, "hex"))
    .update("ssa-pilot-event/v1\n" + sentAt + "\n" + body).digest("hex");
}

export function verifyPilotDelivery(input: {
  body: string; signature: string; timestamp: string; secret: string; organizationId: string; now?: number;
}) {
  const now = input.now ?? Math.floor(Date.now() / 1000);
  if (!/^[1-9][0-9]{0,11}$/.test(input.timestamp) || !/^[0-9a-f]{64}$/.test(input.signature)) {
    throw new Error("INVALID_PILOT_DELIVERY");
  }
  const sentAt = Number(input.timestamp);
  if (sentAt > now + 30 || sentAt < now - 300) throw new Error("EXPIRED_PILOT_DELIVERY");
  const expected = signPilotDelivery(input.secret, input.body, sentAt);
  if (!timingSafeEqual(Buffer.from(input.signature, "hex"), Buffer.from(expected, "hex"))) throw new Error("INVALID_SIGNATURE");
  const event = pilotEvent.parse(JSON.parse(input.body));
  if (event.organizationId !== v1.id.parse(input.organizationId)) throw new Error("PILOT_ORGANIZATION_MISMATCH");
  return event;
}

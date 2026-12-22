import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { StrKey } from "@stellar/stellar-sdk";
import * as v1 from "@ssa/contracts/v1";
import type { ApiClient } from "./local-api.ts";

// Synthetic public address bytes only. No account is created or funded.
export function syntheticMerchant() {
  return v1.bootstrap.parse({
    mode: "SYNTHETIC", network: "testnet",
    destination: StrKey.encodeEd25519PublicKey(randomBytes(32)),
    asset: { code: "SSAUSD", issuer: StrKey.encodeEd25519PublicKey(randomBytes(32)) }
  });
}

export async function read(response: Response, status: number) {
  if (response.status !== status) {
    throw Object.assign(new Error("Merchant request failed with HTTP " + response.status), { status: response.status });
  }
  return response.json();
}

export async function waitFor<T>(check: () => Promise<T | undefined>, timeoutCode: string) {
  const end = Date.now() + 90_000;
  do {
    const value = await check();
    if (value !== undefined) return value;
    await sleep(1000);
  } while (Date.now() < end);
  throw new Error(timeoutCode);
}

export async function sampleMerchant(api: ApiClient, settings: ReturnType<typeof v1.bootstrap.parse> = syntheticMerchant()) {
  const runs = v1.prefix + "/runs";
  const run = v1.run.parse(await read(await api.post(runs, settings), 201));
  const path = runs + "/" + run.id;
  const dueAt = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const amount = settings.asset.code === "USDC" ? "10.0000000" : "100.0000000";
  const input = v1.createOrder.parse({ externalId: "SALE-1042", amount, dueAt });
  const key = "demo-sale-1042-v1";
  const create = () => api.post(path + "/intents", input, key);
  const instruction = v1.instruction.parse(await read(await create(), 201));
  const repeated = v1.instruction.parse(await read(await create(), 201));
  if (JSON.stringify(instruction) !== JSON.stringify(repeated)) throw new Error("Idempotency mismatch");
  const orderPath = path + "/intents/" + instruction.id;
  const url = api.origin + orderPath;
  const readOrder = async () => v1.detail.parse(await read(await api.get(orderPath), 200));
  const readSummary = async () => v1.summary.parse(await read(await api.get(path + "/summary"), 200));
  const order = await readOrder();
  const summary = await readSummary();
  return { run, instruction, order, summary, url, input, key, orderPath, readOrder, readSummary };
}

type MerchantOrder = ReturnType<typeof v1.detail.parse>;

export function trackMerchantOrder(initial: MerchantOrder) {
  const { id: intentId, externalId, destination, asset, memoType, memo, expected, createdAt, dueAt, network } = initial;
  const context = { intentId, externalId, destination, asset, memoType, memo, expected, createdAt, dueAt,
    network, rulesVersion: "v1" as const };
  const snapshot = ({ version, received, amountState, updatedAt, openReasons }: MerchantOrder) =>
    ({ version, received, amountState, updatedAt, openReasons });
  let latest = snapshot(initial);

  function observe(order?: MerchantOrder) {
    if (!order || order.id !== intentId || order.runId !== initial.runId || order.version < latest.version ||
        order.updatedAt < latest.updatedAt) return { status: "STATUS_UNAVAILABLE", stale: true, ...latest } as const;
    latest = snapshot(order);
    if (order.coverage !== "READY") return { status: "STATUS_UNAVAILABLE", stale: true, ...latest } as const;
    const status = order.reviewRequired || order.amountState === "OVERPAID" ? "REVIEW_REQUIRED" :
      order.amountState === "EXACT" ? "PAYMENT_OBSERVED" : "PAYMENT_PENDING";
    return { status, stale: false, ...latest };
  }

  return { context, observe };
}

export async function reverifyProcessedPayment(api: ApiClient, sale: Awaited<ReturnType<typeof sampleMerchant>>, txHash: string) {
  const queued = v1.verificationQueued.parse(await read(
    await api.post(sale.orderPath + "/verify", { txHash }), 202));
  const check = await waitFor(async () => {
    const current = v1.verificationCheck.parse(await read(await api.get(queued.url), 200));
    if (current.status === "NEEDS_REVIEW") throw new Error("REVERIFY_NEEDS_REVIEW");
    if (current.status === "DONE") return current;
  }, "REVERIFY_TIMEOUT");
  if (check.txHash !== txHash || check.intentId !== sale.instruction.id ||
      check.result?.outcome !== "ALREADY_PROCESSED") throw new Error("REVERIFY_NOT_IDEMPOTENT");
  return check;
}

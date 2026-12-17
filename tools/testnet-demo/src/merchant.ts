import { randomBytes } from "node:crypto";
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

export async function sampleMerchant(api: ApiClient, settings = syntheticMerchant()) {
  const runs = v1.prefix + "/runs";
  const run = v1.run.parse(await read(await api.post(runs, settings), 201));
  const path = runs + "/" + run.id;
  const dueAt = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const input = v1.createOrder.parse({ externalId: "SALE-1042", amount: "100.0000000", dueAt });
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

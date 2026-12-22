import { writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import * as v1 from "@ssa/contracts/v1";
import { startLocalApi } from "./local-api.ts";
import { validAccount } from "@ssa/stellar/decoder";
import { read, sampleMerchant, syntheticMerchant, trackMerchantOrder } from "./merchant.ts";

const { values } = parseArgs({ options: { serve: { type: "boolean" }, watch: { type: "boolean" },
  run: { type: "string" }, order: { type: "string" }, context: { type: "string" },
  "circle-testnet": { type: "boolean" }, destination: { type: "string" } } });
const runId = values.run === undefined ? undefined : v1.id.parse(values.run);
const orderId = values.order === undefined ? undefined : v1.id.parse(values.order);
if (!!runId !== !!orderId) throw new Error("Supply --run and --order together");
if (runId && values["circle-testnet"] || values.destination && (!values["circle-testnet"] || !validAccount(values.destination))) {
  throw new Error("Circle setup requires a new run and an optional valid Testnet destination");
}
const settings = values["circle-testnet"] ? v1.bootstrap.parse({ ...syntheticMerchant(), asset: v1.circleTestnetUsdc,
  ...(values.destination && { mode: "LIVE_TESTNET", destination: values.destination }) }) : undefined;
if (settings?.mode === "LIVE_TESTNET") {
  const response = await fetch("https://horizon-testnet.stellar.org/accounts/" + settings.destination,
    { redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("Testnet destination is unavailable");
  const account = await response.json() as { balances?: { asset_code?: string; asset_issuer?: string; is_authorized?: boolean }[] };
  if (!account.balances?.some(balance => balance.asset_code === settings.asset.code &&
    balance.asset_issuer === settings.asset.issuer && balance.is_authorized)) {
    throw new Error("Testnet destination needs an authorized Circle USDC trustline");
  }
}
const api = await startLocalApi();
try {
  const sample = runId ? undefined : await sampleMerchant(api, settings);
  const path = sample?.orderPath ?? `${v1.prefix}/runs/${runId}/intents/${orderId}`;
  const readOrder = async () => v1.detail.parse(await read(await api.get(path), 200));
  const order = sample?.order ?? await readOrder();
  const tracker = trackMerchantOrder(order);
  if (values.context) {
    await writeFile(values.context, JSON.stringify(tracker.context, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  }
  console.log(order.mode, "Testnet assets have no real-world value.");
  if (order.mode === "SYNTHETIC") console.log("Do not send funds to this synthetic address.");
  console.log("Merchant order context", JSON.stringify(tracker.context));
  if (sample) console.log("Same-key retry matched. Order state:", order.amountState, "Outstanding:", sample.summary.outstanding);
  let previous = "";
  function report(status: ReturnType<typeof tracker.observe>) {
    const line = JSON.stringify(status);
    if (line !== previous) console.log(line);
    previous = line;
  }
  report(tracker.observe(order));
  if (values.serve || values.watch) {
    console.log("Settlement workspace", api.origin + "/?run=" + order.runId);
    console.log("Read the order at", api.origin + path);
  }
  if (values.watch) {
    const stop = new AbortController();
    const cancel = () => stop.abort();
    process.once("SIGINT", cancel);
    process.once("SIGTERM", cancel);
    void api.exited.then(cancel);
    try {
      while (!stop.signal.aborted) {
        await sleep(2000, undefined, { signal: stop.signal });
        report(tracker.observe(await readOrder().catch(() => undefined)));
      }
    } catch (error) {
      if (!stop.signal.aborted) throw error;
    } finally {
      process.removeListener("SIGINT", cancel);
      process.removeListener("SIGTERM", cancel);
    }
  } else if (values.serve) {
    await api.exited;
  }
} finally {
  await api.stop();
}

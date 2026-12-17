import { startLocalApi } from "./local-api.ts";
import { sampleMerchant } from "./merchant.ts";

const api = await startLocalApi();
try {
  const { instruction, order, summary, url } = await sampleMerchant(api);
  console.log("SYNTHETIC demo only. Never send funds to this address.");
  console.log("Payment instruction", instruction);
  console.log("Same-key retry matched. Order state:", order.amountState, "Outstanding:", summary.outstanding);
  if (process.argv.includes("--serve")) {
    console.log("Settlement workspace", api.origin + "/?run=" + instruction.runId);
    console.log("Read the order at", url);
    await api.exited;
  }
} finally {
  await api.stop();
}

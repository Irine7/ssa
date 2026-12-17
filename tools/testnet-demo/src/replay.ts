import { replayAdvanced, replayImported } from "@ssa/contracts/replay";
import { prefix } from "@ssa/contracts/v1";
import { startLocalApi } from "./local-api.ts";
import { read } from "./merchant.ts";

const args = process.argv.slice(2);
const mode = args[0];
if (args.length > 1 || (mode !== undefined && mode !== "--serve" && mode !== "--interactive")) {
  throw new Error("Expected optional --serve or --interactive");
}

const api = await startLocalApi();
try {
  const imported = await api.post(prefix + "/replay/import", { captureId: "sale-1042-v1" });
  const session = replayImported.parse(await read(imported, 201));
  const path = prefix + "/runs/" + session.runId + "/replay/next";
  if (mode !== "--interactive") {
    const values = [];
    for (let step = 1; step <= session.totalSteps; step++) {
      const key = "step-" + step;
      const result = replayAdvanced.parse(await read(await api.post(path, {}, key), 200));
      if (step === 1) {
        const repeated = replayAdvanced.parse(await read(await api.post(path, {}, key), 200));
        if (JSON.stringify(result) !== JSON.stringify(repeated)) throw new Error("Idempotency mismatch");
      }
      values.push({ outcome: result.outcome, received: result.received, allocations: result.allocations, version: result.version });
    }
    console.table(values);
  }
  console.log("RECORDED_TESTNET", session.runId);
  if (mode) {
    console.log("Settlement workspace", api.origin + "/?run=" + session.runId);
    console.log("Read the order at", api.origin + imported.headers.get("location"));
    await api.exited;
  }
} finally {
  await api.stop();
}

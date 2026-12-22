import { parseArgs } from "node:util";
import { type AuditResult } from "@ssa/contracts/audit";
import { auditSettlement } from "./audit-engine.ts";
import { document } from "./audit-document.ts";
import { replayAuditTransport } from "./audit-replay.ts";

const usage = "Usage: pnpm audit:ledger --request <file> --evidence <file> [--rpc-capture <file>] [--json]";

function print(result: AuditResult, json: boolean | undefined) {
  if (json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(result.auditOutcome, result.mode, result.fromLedger.sequence + ".." + result.toLedger.sequence);
    console.log(result.localConsistency, result.receiptVerification, result.snapshotComparison, result.rangeCoverage);
    console.log("Observed transaction count", result.progress.observedTransactions, "/", result.progress.expectedTransactions);
    if (result.progress.providerRange) console.log("Last observed provider range",
      result.progress.providerRange.oldestLedger, result.progress.providerRange.latestLedger);
    for (const op of result.differences.missingOperations) console.log("Missing operation", op.txHash, op.opIndex, op.units);
    for (const reason of result.reasons) console.log(reason);
  }
  process.exitCode = result.auditOutcome === "MATCH" ? 0 : result.auditOutcome === "MISMATCH" ? 1 : 3;
}

try {
  const { values } = parseArgs({ options: {
    request: { type: "string" }, evidence: { type: "string" }, "rpc-capture": { type: "string" },
    json: { type: "boolean" }, help: { type: "boolean" }
  } });
  if (values.help) console.log(usage);
  else {
    if (!values.request || !values.evidence) throw new Error("INVALID_ARGUMENTS");
    const request = await document(values.request);
    const evidence = await document(values.evidence);
    const replay = values["rpc-capture"] ? await replayAuditTransport(values["rpc-capture"]) : undefined;
    const result = await auditSettlement(request, evidence, replay ? { transport: replay.transport, replayed: true } : {});
    replay?.ensureComplete();
    print(result, values.json);
  }
} catch (error) {
  const message = error instanceof Error ? error.message : "";
  const code = ["SIZE_LIMIT", "UNSUPPORTED_VERSION", "DIGEST_MISMATCH", "INVALID_ARGUMENTS",
    "DUPLICATE_JSON_KEYS", "CAPTURE_MISMATCH"].includes(message) ? message : "INVALID_DOCUMENT";
  console.error("INCONCLUSIVE", code);
  if (code === "INVALID_ARGUMENTS") console.error(usage);
  process.exitCode = 3;
}

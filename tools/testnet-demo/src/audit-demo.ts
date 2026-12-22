import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { auditLimits, sealAuditRequest, type AuditEvidence, type AuditRequest, type LedgerAnchor } from "@ssa/contracts/audit";
import type { Evidence } from "@ssa/contracts/evidence";
import type { DemoAmount, ProbePayment } from "@ssa/stellar";
import { assertAuditNetwork, auditRpc, latestAuditAnchor, type AuditCapture } from "@ssa/stellar/ledger-audit";
import { auditVersion, boundedSnapshot } from "./audit-comparison.ts";
import { auditSettlement } from "./audit-engine.ts";
import { connectComposeApi } from "./local-api.ts";
import { read, reverifyProcessedPayment, sampleMerchant, waitFor } from "./merchant.ts";
import { verifyEvidence } from "./verify-evidence.ts";

type Setup = () => Promise<{ issuer: string; merchant: string; send: (amount: DemoAmount, memo: string) => Promise<ProbePayment> }>;
type Verify = (payment: ProbePayment) => Promise<{ operation: { ledger: number; opIndex: number } }>;

async function save(directory: URL, name: string, value: unknown) {
  await writeFile(new URL(name + ".json", directory), JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" });
}

function assert(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}

async function currentAnchor() {
  const rpc = auditRpc(auditLimits);
  await assertAuditNetwork(rpc);
  return latestAuditAnchor(rpc);
}

export async function runLedgerAuditDemo(setup: Setup, verify: Verify, output: URL) {
  const api = await connectComposeApi();
  const { issuer, merchant, send } = await setup();
  const from = await currentAnchor();
  assert(Math.abs(Date.now() - Date.parse(from.closedAt)) <= 30_000, "STALE_START_LEDGER");
  const sale = await sampleMerchant(api, { mode: "LIVE_TESTNET", network: "testnet",
    destination: merchant, asset: { code: "SSAUSD", issuer } });
  const { instruction, order } = sale;
  assert(instruction.id === order.id && instruction.amount === order.expected && instruction.memo === order.memo &&
    isDeepStrictEqual(instruction.asset, order.asset) && instruction.destination === order.destination &&
    instruction.dueAt === order.dueAt && instruction.externalId === order.externalId &&
    from.closedAt <= order.createdAt, "TRUSTED_CONTEXT_MISMATCH");
  const context = {
    ...auditVersion, type: "audit-request", rulesVersion: sale.run.rulesVersion, network: "testnet",
    intentId: instruction.id, externalId: instruction.externalId, destination: instruction.destination,
    asset: instruction.asset, memoType: instruction.memoType, memo: instruction.memo, expected: instruction.amount,
    createdAt: order.createdAt, dueAt: instruction.dueAt, fromLedger: from
  } as const;
  const directory = new URL("ledger-audit/" + sale.run.id + "/", output);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await save(directory, "merchant-context-before-payment", context);
  console.log("Ledger Audit merchant context saved before payment", sale.run.id, from.sequence);

  function request(to: LedgerAnchor) {
    return sealAuditRequest({ ...context, requestId: randomUUID(), toLedger: to, cutoffTime: to.closedAt });
  }
  async function payment(amount: DemoAmount) {
    const sent = await send(amount, instruction.memo);
    const included = await verify(sent);
    const record = { hash: sent.hash, amount, ledger: included.operation.ledger, opIndex: included.operation.opIndex };
    await save(directory, "payment-" + amount.split(".")[0], record);
    return record;
  }
  async function waitForEvidence(received: string, hashes: string[], cutoff?: string): Promise<Evidence> {
    return waitFor(async () => {
      const doc = verifyEvidence(await read(await api.get(sale.orderPath + "/evidence"), 200));
      if (doc.result.received === received && doc.coverage === "READY" && (!cutoff || doc.asOf >= cutoff)) {
        assert(isDeepStrictEqual(doc.operations.map(op => op.txHash), hashes), "UNEXPECTED_WORKER_OBSERVATIONS");
        return doc;
      }
    }, "WORKER_SNAPSHOT_TIMEOUT");
  }
  async function audit(name: string, req: AuditRequest, proof: AuditEvidence) {
    const rows: AuditCapture[] = [];
    try {
      const result = await auditSettlement(req, proof, { capture: row => rows.push(row) });
      await save(directory, name + "-result", result);
      console.log(name, result.auditOutcome, result.rangeCoverage, result.reasons.join(",") || "NO_DIFFERENCES");
      return result;
    } finally { await save(directory, name + "-raw-rpc", rows); }
  }

  const first = await payment("60.0000000");
  await waitForEvidence("60.0000000", [first.hash]);
  const second = await payment("40.0000000");
  const early = request(await currentAnchor());
  assert(second.ledger <= early.toLedger.sequence, "EARLY_CUTOFF_BEFORE_PAYMENT");
  const earlyOriginal = await waitForEvidence("100.0000000", [first.hash, second.hash], early.cutoffTime);
  const exact = boundedSnapshot(earlyOriginal, early);
  await save(directory, "early-request", early);
  await save(directory, "early-original-evidence", earlyOriginal);
  await save(directory, "early-evidence", exact);

  const repeatedCheck = await reverifyProcessedPayment(api, sale, first.hash);
  const afterRepeat = await waitForEvidence("100.0000000", [first.hash, second.hash], early.cutoffTime);
  assert(earlyOriginal.order.version === afterRepeat.order.version &&
    isDeepStrictEqual(earlyOriginal.operations, afterRepeat.operations) &&
    isDeepStrictEqual(earlyOriginal.result, afterRepeat.result), "REVERIFY_CHANGED_SETTLEMENT");
  const [before, after] = [earlyOriginal, afterRepeat].map(doc => ({
    received: doc.result.received, version: doc.order.version, allocations: doc.operations.filter(op => op.allocated).length
  }));
  await save(directory, "duplicate-verify", { check: repeatedCheck, before, after });
  console.log("Duplicate verify LIVE_TESTNET PASS", first.hash, "ALREADY_PROCESSED", after);

  const third = await payment("20.0000000");
  const late = request(await currentAnchor());
  assert(first.ledger >= from.sequence && third.ledger <= late.toLedger.sequence && third.ledger > early.toLedger.sequence,
    "PAYMENTS_NOT_SEPARATED_BY_CUTOFF");
  const allHashes = [first.hash, second.hash, third.hash];
  const lateOriginal = await waitForEvidence("120.0000000", allHashes, late.cutoffTime);
  const full = boundedSnapshot(lateOriginal, late);
  const omitted = boundedSnapshot(lateOriginal, late, third.hash);
  await save(directory, "late-request", late);
  await save(directory, "late-original-evidence", lateOriginal);
  await save(directory, "complete-evidence", full);
  await save(directory, "omitted-evidence", omitted);

  const l01 = await audit("l01-exact", early, exact);
  const l02 = await audit("l02-omitted", late, omitted);
  const l03 = await audit("l03-stale", late, exact);
  const complete = await audit("complete", late, full);
  const l12 = await audit("l12-repeat", late, omitted);
  const finalEvidence = await waitForEvidence("120.0000000", allHashes);
  const l01Passed = l01.auditOutcome === "MATCH" && l01.observedAmounts.receivedUnits === "1000000000";
  const l02Passed = l02.auditOutcome === "MISMATCH" && l02.rangeCoverage === "OBSERVED_RANGE_COMPLETE" &&
    l02.localConsistency === "LOCAL_MATCH" && l02.receiptVerification === "NETWORK_CONFIRMED" &&
    l02.snapshotComparison === "SAME_CUTOFF" && omitted.evidence.result.received === "100.0000000" &&
    l02.observedAmounts.receivedUnits === "1200000000" && l02.observedAmounts.excessUnits === "200000000" &&
    l02.differences.missingOperations.length === 1 && l02.differences.missingOperations[0]?.txHash === third.hash &&
    l02.differences.missingOperations[0].opIndex === third.opIndex;
  const l03Passed = l03.auditOutcome === "INCONCLUSIVE" && l03.snapshotComparison === "STALE_SNAPSHOT" &&
    l03.differences.missingOperations.length === 0 && l03.differences.newOperations.length === 1 &&
    l03.differences.newOperations[0]?.txHash === third.hash;
  const l12Passed = l12.auditOutcome === l02.auditOutcome && l12.rangeCoverage === l02.rangeCoverage &&
    isDeepStrictEqual(l12.observedAmounts, l02.observedAmounts) && isDeepStrictEqual(l12.differences, l02.differences) &&
    isDeepStrictEqual(lateOriginal.operations, finalEvidence.operations) && lateOriginal.order.version === finalEvidence.order.version &&
    isDeepStrictEqual(lateOriginal.result, finalEvidence.result);
  for (const [id, passed] of [["L01", l01Passed], ["L02", l02Passed], ["L03", l03Passed],
    ["L12", l12Passed && l02Passed], ["COMPLETE", complete.auditOutcome === "MATCH"]] as const) {
    console.log(id, "LIVE_TESTNET", passed ? "PASS" : "FAIL");
  }
  assert(l01Passed && l02Passed && l03Passed && l12Passed && complete.auditOutcome === "MATCH", "LEDGER_AUDIT_ACCEPTANCE_INCOMPLETE");
  await save(directory, "manifest", { mode: "LIVE_TESTNET", runId: sale.run.id,
    earlyRequest: early.requestDigest, lateRequest: late.requestDigest, payments: [first, second, third] });
}

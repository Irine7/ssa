import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { auditLimits, sealAuditEvidence, sealAuditRequest, type LedgerAnchor } from "@ssa/contracts/audit";
import { canonicalDigest, evidenceDigest } from "@ssa/contracts/evidence";
import { merchantManifest, portfolioRequest } from "@ssa/contracts/portfolio";
import { circleTestnetUsdc } from "@ssa/contracts/v1";
import { assertAuditNetwork, auditRpc, latestAuditAnchor, type AuditCapture } from "@ssa/stellar/ledger-audit";
import type { ProbeAmount, ProbePayment } from "@ssa/stellar";
import { auditVersion, boundedSnapshot } from "./audit-comparison.ts";
import { auditSettlement } from "./audit-engine.ts";
import { connectComposeApi, startLocalApi, startLocalWorker } from "./local-api.ts";
import { read, reverifyProcessedPayment, sampleMerchant, waitFor } from "./merchant.ts";
import { preparePortfolio } from "./portfolio-input.ts";
import { auditPortfolio } from "./portfolio-network.ts";
import { writePublicFixture } from "./public-fixture.ts";
import { verifyEvidence } from "./verify-evidence.ts";

type Setup = () => Promise<{ issuer: string; merchant: string; send: (amount: ProbeAmount, memo: string) => Promise<ProbePayment> }>;
type Verify = (payment: ProbePayment) => Promise<{ operation: { hash: string; ledger: number; opIndex: number } }>;
type Sale = Awaited<ReturnType<typeof sampleMerchant>>;

function assert(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}

async function anchor() {
  const rpc = auditRpc(auditLimits);
  await assertAuditNetwork(rpc);
  return latestAuditAnchor(rpc);
}

function terms(sale: Sale) {
  const { id, externalId, destination, asset, memoType, memo, createdAt, dueAt, expected } = sale.order;
  return { intentId: id, externalId, destination, asset, memoType, memo, createdAt, dueAt, expected,
    rulesVersion: sale.run.rulesVersion };
}

function request(sale: Sale, fromLedger: LedgerAnchor, toLedger: LedgerAnchor) {
  return sealAuditRequest({ ...auditVersion, type: "audit-request", network: "testnet",
    requestId: randomUUID(), ...terms(sale), fromLedger, toLedger, cutoffTime: toLedger.closedAt });
}

function awaitEvidence(api: Parameters<typeof sampleMerchant>[0], sale: Sale, received: string, cutoff?: string) {
  return waitFor(async () => {
    const doc = verifyEvidence(await read(await api.get(sale.orderPath + "/evidence"), 200));
    if (doc.result.received === received && doc.coverage === "READY" && (!cutoff || doc.asOf >= cutoff)) return doc;
  }, "WORKER_SNAPSHOT_TIMEOUT");
}

function save(output: URL, name: string, value: unknown) {
  return writePublicFixture(new URL(name + ".json", output), value);
}

export async function runPilotChecks(setup: Setup, verify: Verify, output: URL, portfolioOnly = false) {
  const url = new URL(process.env.DATABASE_URL ?? "postgresql://invalid");
  assert(url.hostname === "127.0.0.1" && url.pathname === "/ssa_test", "DISPOSABLE_DATABASE_REQUIRED");
  const directory = new URL("pilot-checks/" + randomUUID() + "/", output);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const api = await startLocalApi();
  let worker = startLocalWorker();
  try {
    if (!portfolioOnly) {
      const demo = await setup();
      const earlyFrom = await anchor();
      const sale = await sampleMerchant(api, { mode: "LIVE_TESTNET", network: "testnet",
        destination: demo.merchant, asset: { code: "SSAUSD", issuer: demo.issuer } });
      await save(directory, "c07-context-before-payment", terms(sale));
      const pay = async (amount: ProbeAmount) => (await verify(await demo.send(amount, sale.instruction.memo))).operation;
      const a = await pay("60.0000000");
      const early = request(sale, earlyFrom, await anchor());
      const before = await awaitEvidence(api, sale, "60.0000000", early.cutoffTime);
      const original = boundedSnapshot(before, early);
      await worker.stop();
      const stoppedAt = Date.now();
      const b = await pay("40.0000000");
      const observedAt = Date.now();
      const late = request(sale, earlyFrom, await anchor());
      const stopped = await sale.readOrder();
      assert(stopped.received === "60.0000000" && stopped.coverage === "DEGRADED" &&
        !stopped.readyForReviewFreeFulfillment, "STOPPED_WORKER_STATE_MISMATCH");
      const staleCapture: AuditCapture[] = [];
      const missed = await auditSettlement(late, original, { capture: row => staleCapture.push(row) });
      assert(missed.snapshotComparison === "STALE_SNAPSHOT" && missed.observedAmounts.receivedUnits === "1000000000" &&
        missed.differences.newOperations.some(op => op.txHash === b.hash && op.opIndex === b.opIndex), "MISSED_PAYMENT_NOT_DETECTED");
      await save(directory, "c07-stale", { early, late, before: original, missed, stoppedAt, observedAt, a, b });
      await save(directory, "c07-stale-rpc", staleCapture);

      const restartedAt = Date.now();
      worker = startLocalWorker();
      const recovered = await awaitEvidence(api, sale, "100.0000000", late.cutoffTime);
      const recoveredAt = Date.now();
      const complete = boundedSnapshot(recovered, late);
      const final = await auditSettlement(late, complete);
      await reverifyProcessedPayment(api, sale, b.hash);
      await reverifyProcessedPayment(api, sale, b.hash);
      const repeated = await awaitEvidence(api, sale, "100.0000000", late.cutoffTime);
      assert(final.auditOutcome === "MATCH" && recovered.order.version === repeated.order.version &&
        repeated.operations.filter(op => op.allocated).length === 2 &&
        isDeepStrictEqual(recovered.operations, repeated.operations), "RECOVERED_SETTLEMENT_MISMATCH");
      await save(directory, "c07-recovered", { complete, final, restartToReadyMs: recoveredAt - restartedAt });
      console.log("C07 LIVE_TESTNET PASS", { hashes: [a.hash, b.hash], allocations: 2, restartToReadyMs: recoveredAt - restartedAt });
    }

    const demo = await setup();
    const claimFrom = await anchor();
    const overlap = await sampleMerchant(api, { mode: "LIVE_TESTNET", network: "testnet",
      destination: demo.merchant, asset: { code: "SSAUSD", issuer: demo.issuer } });
    const left = terms(overlap);
    const right = { ...left, intentId: randomUUID(), externalId: "EXTERNAL-IMPORT-CONFLICT" };
    const manifestData = { ...auditVersion, type: "merchant-manifest", network: "testnet", rulesVersion: left.rulesVersion,
      manifestId: randomUUID(), merchantNamespace: "C04-live-acceptance", createdAt: left.createdAt,
      completenessDeclared: true, intents: [left, right].sort((a, b) => a.intentId.localeCompare(b.intentId)) } as const;
    const manifest = merchantManifest.parse({ ...manifestData, digest: canonicalDigest(manifestData) });
    await save(directory, "c04-manifest-before-payment", manifest);
    const transfer = await verify(await demo.send("100.0000000", overlap.instruction.memo));
    const end = await anchor();
    const individual = request(overlap, claimFrom, end);
    const doc = await awaitEvidence(api, overlap, "100.0000000", individual.cutoffTime);
    const actual = boundedSnapshot(doc, individual);
    const { digest: _digest, ...source } = actual.evidence;
    // The second obligation models a faulty external import declared before payment.
    const foreignPayload = { ...source, order: { ...source.order, id: right.intentId, externalId: right.externalId } };
    const fabricated = verifyEvidence({ ...foreignPayload, digest: evidenceDigest(foreignPayload) });
    const { digest: _wrappedDigest, ...wrapper } = actual;
    const second = sealAuditEvidence({ ...wrapper, evidence: fabricated });
    const requestBody = { ...auditVersion, type: "portfolio-audit-request", network: "testnet", rulesVersion: left.rulesVersion,
      requestId: randomUUID(), manifestDigest: manifest.digest, fromLedger: claimFrom, toLedger: end, cutoffTime: end.closedAt };
    const scope = portfolioRequest.parse({ ...requestBody, requestDigest: canonicalDigest(requestBody) });
    await save(directory, "c04-input", { scope, actual, second, transfer: transfer.operation });
    const portfolio = preparePortfolio(manifest, scope, [actual, second], "VERIFIER_SUPPLIED");
    for (const mode of ["RECEIPT_CHECK", "BOUNDED_SCAN"] as const) {
      const capture: AuditCapture[] = [];
      const result = await auditPortfolio(portfolio, mode, { capture: row => capture.push(row) });
      await save(directory, "c04-" + mode.toLowerCase(), { result, capture });
      const sum = result.summaryByAsset[0];
      assert(result.portfolioOutcome === "MISMATCH" && result.receiptVerification === "NETWORK_CONFIRMED" &&
        sum?.confirmedClaimTotal === "2000000000" && sum.uniqueConfirmedClaimed === "1000000000" &&
        sum.confirmedOverlapDelta === "1000000000" &&
        (mode === "RECEIPT_CHECK" || result.rangeCoverage === "OBSERVED_RANGE_COMPLETE"), "PORTFOLIO_OVERLAP_UNCONFIRMED");
      console.log("C04 LIVE_TESTNET PASS", mode, transfer.operation.hash, result.rangeCoverage);
    }
    console.log("Pilot test evidence", directory.pathname);
  } finally {
    await worker.stop();
    await api.stop();
  }
}

export async function runCircleDemo(setup: Setup, verify: Verify, output: URL) {
  const api = await connectComposeApi();
  const demo = await setup();
  const sale = await sampleMerchant(api, { mode: "LIVE_TESTNET", network: "testnet",
    destination: demo.merchant, asset: circleTestnetUsdc });
  const directory = new URL("circle-usdc/" + sale.run.id + "/", output);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const payments = [];
  for (const [amount, received] of [["6.0000000", "6.0000000"], ["4.0000000", "10.0000000"],
    ["2.0000000", "12.0000000"]] as const) {
    const payment = await verify(await demo.send(amount, sale.instruction.memo));
    const result = await awaitEvidence(api, sale, received);
    const count = payments.length + 1;
    assert(result.operations.filter(op => op.allocated).length === count &&
      result.result.amountState === (count === 1 ? "PARTIAL" : count === 2 ? "EXACT" : "OVERPAID") &&
      result.result.excess === (count === 3 ? "2.0000000" : "0.0000000"), "USDC_SETTLEMENT_MISMATCH");
    if (count === 1) await reverifyProcessedPayment(api, sale, payment.operation.hash);
    payments.push(payment.operation);
    await save(directory, "payment-" + count, { amount, payment, result });
  }
  console.log("U07/B02 LIVE_TESTNET PASS", { payments, runId: sale.run.id });
}

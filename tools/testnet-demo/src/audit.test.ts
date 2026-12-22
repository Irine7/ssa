import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { auditLimits, sealAuditRequest } from "@ssa/contracts/audit";
import { canonicalDigest, evidenceDigest } from "@ssa/contracts/evidence";
import { auditRpc, scanLedgerWindow, type AuditCapture } from "@ssa/stellar/ledger-audit";
import { boundedSnapshot, readAuditEvidence, readAuditRequest } from "./audit-comparison.ts";
import { preparePortfolio } from "./portfolio-input.ts";
import { auditPortfolio } from "./portfolio-network.ts";
import { auditSettlement } from "./audit-engine.ts";

import { alternate, fixture, mockLedger, original, order, payer, payment, report, type Payment } from "./audit-test-fixture.ts";

function exact(mock: ReturnType<typeof fixture>, to = 103) {
  const request = mock.request(to);
  return report(request, [[mock.payments[0]!, ["60"]], [mock.payments[1]!, ["40"]]]);
}

test("Ledger Audit replays captured RPC calls without relabeling them as live", async () => {
  const mock = fixture();
  const request = mock.request(103);
  const evidence = exact(mock);
  const rows: AuditCapture[] = [];
  const baseline = await auditSettlement(request, evidence, { ...mock.transport(), capture: row => rows.push(row) });
  const directory = mkdtempSync(join(tmpdir(), "ssa-audit-replay-"));
  try {
    const [requestPath, evidencePath, capturePath] = ["request.json", "evidence.json", "capture.json"].map(file => join(directory, file));
    writeFileSync(requestPath!, JSON.stringify(request));
    writeFileSync(evidencePath!, JSON.stringify(evidence));
    writeFileSync(capturePath!, JSON.stringify(rows));
    const replay = () => spawnSync(process.execPath, [fileURLToPath(new URL("audit.ts", import.meta.url)),
      "--request", requestPath!, "--evidence", evidencePath!, "--rpc-capture", capturePath!, "--json"], { encoding: "utf8" });
    const repeated = replay();
    expect(repeated.status).toBe(0);
    expect(JSON.parse(repeated.stdout)).toMatchObject({ mode: "RECORDED_TESTNET", auditOutcome: "MATCH",
      observedAmounts: baseline.observedAmounts, differences: baseline.differences, progress: baseline.progress });
    writeFileSync(capturePath!, JSON.stringify([rows[1], rows[0], ...rows.slice(2)]));
    const mismatched = replay();
    expect(mismatched.status).toBe(3);
    expect(mismatched.stderr).toContain("CAPTURE_MISMATCH");
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("L01/L06 both anchors are inclusive, a trailing empty ledger is complete, later payment is excluded", async () => {
  const mock = fixture();
  const result = await auditSettlement(mock.request(103), exact(mock), mock.transport());
  expect(result).toMatchObject({ auditOutcome: "MATCH", mode: "SYNTHETIC", rangeCoverage: "OBSERVED_RANGE_COMPLETE",
    localConsistency: "LOCAL_MATCH", receiptVerification: "NETWORK_CONFIRMED",
    observedAmounts: { receivedUnits: "1000000000", excessUnits: "0" },
    progress: { ledgers: 4, expectedTransactions: 2, observedTransactions: 2 } });
  expect((await auditSettlement(mock.request(104), exact(mock), mock.transport())).observedAmounts.receivedUnits).toBe("1200000000");
});

test("L02/L03/L12 same-cutoff omission vs historical snapshot, including reversed delivery and a repeated row", async () => {
  const mock = fixture();
  const request = mock.request(104);
  const full = report(request, [[mock.payments[0]!, ["60"]], [mock.payments[1]!, ["40"]], [mock.payments[2]!, ["20"]]]);
  const omission = boundedSnapshot(full.evidence, request, mock.payments[2]!.txHash);
  const baseline = await auditSettlement(request, omission, mock.transport());
  const changed = await auditSettlement(request, omission, mock.transport((method, cursor, page) => {
    if (method === "getTransactions") {
      const rows = page.transactions as Payment[];
      if (!cursor) page.transactions = rows.reverse();
      else page.transactions = [mock.payments[1]!, ...rows];
    }
    return undefined;
  }));
  expect(baseline).toMatchObject({ auditOutcome: "MISMATCH", localConsistency: "LOCAL_MATCH",
    receiptVerification: "NETWORK_CONFIRMED", snapshotComparison: "SAME_CUTOFF",
    observedAmounts: { receivedUnits: "1200000000", excessUnits: "200000000" },
    differences: { missingOperations: [{ txHash: mock.payments[2]!.txHash, opIndex: 0, units: "200000000" }] } });
  expect(changed.differences).toEqual(baseline.differences);
  expect(changed.observedAmounts).toEqual(baseline.observedAmounts);
  expect(omission.evidence.result.received).toBe("100.0000000");
  expect((await auditSettlement(request, full, mock.transport())).auditOutcome).toBe("MATCH");
  const stale = await auditSettlement(request, exact(mock), mock.transport());
  expect(stale).toMatchObject({ auditOutcome: "INCONCLUSIVE", snapshotComparison: "STALE_SNAPSHOT",
    differences: { missingOperations: [], newOperations: [{ txHash: mock.payments[2]!.txHash }] } });
});

test.each([{ expected: "101.0000000" }, { memo: "a".repeat(24) }, { asset: { code: "SSAUSD" as const, issuer: alternate } }])(
  "L04 trusted intent wins if evidence disagrees (%j)", async change => {
    const mock = fixture();
    const { requestDigest: _digest, ...body } = mock.request(103);
    const result = await auditSettlement(sealAuditRequest({ ...body, ...change }), exact(mock), mock.transport());
    expect(result).toMatchObject({ intentComparison: "MISMATCH", auditOutcome: "MISMATCH", reasons: ["INTENT_MISMATCH"] });
    if ("expected" in change) expect(result.observedAmounts.expectedUnits).toBe("1010000000");
  }
);

test.each(["ledger", "transaction", "cursor", "history"])("L05 incomplete %s cannot prove extra or MATCH", async bad => {
  const mock = fixture();
  const result = await auditSettlement(mock.request(104), exact(mock, 104), mock.transport((method, cursor, page) => {
    if (bad === "ledger" && method === "getLedgers") page.ledgers = [];
    if (bad === "transaction" && method === "getTransactions" && cursor) page.transactions = [];
    if (bad === "cursor" && method === "getTransactions" && cursor) page.cursor = cursor;
    if (bad === "history" && method === "getTransactions") page.oldestLedger = 101;
    return undefined;
  }));
  expect(result).toMatchObject({ rangeCoverage: "INCOMPLETE", auditOutcome: "INCONCLUSIVE", differences: { unexpectedOperations: [] } });
  expect(result.reasons).toContain({ ledger: "LEDGER_GAP", transaction: "TRANSACTION_GAP",
    cursor: "CURSOR_STALLED", history: "HISTORY_UNAVAILABLE" }[bad]);
  expect(result.progress.providerRange).toEqual({ oldestLedger: bad === "history" ? 101 : 100, latestLedger: 105 });
});

test("L07 two operations preserve their envelope indices and exact units", async () => {
  const mock = fixture([payment(101, 1, ["60", "40"])]);
  const request = mock.request(103);
  const full = report(request, [[mock.payments[0]!, ["60", "40"]]]);
  const result = await auditSettlement(request, full, mock.transport());
  expect(result.auditOutcome).toBe("MATCH");
  expect(result.progress.observedTransactions).toBe(1);
  const mismatched = await auditSettlement(request, report(request, []), mock.transport());
  expect(mismatched.differences.missingOperations.map(row => [row.opIndex, row.units])).toEqual([[0, "600000000"], [1, "400000000"]]);
  const { digest: _digest, ...payload } = full.evidence;
  const trimmed = { ...payload, operations: payload.operations.slice(0, 1) };
  expect(() => readAuditEvidence({ ...trimmed, digest: evidenceDigest(trimmed) })).toThrow("OPERATION_MISMATCH");
});

test("L08 wrong issuer, wrong memo, failed transaction, self-payment and pre-intent have independent reasons", async () => {
  const mock = fixture([payment(100, 1, ["1"]), payment(101, 1, ["60"]), payment(102, 1, ["40"]),
    payment(102, 2, ["20"], { issuer: alternate }), payment(102, 3, ["20"], { memo: "mismatch" }),
    payment(103, 1, ["30"], { status: "FAILED" })]);
  const request = mock.request(103);
  const result = await auditSettlement(request, report(request, [[mock.payments[1]!, ["60"]], [mock.payments[2]!, ["40"]]]), mock.transport());
  expect(result.observedAmounts.receivedUnits).toBe("1000000000");
  expect(result.differences.missingOperations.map(op => op.disposition)).toEqual(["PRE_INTENT", "WRONG_ISSUER"]);
  expect(result.differences.excludedOperations.map(op => op.reason)).toEqual(["UNKNOWN_MEMO", "FAILED"]);
  const self = fixture([payment(101, 1, ["20"], { destination: payer })]);
  const { requestDigest: _digest, ...body } = self.request(103);
  const trusted = sealAuditRequest({ ...body, destination: payer });
  const resultSelf = await auditSettlement(trusted, report(trusted, []), self.transport());
  expect(resultSelf.observedAmounts.receivedUnits).toBe("0");
  expect(resultSelf.differences.missingOperations.map(op => op.disposition)).toEqual(["SELF_TRANSFER"]);
});

test("L09 mixed envelope and fee bump are unhandled, unknown metadata fails closed", async () => {
  const mock = fixture([payment(101, 1, ["60"]), payment(102, 1, ["40"]),
    payment(104, 1, ["20"], { feeBump: true }), payment(104, 2, ["20"], { unsupported: true })]);
  const result = await auditSettlement(mock.request(104), exact(mock, 104), mock.transport());
  expect(result.differences.unhandledRelevantOperations).toHaveLength(2);
  expect(result.observedAmounts.receivedUnits).toBe("1000000000");
  const corrupted = await auditSettlement(mock.request(103), exact(mock), mock.transport((method, cursor, page) => {
    if (method === "getLedgers" && !cursor) {
      const ledgers = page.ledgers as ReturnType<typeof mockLedger>[];
      ledgers[0] = { ...ledgers[0]!, metadataXdr: Buffer.from([0, 0, 0, 99]).toString("base64") };
    }
    return undefined;
  }));
  expect(corrupted).toMatchObject({ auditOutcome: "INCONCLUSIVE", rangeCoverage: "INCOMPLETE", reasons: ["CONTRACT_UNVERIFIED"] });
});

test("L10 changed anchors or network are explicit and a provider failure is inconclusive", async () => {
  const mock = fixture();
  const { requestDigest: _digest, ...body } = mock.request(103);
  const changed = sealAuditRequest({ ...body, toLedger: { ...body.toLedger, hash: "f".repeat(64) } });
  expect((await auditSettlement(changed, exact(mock), mock.transport())).reasons).toContain("ANCHOR_MISMATCH");
  const other = await auditSettlement(mock.request(103), exact(mock), mock.transport((method, _cursor, page) => {
    if (method === "getNetwork") page.passphrase = "another network";
    return undefined;
  }));
  expect(other).toMatchObject({ auditOutcome: "MISMATCH", rangeCoverage: "INCOMPLETE", reasons: expect.arrayContaining(["NETWORK_MISMATCH"]) });
  const unavailable = await auditSettlement(mock.request(103), exact(mock), mock.transport(() => 503));
  expect(unavailable).toMatchObject({ auditOutcome: "INCONCLUSIVE", rangeCoverage: "INCOMPLETE" });
});

test("L11 strict request and wrapped evidence reject URLs, unknown fields and versions before contacting the provider", async () => {
  const mock = fixture();
  const request = mock.request(103);
  const client = mock.transport();
  await expect(auditSettlement({ ...request, rpcUrl: "https://example.invalid" }, exact(mock), client)).rejects.toThrow();
  expect(() => readAuditRequest({ ...request, schemaVersion: 2 })).toThrow("UNSUPPORTED_VERSION");
  const result = await auditSettlement(request, { ...exact(mock), file: "/tmp/example" }, client);
  expect(result).toMatchObject({ auditOutcome: "MISMATCH", localConsistency: "LOCAL_MISMATCH", rangeCoverage: "NOT_RUN" });
  for (const version of [{ schemaVersion: 2 }, { scopeVersion: "testnet-classic-payments/v2" }]) {
    expect(await auditSettlement(request, { ...exact(mock), ...version }, client)).toMatchObject({
      auditOutcome: "INCONCLUSIVE", rangeCoverage: "NOT_RUN", evidenceDigest: null,
      reasons: expect.arrayContaining(["UNSUPPORTED_VERSION"]), progress: { requests: 0 }
    });
  }
  expect(client.seen).toEqual([]);
});

test("L11 unknown audit-evidence version exits 3 with a structured result and no network scan", () => {
  const mock = fixture();
  const dir = mkdtempSync(join(tmpdir(), "ssa-audit-version-"));
  const request = join(dir, "request.json");
  const evidence = join(dir, "evidence.json");
  const cli = fileURLToPath(new URL("./audit.ts", import.meta.url));
  try {
    writeFileSync(request, JSON.stringify(mock.request(103)));
    writeFileSync(evidence, JSON.stringify({ ...exact(mock), schemaVersion: 2 }));
    const result = spawnSync(process.execPath, [cli, "--request", request, "--evidence", evidence, "--json"], { encoding: "utf8" });
    expect(result.status).toBe(3);
    expect(JSON.parse(result.stdout)).toMatchObject({ auditOutcome: "INCONCLUSIVE", rangeCoverage: "NOT_RUN",
      reasons: expect.arrayContaining(["UNSUPPORTED_VERSION"]), progress: { requests: 0 } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("L11 the CLI rejects oversized and duplicate-key JSON before accessing Testnet", () => {
  const dir = mkdtempSync(join(tmpdir(), "ssa-audit-test-"));
  const path = join(dir, "request.json");
  const cli = fileURLToPath(new URL("./audit.ts", import.meta.url));
  try {
    for (const [contents, reason] of [[Buffer.alloc(auditLimits.documentBytes + 1), "SIZE_LIMIT"],
      ['{"type":"audit-request","type":"duplicate"}', "DUPLICATE_JSON_KEYS"]] as const) {
      writeFileSync(path, contents);
      const result = spawnSync(process.execPath, [cli, "--request", path, "--evidence", path], { encoding: "utf8" });
      expect(result.status).toBe(3);
      expect(result.stderr.trim()).toBe("INCONCLUSIVE " + reason);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("T14/L13 stale digest and rehashed inconsistent amounts fail local checking", () => {
  const mock = fixture();
  const { evidence } = exact(mock);
  const { digest: _digest, ...payload } = evidence;
  const changed = { ...payload, result: { ...payload.result, received: "99.0000000" } };
  expect(() => readAuditEvidence({ ...changed, digest: evidence.digest })).toThrow("DIGEST_MISMATCH");
  expect(() => readAuditEvidence({ ...changed, digest: evidenceDigest(changed) })).toThrow("SETTLEMENT_MISMATCH");
  expect(readAuditEvidence(original).doc).toEqual(original);
});

test("L14 creation second, due second, inclusive cutoff and one unit are exact", async () => {
  const mock = fixture([payment(101, 1, ["99.9999999"]), payment(104, 1, ["0.0000001"])]);
  const request = mock.request(104);
  const result = await auditSettlement(request, report(request, [[mock.payments[0]!, ["99.9999999"]],
    [mock.payments[1]!, ["0.0000001"]]]), mock.transport());
  expect(result).toMatchObject({ auditOutcome: "MATCH", observedAmounts: {
    receivedUnits: "1000000000", onTimeUnits: "1000000000", lateReceipt: false
  } });
});

test("L15 equal totals with a different operation set retain both sides of the diff", async () => {
  const mock = fixture();
  const request = mock.request(103);
  const unrelated = payment(102, 2, ["40"]);
  const result = await auditSettlement(request, report(request, [[mock.payments[0]!, ["60"]], [unrelated, ["40"]]]), mock.transport());
  expect(result).toMatchObject({ auditOutcome: "MISMATCH", receiptVerification: "NETWORK_UNAVAILABLE",
    observedAmounts: { receivedUnits: "1000000000" }, differences: {
      missingOperations: [{ txHash: mock.payments[1]!.txHash }], unexpectedOperations: [{ txHash: unrelated.txHash }]
    } });
});

test.each([429, 503])("L16 final page HTTP %d fails closed, retry succeeds", async status => {
  const mock = fixture();
  const request = mock.request(104);
  const full = report(request, [[mock.payments[0]!, ["60"]], [mock.payments[1]!, ["40"]], [mock.payments[2]!, ["20"]]]);
  const failed = await auditSettlement(request, full, mock.transport((method, cursor) =>
    method === "getTransactions" && cursor ? status : undefined));
  expect(failed).toMatchObject({ auditOutcome: "INCONCLUSIVE", rangeCoverage: "INCOMPLETE",
    progress: { observedTransactions: 2, expectedTransactions: 3 } });
  expect(failed.reasons).toEqual([status === 429 ? "RATE_LIMITED" : "PROVIDER_UNAVAILABLE"]);
  expect((await auditSettlement(request, full, mock.transport())).auditOutcome).toBe("MATCH");
});

test("L16 time, network byte and request budgets end the scan", async () => {
  const mock = fixture();
  const request = mock.request(104);
  const stalled: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("signal missing")), 100);
    init?.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(init.signal?.reason); }, { once: true });
  });
  for (const [limits, transport, reason] of [
    [{ ...auditLimits, milliseconds: 20 }, stalled, "TIME_LIMIT"],
    [{ ...auditLimits, networkBytes: 32 }, mock.transport().transport, "SIZE_LIMIT"],
    [{ ...auditLimits, requests: 1 }, mock.transport().transport, "REQUEST_LIMIT"]
  ] as const) {
    expect((await scanLedgerWindow(auditRpc(limits, transport), request, limits)).reason).toBe(reason);
  }
});

function portfolioMock(options: { shared?: boolean; omitted?: boolean; unassigned?: boolean;
  offset?: boolean; missing?: boolean; wrong?: boolean } = {}) {
  const otherMemo = options.shared ? order.memo : "a".repeat(24);
  const a = options.shared ? [payment(101,1,["100"])] :
    [payment(101,1,["60"]),payment(102,1,[options.offset ? "80" : "40"])];
  const b = options.shared ? a[0]! : payment(103,1,[options.offset ? "60" : "100"],{ memo: otherMemo });
  const extra = options.omitted ? [payment(104,1,["20"])] :
    options.unassigned ? [payment(104,1,["30"],{ memo: "b".repeat(24) })] :
    options.wrong ? [payment(104,1,["30"],{ issuer: alternate })] : [];
  const mock = fixture(options.shared ? a : [...a,b,...extra]);
  const first = mock.request(104);
  const { requestDigest: _, requestId, network, schemaVersion, scopeVersion, type: _type, fromLedger, toLedger,
    cutoffTime, ...intent } = first;
  const second = { ...intent, intentId: "ffff1234-12ab-4cde-8abc-123456789012", externalId: "B", memo: otherMemo };
  const version = { network, schemaVersion, scopeVersion, rulesVersion: intent.rulesVersion };
  const body = { ...version, type: "merchant-manifest", manifestId: requestId, merchantNamespace: "demo",
    createdAt: intent.createdAt, intents: [intent,second].sort((a,b) => a.intentId.localeCompare(b.intentId)), completenessDeclared: true };
  const manifest = { ...body, digest: canonicalDigest(body) };
  const request = { ...version, type: "portfolio-audit-request", requestId, fromLedger,toLedger,cutoffTime,manifestDigest: manifest.digest };
  const docs = [report(first, options.shared ? [[a[0]!,["100"]]] : [[a[0]!,["60"]],[a[1]!,[options.offset ? "80" : "40"]]])];
  if (!options.missing) docs.push(report({ ...first,...second },[[b,[options.offset ? "60" : "100"]]]));
  const input = preparePortfolio(manifest,{ ...request,requestDigest: canonicalDigest(request) },docs,"VERIFIER_SUPPLIED");
  return { input, docs, transport: mock.transport };
}

test("P01/P08 single shared window, exact and offsetting obligations", async () => {
  for (const offset of [false,true]) {
    const mock = portfolioMock({ offset });
    const provider = mock.transport();
    const result = await auditPortfolio(mock.input,"BOUNDED_SCAN",provider);
    expect(result).toMatchObject({ portfolioOutcome: "MATCH", source: "SYNTHETIC",
      progress: { providerRange: { oldestLedger: 100, latestLedger: 105 } },
      recommendation: offset ? "HOLD_REVIEW" : "MERCHANT_POLICY_APPLIES",
      summaryByAsset: [{ uniqueConfirmedClaimed: "2000000000", confirmedOverlapDelta: "0", observedAssigned: "2000000000" }] });
    expect(result.intents.map(r => r.reconstructed?.amountState)).toEqual(offset ? ["OVERPAID","PARTIAL"] : ["EXACT","EXACT"]);
    expect(provider.seen.filter(m => m === "getLedgers")).toHaveLength(3);
    expect(provider.seen.filter(m => m === "getTransactions")).toHaveLength(2);
  }
});
test("P03/P14 receipt overlap remains known on incomplete scan", async () => {
  const mock = portfolioMock({ shared: true });
  for (const run of ["receipts","scan","gap"]) {
    const provider = mock.transport(m => run === "gap" && m === "getLedgers" ? 503 : undefined);
    const result = await auditPortfolio(mock.input,run === "receipts" ? "RECEIPT_CHECK" : "BOUNDED_SCAN",provider);
    expect(result).toMatchObject({ portfolioOutcome: "MISMATCH", allocationOutcome: "MISMATCH",
      rangeCoverage: run === "gap" ? "INCOMPLETE" : run === "scan" ? "OBSERVED_RANGE_COMPLETE" : "NOT_RUN",
      summaryByAsset: [{ confirmedClaimTotal: "2000000000", uniqueConfirmedClaimed: "1000000000",
        confirmedOverlapDelta: "1000000000", knownContested: "1000000000", observedContested: run === "scan" ? "1000000000" : null }] });
    expect(result.conflicts.map(c => c.code)).toContain("DUPLICATE_OPERATION_CLAIM");
    expect(result.intents.every(r => r.reconstructed === null)).toBe(true);
    expect(provider.seen.filter(m => m === "getTransaction")).toHaveLength(1);
  }
});
test("P07/P11/P16/P18 omissions, wrong issuer, missing report and residuals stay distinct", async () => {
  for (const option of ["omitted","wrong","missing","unassigned"]) {
    const mock = portfolioMock({ [option]: true });
    const result = await auditPortfolio(mock.input,"BOUNDED_SCAN",mock.transport());
    expect(result.portfolioOutcome).toBe(option === "omitted" ? "MISMATCH" : "INCONCLUSIVE");
    expect(result.conflicts.map(c => c.code)).toContain({ omitted: "OMITTED_OPERATION",wrong: "WRONG_ISSUER",
      missing: "MISSING_REPORT",unassigned: "UNASSIGNED_INFLOW" }[option]);
    expect(result.summaryByAsset[0]).toMatchObject({ observedAssigned: option === "omitted" ? "2200000000" : "2000000000",
      observedUnassigned: option === "unassigned" ? "300000000" : "0" });
    if (option === "omitted") expect(result.intents[0]!.reconstructed?.excessUnits).toBe("200000000");
    if (option === "missing") expect(result.intents[1]!.reportedUnits).toBeNull();
  }
});
test("P15 incomplete provider history never implies zero or MATCH", async () => {
  const mock = portfolioMock();
  const result = await auditPortfolio(mock.input,"BOUNDED_SCAN",mock.transport(m => m === "getTransactions" ? 503 : undefined));
  expect(result).toMatchObject({ portfolioOutcome: "INCONCLUSIVE",rangeCoverage: "INCOMPLETE",
    progress: { providerRange: { oldestLedger: 100, latestLedger: 105 } },
    summaryByAsset: [{ uniqueObservedInScope: null, confirmedClaimTotal: "2000000000" }] });
});

test("P03 a rejected report cannot suppress an independently verified overlap", async () => {
  const { input, docs, transport } = portfolioMock({ shared: true });
  const broken = { ...docs[0], digest: "0".repeat(64) };
  const prepared = preparePortfolio(input.manifest, input.request, [...docs, broken], input.contextOrigin);
  const provider = transport();
  const result = await auditPortfolio(prepared, "BOUNDED_SCAN", provider);

  expect(result).toMatchObject({
    rangeCoverage: "OBSERVED_RANGE_COMPLETE", receiptVerification: "NETWORK_CONFIRMED",
    allocationOutcome: "MISMATCH", portfolioOutcome: "MISMATCH",
    summaryByAsset: [{ uniqueObservedInScope: "1000000000", confirmedOverlapDelta: "1000000000" }]
  });
  expect(result.reports).toContainEqual(expect.objectContaining({ status: "REJECTED", localConsistency: "LOCAL_MISMATCH" }));
  expect(result.conflicts.map(c => c.code)).toContain("DUPLICATE_OPERATION_CLAIM");
  expect(provider.seen.filter(method => method === "getTransaction")).toHaveLength(1);
});

test.each(["missing", "rejected"])("P16 scan reconstructs payments when all reports are %s", async status => {
  const { input, docs, transport } = portfolioMock();
  const documents = status === "missing" ? [] : docs.map(doc => ({ ...doc, digest: "0".repeat(64) }));
  const prepared = preparePortfolio(input.manifest, input.request, documents, input.contextOrigin);
  const provider = transport(method => {
    expect(method).not.toBe("getTransaction");
    return undefined;
  });
  const result = await auditPortfolio(prepared, "BOUNDED_SCAN", provider);

  expect(result).toMatchObject({
    rangeCoverage: "OBSERVED_RANGE_COMPLETE", receiptVerification: "NOT_RUN",
    allocationOutcome: "INCONCLUSIVE", portfolioOutcome: "INCONCLUSIVE", recommendation: "HOLD_REVIEW",
    summaryByAsset: [{ uniqueObservedInScope: "2000000000", confirmedClaimTotal: null, claimsPartial: true }]
  });
  expect(result.intents).toHaveLength(2);
  for (const row of result.intents) {
    expect(row).toMatchObject({ reportedUnits: null, reconstructed: { receivedUnits: "1000000000" } });
  }
  const codes = result.conflicts.map(c => c.code);
  expect(codes.filter(code => code === "MISSING_REPORT")).toHaveLength(2);
  expect(codes).not.toContain("OMITTED_OPERATION");
  expect(provider.seen).toContain("getLedgers");
  expect(provider.seen).toContain("getTransactions");
  expect(provider.seen).not.toContain("getTransaction");
});

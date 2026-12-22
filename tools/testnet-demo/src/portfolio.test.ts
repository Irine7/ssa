import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { sealAuditEvidence, type AuditEvidence, type AuditRequest } from "@ssa/contracts/audit";
import { canonicalDigest, type EvidencePayload } from "@ssa/contracts/evidence";
import type { Manifest } from "@ssa/contracts/portfolio";
import { circleTestnetUsdc } from "@ssa/contracts/v1";
import { comparePortfolio } from "./portfolio-comparison.ts";
import { inspectRoutes, preparePortfolio } from "./portfolio-input.ts";

const read = (file: string) => JSON.parse(readFileSync(new URL("../../../fixtures/recorded/ledger-audit/" + file + ".json", import.meta.url), "utf8"));
const source: AuditEvidence = read("early-evidence");
const { requestDigest: _requestDigest, type: _type, requestId, network, schemaVersion, scopeVersion,
  fromLedger, toLedger, cutoffTime, ...a }: AuditRequest = read("early-request");
const b = { ...a, intentId: "12345678-4321-4321-8765-123456789012", externalId: "B" };
const distinct = { ...b, destination: source.evidence.operations[0]!.source };
const version = { network, schemaVersion, scopeVersion, rulesVersion: a.rulesVersion };
const manifestBody = { ...version, type: "merchant-manifest", merchantNamespace: "demo", manifestId: requestId,
  createdAt: a.createdAt, completenessDeclared: true } as const;
function inputs(intents: Manifest["intents"] = [a,b]) {
  const body = { ...manifestBody, intents };
  const manifest = { ...body, digest: canonicalDigest(body) };
  const req = { ...version, type: "portfolio-audit-request", requestId, fromLedger, toLedger, cutoffTime, manifestDigest: manifest.digest };
  return { manifest, request: { ...req, requestDigest: canonicalDigest(req) } };
}
function seal(doc: EvidencePayload) {
  const { digest: _, ...wrapper } = source;
  return sealAuditEvidence({ ...wrapper, evidence: { ...doc, digest: canonicalDigest(doc) } });
}
function synthetic(item: typeof a, values = ["1000000000"], ledger = 6318759) {
  const { digest: _, ...doc } = structuredClone(source.evidence);
  doc.mode = "SYNTHETIC";
  Object.assign(doc.order, { id: item.intentId, externalId: item.externalId, destination: item.destination, asset: item.asset, memo: item.memo });
  const first = doc.operations[0]!;
  const txHash = "1".repeat(64);
  doc.operations = values.map((units,opIndex) => ({ ...first, txHash, ledger, opIndex, units,
    memo: { type: "text", value: item.memo }, destination: item.destination, asset: item.asset,
    source: item.destination === first.source ? a.destination : first.source }));
  doc.transactions = [{ ...doc.transactions.find(t => t.txHash === first.txHash)!, ledger, txHash,
    envelopeXdr: null, verification: "SYNTHETIC" }];
  if (values.length === 1 && values[0] === "600000000") {
    doc.exceptions = [{ id: requestId, code: "SHORT_PAYMENT", status: "OPEN", version: 1,
      openedAt: doc.asOf, resolvedAt: null, operation: null }];
    Object.assign(doc.result, { received: "60.0000000", outstanding: "40.0000000", amountState: "PARTIAL",
      reviewRequired: true, openReasons: ["SHORT_PAYMENT"], readyForReviewFreeFulfillment: false });
  }
  return seal(doc);
}
const A = synthetic(a);
const B = synthetic(b);
function offline(docs: unknown[], intents = [a,b], trusted = false) {
  const { manifest, request } = inputs(intents);
  return comparePortfolio(preparePortfolio(manifest, request, docs, trusted ? "VERIFIER_SUPPLIED" : "UNAUTHENTICATED"));
}
const codes = (result: ReturnType<typeof offline>) => result.conflicts.map(c => c.code);

test("P02 offline overlap is a claim, even with verifier-supplied routes", () => {
  const result = offline([A,B]);
  expect(codes(result)).toEqual(["AMBIGUOUS_REFERENCE","CLAIMED_OVERLAP"]);
  expect(result).toMatchObject({ portfolioOutcome: "INCONCLUSIVE", contextOutcome: "MISMATCH",
    allocationOutcome: "INCONCLUSIVE", recommendation: "HOLD_REVIEW", rangeCoverage: "NOT_RUN",
    summaryByAsset: [{ declaredExpected: "2000000000", reportedClaimTotal: "2000000000", uniqueClaimedUnits: "1000000000",
      claimedOverlapDelta: "1000000000", confirmedOverlapDelta: null, confirmedClaimTotal: null, uniqueObservedInScope: null }] });
  expect(offline([A,B], [a,b], true).portfolioOutcome).toBe("MISMATCH");
});
test("P04/P21 replay and file ordering never multiply edges", () => {
  const result = offline([B,A,A]);
  expect(result).toEqual(offline([A,A,B]));
  expect(result.summaryByAsset).toEqual(offline([A,B]).summaryByAsset);
  expect(codes(result)).toContain("SAME_REPORT_REPLAY");
});
test("P05 two valid revisions have candidate edges only", () => {
  const partial = synthetic(a,["600000000"]);
  const result = offline([A,partial,B]);
  expect(result).toEqual(offline([B,partial,A]));
  expect(codes(result)).toContain("REVISION_CONFLICT");
  expect(result.summaryByAsset[0]).toMatchObject({ reportedClaimTotal: "1000000000", claimsPartial: true });
  expect(result.intents[0]!.claims).toHaveLength(2);
  expect(result.intents[0]!.reportedUnits).toBeNull();
});
test("P06 earlier snapshot never competes with current revision", () => {
  const { manifest, request } = inputs();
  const late: AuditRequest = read("late-request");
  const { requestDigest: _, ...body } = request;
  const updated = { ...body, toLedger: late.toLedger, cutoffTime: late.cutoffTime };
  const result = comparePortfolio(preparePortfolio(manifest, { ...updated, requestDigest: canonicalDigest(updated) },
    [source,read("complete-evidence")]));
  expect(codes(result)).toContain("STALE_SNAPSHOT");
  expect(codes(result)).not.toContain("REVISION_CONFLICT");
  expect(result.intents[0]!.reportedUnits).toBe("1200000000");
});
test("P09/P16/P17 rejected and missing reports never count", () => {
  const { digest: _, ...bad } = A.evidence;
  const tampered = seal({ ...bad, result: { ...bad.result, received: "1.0000000" } });
  const orphan = synthetic({ ...a, intentId: requestId });
  const wrong = { ...A, evidence: { ...A.evidence, networkId: "mainnet" } };
  const result = offline([tampered,orphan,wrong]);
  expect(codes(result)).toEqual(expect.arrayContaining(["LOCAL_MISMATCH","ORPHAN_REPORT","NETWORK_MISMATCH","MISSING_REPORT"]));
  expect(result.summaryByAsset[0]!.reportedClaimTotal).toBe("0");
  expect(offline([source.evidence]).reports[0]).toMatchObject({ localConsistency: "LOCAL_MATCH", status: "REJECTED" });
});
test("P10 split payments in one transaction keep original indices", () => {
  const result = offline([synthetic(a,["600000000","400000000"])], [a,distinct]);
  expect(result.intents[0]!.claims.map(c => c.opIndex)).toEqual([0,1]);
  expect(result.summaryByAsset[0]).toMatchObject({ uniqueClaimedUnits: "1000000000", claimedOverlapDelta: "0" });
  expect(result.portfolioOutcome).toBe("INCONCLUSIVE");
});
test("P10/P16 one envelope pays two destinations and a third report is absent", () => {
  const other = { ...b, destination: "GDRMRC2ZHPUEAU2442LFMFTO43J3FZOFBMZ3PEUCIG6QWCSDT2EZ7MBV" };
  const third = { ...b, intentId: requestId, memo: "c".repeat(24) };
  const { digest: _, ...payload } = synthetic(other).evidence;
  payload.operations[0]!.opIndex = 1;
  const result = offline([A,seal(payload)], [a,other,third]);
  expect(codes(result)).toEqual(["MISSING_REPORT"]);
  expect(result.conflicts[0]!.intentIds).toEqual([requestId]);
  expect(result.summaryByAsset[0]).toMatchObject({ uniqueClaimedUnits: "2000000000", claimedOverlapDelta: "0", claimsPartial: true });
});

test("P11/P12 different issuers separate routes and totals", () => {
  for (const asset of [{ code: "SSAUSD", issuer: "GAM6OZWVGFWVZZIQVH4NDSSDRWPQH6UGYJRC43IUQL5FQQRRWBWJMJHF" } as const, circleTestnetUsdc]) {
    const other = { ...b, asset };
    const result = offline([source, synthetic(other)], [a,other]);
    expect(result.summaryByAsset).toHaveLength(2);
    expect(result.summaryByAsset.map(s => s.uniqueClaimedUnits)).toEqual(["1000000000","1000000000"]);
    expect(result.conflicts).toEqual([]);
    expect(result.summaryByAsset.map(s => s.declaredExpected)).toEqual(["1000000000","1000000000"]);
    expect(codes(result)).not.toContain("AMBIGUOUS_REFERENCE");
    expect(codes(offline([B],[a,other]))).toContain("INTENT_MISMATCH");
  }
});
test("P13 one identity with conflicting ledgers cannot supply an amount", () => {
  const result = offline([A,synthetic(b,undefined,6318760)]);
  const differentAmount = offline([A,synthetic(b,["600000000"])]);
  expect(codes(differentAmount)).toContain("FIELD_CONFLICT");
  expect(differentAmount.summaryByAsset[0]!.uniqueClaimedUnits).toBe("0");
  expect(codes(result)).toContain("FIELD_CONFLICT");
  expect(result.summaryByAsset[0]).toMatchObject({ uniqueClaimedUnits: "0", claimsPartial: true });
});
test("P17/P19/P20 invalid manifest, anchors, routes and limits fail closed", () => {
  const { manifest, request } = inputs();
  expect(() => inspectRoutes(inputs([a,a]).manifest)).toThrow("INVALID_MANIFEST");
  expect(() => inspectRoutes({ ...manifest, digest: "0".repeat(64) })).toThrow("DIGEST_MISMATCH");
  expect(() => inspectRoutes({ ...manifest, merchantNamespace: "<script>" })).toThrow("INVALID_MANIFEST");
  expect(() => inspectRoutes({ ...manifest, intents: [{ ...a, destination: "M123" },b] })).toThrow("UNSUPPORTED_ROUTE");
  expect(() => inspectRoutes({ ...manifest, intents: [{ ...a, memoType: "id" },b] })).toThrow("UNSUPPORTED_ROUTE");
  expect(() => preparePortfolio(manifest, { ...request, network: "mainnet" }, [])).toThrow("NETWORK_MISMATCH");
  expect(() => preparePortfolio(manifest, request, Array(16).fill(A))).toThrow("LIMIT_REACHED");
  const { digest: _, ...wrapper } = A;
  expect(codes(offline([sealAuditEvidence({ ...wrapper, toLedger: { ...toLedger, hash: "0".repeat(64) } })]))).toContain("OUTSIDE_SCOPE");
});

test("P20 CLI enforces byte limits, duplicate keys and inspection without a provider", () => {
  const dir = mkdtempSync(join(tmpdir(),"ssa-portfolio-"));
  const file = join(dir,"manifest.json");
  const cli = fileURLToPath(new URL("./portfolio.ts",import.meta.url));
  function run(raw: string, exit: number) {
    writeFileSync(file,raw);
    const child = spawnSync(process.execPath,[cli,"--manifest",file,"--inspect","--json"],{ encoding: "utf8" });
    expect(child.status).toBe(exit);
    expect(child.stderr).toBe("");
    return JSON.parse(child.stdout);
  }
  try {
    expect(run('{"a":1,"a":2}',3).reasons).toEqual(["DUPLICATE_JSON_KEYS"]);
    expect(run(" ".repeat(2*1024*1024+1),3).reasons).toEqual(["LIMIT_REACHED"]);
    expect(run(JSON.stringify(inputs().manifest),1).conflicts[0].code).toBe("AMBIGUOUS_REFERENCE");
    expect(run(JSON.stringify(inputs([a,distinct]).manifest),0).conflicts).toEqual([]);
  } finally { rmSync(dir,{ recursive: true, force: true }); }
});

test("scan CLI attempts RPC with missing and unreadable reports, but still enforces limits", () => {
  const dir = mkdtempSync(join(tmpdir(), "ssa-portfolio-"));
  const manifestPath = join(dir, "manifest.json");
  const requestPath = join(dir, "request.json");
  const brokenPath = join(dir, "broken.json");
  const cli = fileURLToPath(new URL("./portfolio.ts", import.meta.url));
  const { manifest, request } = inputs([a, distinct]);
  const mock = "data:text/javascript," + encodeURIComponent("globalThis.fetch = async () => new Response(null, { status: 503 })");
  function run(...args: string[]) {
    const child = spawnSync(process.execPath, ["--import", mock, cli, "--manifest", manifestPath,
      "--request", requestPath, "--mode", "scan", "--json", ...args], { encoding: "utf8" });
    expect(child.status).toBe(3);
    expect(child.stderr).toBe("");
    return JSON.parse(child.stdout);
  }
  try {
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(requestPath, JSON.stringify(request));
    expect(run()).toMatchObject({ mode: "BOUNDED_SCAN", rangeCoverage: "INCOMPLETE", reports: [],
      reasons: expect.arrayContaining(["PROVIDER_UNAVAILABLE"]) });
    for (const raw of ["{", '{"a":1,"a":2}', Buffer.from([0xff])]) {
      writeFileSync(brokenPath, raw);
      expect(run("--evidence", brokenPath, "--evidence", join(dir, "missing.json"))).toMatchObject({
        rangeCoverage: "INCOMPLETE", reasons: expect.arrayContaining(["PROVIDER_UNAVAILABLE"]),
        reports: [
          { status: "REJECTED", localConsistency: "LOCAL_MISMATCH" },
          { status: "REJECTED", localConsistency: "LOCAL_MISMATCH" }
        ]
      });
    }
    writeFileSync(brokenPath, " ".repeat(2 * 1024 * 1024 + 1));
    expect(run("--evidence", brokenPath)).toMatchObject({ rangeCoverage: "NOT_RUN", reasons: ["LIMIT_REACHED"] });
    writeFileSync(requestPath, JSON.stringify({ ...request, requestDigest: "0".repeat(64) }));
    expect(run()).toMatchObject({ rangeCoverage: "NOT_RUN", reasons: ["DIGEST_MISMATCH"] });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 10_000);

test("P02/P21 shipped examples reproduce their offline results byte for byte after JCS", () => {
  for (const kind of ["synthetic","recorded"]) {
    const load = (name: string) => JSON.parse(readFileSync(new URL(
      "../../../fixtures/" + kind + "/portfolio/" + name + ".json",import.meta.url),"utf8"));
    const result = comparePortfolio(preparePortfolio(load("manifest"),load("request"),[load("b"),load("a")],"VERIFIER_SUPPLIED"));
    expect(result).toEqual(load(kind === "synthetic" ? "result" : "offline-result"));
    expect(result.summaryByAsset[0]!.confirmedClaimTotal).toBeNull();
    if (kind === "recorded") {
      const { digest, ...body } = load("overlap-result");
      expect(canonicalDigest(body)).toBe(digest);
      expect(body.reports).toEqual(result.reports);
      expect(body.requestDigest).toBe(result.requestDigest);
      expect(body.summaryByAsset[0].confirmedOverlapDelta).toBe("600000000");
    }
  }
});

import training from "../../../../fixtures/recorded/portfolio/manifest.json";
import separate from "../../../../fixtures/recorded/portfolio/split-manifest.json";
import simulated from "../../../../fixtures/synthetic/portfolio/manifest.json";
import { merchantManifest, portfolioResult } from "@ssa/contracts/portfolio";
import { canonicalDigest } from "@ssa/contracts/evidence";
import overlap from "../../../../fixtures/recorded/portfolio/overlap-result.json";
import split from "../../../../fixtures/recorded/portfolio/split-result.json";
import offline from "../../../../fixtures/recorded/portfolio/offline-result.json";
import receipts from "../../../../fixtures/recorded/portfolio/receipts-result.json";
import outage from "../../../../fixtures/recorded/portfolio/unavailable-result.json";
import synthetic from "../../../../fixtures/synthetic/portfolio/result.json";
import { PortfolioDesk } from "../../src/ui/portfolio-desk.tsx";
import { auditEvidence, auditRequest, auditResult } from "@ssa/contracts/audit-schema";
import { sealAuditResult } from "@ssa/contracts/audit";
import { id } from "@ssa/contracts/v1";
import recorded from "../../../../fixtures/recorded/ledger-audit/recorded-results.json";
import earlyRequest from "../../../../fixtures/recorded/ledger-audit/early-request.json";
import lateRequest from "../../../../fixtures/recorded/ledger-audit/late-request.json";
import earlyEvidence from "../../../../fixtures/recorded/ledger-audit/early-evidence.json";
import completeEvidence from "../../../../fixtures/recorded/ledger-audit/complete-evidence.json";
import omittedEvidence from "../../../../fixtures/recorded/ledger-audit/omitted-evidence.json";
import { VerificationDesk } from "../../src/ui/verification-desk.tsx";
import { Workspace } from "../../src/ui/workspace.tsx";

const cases = {
  omitted: { evidence: omittedEvidence, result: recorded.results["l02-omitted"], request: lateRequest },
  complete: { evidence: completeEvidence, result: recorded.results.complete, request: lateRequest },
  earlier: { evidence: earlyEvidence, result: recorded.results["l03-stale"], request: lateRequest },
  exact: { evidence: earlyEvidence, result: recorded.results["l01-exact"], request: earlyRequest },
  unavailable: { evidence: omittedEvidence, result: recorded.results["l02-omitted"], request: lateRequest }
};

export default async function Page({ searchParams }: {
  searchParams: Promise<{ case?: string; mode?: string; run?: string; order?: string }>;
}) {
  const params = await searchParams;
  if (params.mode === "portfolio") {
    if (params.case === "import") {
      return <Workspace view={{ page: "verify", localOnly: true, desk: <PortfolioDesk key="import" selected="import" /> }} />;
    }
    const examples = { overlap, split, offline, receipts, outage, synthetic };
    const selected = params.case && Object.hasOwn(examples, params.case) ? params.case as keyof typeof examples : "overlap";
    const result = portfolioResult.parse(examples[selected]);
    const { digest, ...body } = result;
    if (canonicalDigest(body) !== digest) throw new Error("INVALID_PORTFOLIO_EXAMPLE");
    const manifest = merchantManifest.parse(selected === "synthetic" ? simulated :
      selected === "split" || selected === "outage" ? separate : training);
    const { digest: manifestDigest, ...terms } = manifest;
    if (canonicalDigest(terms) !== manifestDigest || result.manifestDigest !== manifestDigest) throw new Error("INVALID_MANIFEST");
    return <Workspace view={{ page: "verify", desk: <PortfolioDesk key={selected}
      selected={selected} result={result} manifest={manifest} /> }} />;
  }
  const selected = typeof params.case === "string" && Object.hasOwn(cases, params.case)
    ? params.case as keyof typeof cases : "omitted";
  const mode = params.mode === "live" ? "live" : "recorded";
  const run = id.safeParse(params.run).data;
  const order = id.safeParse(params.order).data;
  const example = cases[selected];
  const request = auditRequest.parse(example.request);
  const evidence = auditEvidence.parse(example.evidence);
  const recordedResult = auditResult.parse(example.result);
  const { digest: _digest, ...payload } = recordedResult;
  const result = selected !== "unavailable" ? recordedResult : sealAuditResult({
    ...payload, mode: "SYNTHETIC", rangeCoverage: "INCOMPLETE", receiptVerification: "NETWORK_UNAVAILABLE",
    auditOutcome: "INCONCLUSIVE", reasons: ["PROVIDER_UNAVAILABLE", "RECEIPTS_UNAVAILABLE"],
    progress: { ledgers: 0, expectedTransactions: 0, observedTransactions: 0, pages: 0, requests: 0, bytes: 0 },
    observedAmounts: { ...payload.observedAmounts, receivedUnits: "0", outstandingUnits: payload.observedAmounts.expectedUnits,
      excessUnits: "0", onTimeUnits: "0", amountState: "UNPAID", lateReceipt: false },
    differences: { missingOperations: [], unexpectedOperations: [], differingFields: [], newOperations: [],
      unhandledRelevantOperations: [], excludedOperations: [] },
    timings: { ...payload.timings, scanMs: 0, receiptMs: 0 }
  });
  return <Workspace view={{ page: "verify", run, desk: <VerificationDesk key={mode + selected}
    mode={mode} selected={selected} files={{ request, evidence, result }}
    returnOrder={run && order ? { run, order } : undefined} /> }} />;
}

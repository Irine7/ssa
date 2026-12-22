import { auditResult } from "@ssa/contracts/audit-schema";
import { canonicalJson } from "@ssa/contracts/canonical-json";
import type { Evidence } from "@ssa/contracts/evidence-schema";
import { portfolioResult, type Finding, type PortfolioResult } from "@ssa/contracts/portfolio";
import { assessAmounts, parseAmount } from "@ssa/domain";
import { auditDigest } from "./audit-digest.ts";
import { auditIntent, seconds } from "./audit-input.ts";
import { assetKey, compareText, finding, operationKey, type PortfolioInput } from "./portfolio-input.ts";

type Op = Evidence["operations"][number];
type Asset = Evidence["order"]["asset"];
type Edge = { op: Op; intentId: string; digest: string };
export type Observed = { txHash: string; opIndex: number; closedAt: string; units: string; asset: Asset; candidates: string[] };
export type NetworkFacts = Pick<PortfolioResult, "mode" | "source" | "verifiedAt" | "rangeCoverage" |
  "progress" | "receiptVerification" | "reasons"> & {
  confirmed: Set<string>; observed: Observed[]; conflicts: Finding[];
};

const offline: NetworkFacts = { mode: "OFFLINE", source: "FILES", verifiedAt: null, rangeCoverage: "NOT_RUN",
  progress: null, receiptVerification: "NOT_RUN", reasons: [], confirmed: new Set(), observed: [], conflicts: [] };

function totals(asset: Asset) {
  return { asset, expected: 0n, claimed: 0n, unique: 0n, confirmed: 0n, confirmedUnique: 0n,
    contested: new Map<string,bigint>(), assigned: 0n, unassigned: 0n, ambiguous: 0n, partial: false };
}

export function comparePortfolio(input: PortfolioInput, facts: NetworkFacts = offline): PortfolioResult {
  const { manifest, request, contextOrigin, historyWindowDigest, reports } = input;
  const { confirmed, observed, conflicts: networkIssues, ...network } = facts;
  const conflicts = [...input.conflicts, ...networkIssues];
  const complete = network.mode === "BOUNDED_SCAN" && network.rangeCoverage === "OBSERVED_RANGE_COMPLETE";
  const assets = new Map<string, ReturnType<typeof totals>>();
  const claims = new Map<string, Edge[]>();
  const disputed = new Set<string>();
  const observedByKey = new Map(observed.map(op => [operationKey(op), op]));
  const intents: PortfolioResult["intents"] = input.requests.map(r => {
    const { intentId, externalId, asset } = r;
    const record = input.eligible.get(intentId);
    const sum = assets.get(assetKey(asset)) ?? totals(asset);
    assets.set(assetKey(asset), sum);
    const expectedUnits = parseAmount(r.expected);
    sum.expected += expectedUnits;
    if (!record) sum.partial = true;
    const candidates = input.groups.get(intentId) ?? [];
    const edges = candidates.flatMap(({ evidence, digest }) =>
      evidence.operations.filter(op => op.allocated).map(op => ({ intentId, digest, op })));
    let reported = 0n;
    if (record) {
      for (const edge of edges) {
        const key = operationKey(edge.op);
        const group = claims.get(key) ?? [];
        group.push(edge);
        claims.set(key, group);
        reported += BigInt(edge.op.units);
      }
      for (const op of record.evidence.operations) {
        if (op.disposition === "WRONG_ISSUER" || op.disposition === "WRONG_ASSET" || op.disposition === "UNSUPPORTED") {
          conflicts.push(finding(op.disposition === "UNSUPPORTED" ? "UNSUPPORTED_ROUTE" : op.disposition, [intentId], "CLAIMED"));
        }
      }
    }
    const refs = edges.map(({ op, digest }) => ({ txHash: op.txHash, opIndex: op.opIndex, units: op.units, digest,
      confirmed: !record || network.mode === "OFFLINE" ? null : confirmed.has(digest + ":" + op.txHash) }))
      .sort((a,b) => compareText(operationKey(a),operationKey(b)) || compareText(a.digest,b.digest));
    return { intentId, externalId, asset, expectedUnits: String(expectedUnits), claims: refs,
      reportedUnits: record ? String(reported) : null, reconstructed: null };
  });

  for (const [key, edges] of claims) {
    const first = edges[0]!.op;
    const ids = edges.map(e => e.intentId);
    if (edges.some(e => canonicalJson(e.op) !== canonicalJson(first))) {
      conflicts.push({ ...finding("FIELD_CONFLICT", ids, "CLAIMED"), operation: { txHash: first.txHash, opIndex: first.opIndex } });
      for (const e of edges) {
        assets.get(assetKey(e.op.asset))!.partial = true;
        disputed.add(e.intentId);
      }
      continue;
    }
    const asset = input.requests.find(r => r.intentId === ids[0])!.asset;
    const op = { ...first, asset };
    const sum = assets.get(assetKey(asset))!;
    const amount = BigInt(op.units);
    sum.claimed += amount * BigInt(edges.length);
    sum.unique += amount;
    const verified = edges.filter(e => confirmed.has(e.digest + ":" + op.txHash));
    if (verified.length) {
      sum.confirmed += amount * BigInt(verified.length);
      sum.confirmedUnique += amount;
    }
    if (edges.length > 1) {
      ids.forEach(id => disputed.add(id));
      conflicts.push(finding("CLAIMED_OVERLAP", ids, "CLAIMED", op));
      if (verified.length > 1) {
        sum.contested.set(key, amount);
        conflicts.push(finding("DUPLICATE_OPERATION_CLAIM", verified.map(e => e.intentId), "NETWORK_CONFIRMED", op));
      }
    }
    if (complete && !observedByKey.has(key)) conflicts.push(finding("UNEXPECTED_OPERATION", ids, "NETWORK_CONFIRMED", op));
    else if (!complete && verified.length !== edges.length && network.mode !== "OFFLINE") {
      conflicts.push(finding("UNVERIFIED_CLAIM", ids, "CLAIMED", op));
    }
  }

  for (const op of observed) {
    const key = operationKey(op);
    const sum = assets.get(assetKey(op.asset))!;
    const units = BigInt(op.units);
    if (!op.candidates.length) {
      sum.unassigned += units;
      conflicts.push(finding("UNASSIGNED_INFLOW", [], "NETWORK_CONFIRMED", op));
    } else if (op.candidates.length > 1) {
      sum.ambiguous += units;
      sum.contested.set(key, units);
      op.candidates.forEach(id => disputed.add(id));
    } else {
      sum.assigned += units;
      const id = op.candidates[0]!;
      if (input.eligible.has(id) && !claims.get(key)?.some(e => e.intentId === id)) {
        conflicts.push(finding("OMITTED_OPERATION", [id], "NETWORK_CONFIRMED", op));
      }
    }
  }
  if (complete) for (const [i, row] of intents.entries()) {
    if (disputed.has(row.intentId)) continue;
    const r = input.requests[i]!;
    const intent = auditIntent(r);
    let received = 0n;
    let onTime = 0n;
    for (const op of observed) if (op.candidates.length === 1 && op.candidates[0] === row.intentId) {
      received += BigInt(op.units);
      if (op.closedAt <= r.dueAt) onTime += BigInt(op.units);
    }
    const a = assessAmounts(intent, received, onTime, { asOf: seconds(r.cutoffTime), coverage: "READY" });
    row.reconstructed = { expectedUnits: row.expectedUnits, receivedUnits: String(received), onTimeUnits: String(onTime),
      outstandingUnits: String(a.outstandingUnits), excessUnits: String(a.excessUnits),
      lateReceipt: a.lateReceipt, amountState: auditResult.shape.observedAmounts.shape.amountState.parse(a.amountState) };
  }
  const summaryByAsset = [...assets].sort(([a],[b]) => compareText(a,b)).map(([,s]) => {
    const known = network.receiptVerification === "NETWORK_CONFIRMED" || s.confirmed > 0n;
    return { asset: s.asset, declaredExpected: String(s.expected), reportedClaimTotal: String(s.claimed),
      uniqueClaimedUnits: String(s.unique), claimedOverlapDelta: String(s.claimed - s.unique), claimsPartial: s.partial,
      confirmedClaimTotal: known ? String(s.confirmed) : null, uniqueConfirmedClaimed: known ? String(s.confirmedUnique) : null,
      confirmedOverlapDelta: known ? String(s.confirmed - s.confirmedUnique) : null,
      knownContested: known || complete ? String([...s.contested.values()].reduce((a,b) => a+b,0n)) : null,
      confirmedPartial: !known || s.partial || s.claimed !== s.confirmed,
      uniqueObservedInScope: complete ? String(s.assigned + s.unassigned + s.ambiguous) : null,
      observedAssigned: complete ? String(s.assigned) : null, observedUnassigned: complete ? String(s.unassigned) : null,
      observedContested: complete ? String(s.ambiguous) : null };
  });
  const trusted = contextOrigin === "VERIFIER_SUPPLIED";
  const contextConflict = conflicts.some(f => f.code === "AMBIGUOUS_REFERENCE" || f.code === "INTENT_MISMATCH");
  const mismatch = conflicts.some(f => f.certainty === "NETWORK_CONFIRMED" &&
    ["DUPLICATE_OPERATION_CLAIM", "OMITTED_OPERATION", "UNEXPECTED_OPERATION", "RECEIPT_MISMATCH", "FIELD_CONFLICT"].includes(f.code));
  const clear = complete && trusted && manifest.completenessDeclared && network.receiptVerification === "NETWORK_CONFIRMED" &&
    !network.reasons.length && conflicts.every(f => f.code === "SAME_REPORT_REPLAY" || f.code === "STALE_SNAPSHOT") &&
    summaryByAsset.every(s => !s.confirmedPartial);
  const exact = clear && intents.every(r => r.reconstructed?.amountState === "EXACT" && !r.reconstructed.lateReceipt &&
    !input.eligible.get(r.intentId)?.evidence.result.reviewRequired);
  const body: Omit<PortfolioResult,"digest"> = {
    ...request, type: "portfolio-audit-result", historyWindowDigest, ...network, contextOrigin,
    ...(input.signatures && { signatures: input.signatures }),
    merchantNamespace: manifest.merchantNamespace, completenessDeclared: manifest.completenessDeclared,
    contextOutcome: contextConflict ? "MISMATCH" : trusted ? "MATCH" : "INCONCLUSIVE",
    allocationOutcome: mismatch ? "MISMATCH" : clear ? "MATCH" : "INCONCLUSIVE",
    portfolioOutcome: mismatch || trusted && contextConflict ? "MISMATCH" : clear ? "MATCH" : "INCONCLUSIVE",
    recommendation: exact ? "MERCHANT_POLICY_APPLIES" : "HOLD_REVIEW",
    reports: reports.toSorted((a, b) => compareText(canonicalJson(a), canonicalJson(b))),
    intents, summaryByAsset, conflicts: conflicts.sort((a,b) => compareText(a.code,b.code) ||
      compareText(canonicalJson(a),canonicalJson(b)))
  };
  return portfolioResult.parse({ ...body, digest: auditDigest(body) });
}

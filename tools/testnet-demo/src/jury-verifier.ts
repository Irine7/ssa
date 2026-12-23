import { canonicalJson } from "@ssa/contracts/canonical-json";
import { type AuditCapture } from "@ssa/stellar/ledger-audit";
import { reconcileWindow, reviewStatement, type StatementEntry } from "@ssa/domain";
import { replayCapturedRpc } from "./recorded-rpc.ts";
import { auditMixedSettlement, type MixedRequest } from "./mixed-audit-engine.ts";
const archiveFormat = "ssa-full-orbit-evidence/v2";
type MixedResult = Awaited<ReturnType<typeof auditMixedSettlement>>;
type Case = { request: MixedRequest; rpc: AuditCapture[] };
export type Bundle = { format: typeof archiveFormat; capturedAt: string; report: StatementEntry[]; early: Case; late: Case;
  paired: Case & { hash: string } };
async function replayMixed(input: Case, report: StatementEntry[], online: boolean): Promise<MixedResult> {
  if (online) return auditMixedSettlement(input.request, report);
  const replay = replayCapturedRpc(input.rpc);
  const result = await auditMixedSettlement(input.request, report, { transport: replay.transport });
  replay.ensureComplete();
  return result;
}

export async function verifyJuryEvidence(bundle: Bundle, online = false) {
  if (bundle.format !== archiveFormat || "w" in bundle || !bundle.paired ||
      bundle.paired.request.terms.orderId !== "SALE-2042" || bundle.paired.request.terms.expectedUnits !== "200000000" ||
      bundle.late.request.terms.orderId !== "SALE-1042" || bundle.late.request.terms.expectedUnits !== "1000000000" || !Number.isFinite(Date.parse(bundle.capturedAt)) ||
      canonicalJson(bundle.early.request.terms) !== canonicalJson(bundle.late.request.terms) ||
      canonicalJson(bundle.early.request.fromLedger) !== canonicalJson(bundle.late.request.fromLedger) ||
      bundle.early.request.toLedger.sequence >= bundle.late.request.toLedger.sequence) throw new Error("INVALID_JURY_BUNDLE");
  const early = await replayMixed(bundle.early, bundle.report, online);
  const late = await replayMixed(bundle.late, bundle.report, online);
  const [firstEntry] = bundle.report;
  if (!firstEntry) throw new Error("INVALID_JURY_BUNDLE");
  const equalTotals = reconcileWindow([firstEntry, firstEntry], late.observed, late.reason === null);
  const review = reviewStatement([firstEntry, firstEntry], late.observed, late.reason === null, bundle.late.request.terms.expectedUnits);
  const corrected = review.copy && reconcileWindow(review.copy, late.observed, late.reason === null);
  const op = { txHash: bundle.paired.hash, opIndex: 0, units: "100000000" };
  const pairReport = [op, { ...op, opIndex: 1 }];
  const paired = await replayMixed(bundle.paired, pairReport, online);
  const duplicate = reconcileWindow([op, op], paired.observed, paired.reason === null);
  const single = reconcileWindow([op], paired.observed, paired.reason === null);
  return { early, late, equalTotals, corrections: review.changes, corrected, orderDifference: review.orderDifference,
    paired, duplicate, single };
}

export function verifyDemoResults(result: Awaited<ReturnType<typeof verifyJuryEvidence>>) {
  const { early, late, paired, duplicate, single } = result;
  if (paired.outcome !== "MATCH" || paired.observed.length !== 2 ||
      paired.observed.some((row, i) => row.rail !== "classic" || row.opIndex !== i || row.units !== "100000000") ||
      duplicate.outcome !== "MISMATCH" || duplicate.differenceUnits !== "0" || single.missing[0]?.opIndex !== 1 ||
      result.corrected?.outcome !== "MATCH" || result.orderDifference !== "200000000" ||
      result.equalTotals.outcome !== "MISMATCH" || result.equalTotals.differenceUnits !== "0") {
    throw new Error("UNEXPECTED_DEMO_RESULT");
  }
  if (early.outcome !== "MATCH" || early.observedUnits !== "1000000000" || late.outcome !== "MISMATCH" ||
      late.differenceUnits !== "200000000" || late.missing.length !== 1 || late.missing[0]?.rail !== "sac" ||
      !late.observed.some(row => row.rail === "classic" && row.disposition === "ACCEPTED") ||
      !late.observed.some(row => row.rail === "sac" && row.disposition === "WRONG_REFERENCE")) {
    throw new Error("UNEXPECTED_JURY_RESULT");
  }
}

export function jurySummary(bundle: Bundle, result: Awaited<ReturnType<typeof verifyJuryEvidence>>) {
  verifyDemoResults(result);
  const view = (input: Case, audit: MixedResult) => ({ scope: input.request, observed: audit.observed, progress: audit.progress });
  return { format: bundle.format, capturedAt: bundle.capturedAt, report: bundle.report, terms: bundle.late.request.terms,
    early: view(bundle.early, result.early), late: view(bundle.late, result.late), paired: view(bundle.paired, result.paired) };
}

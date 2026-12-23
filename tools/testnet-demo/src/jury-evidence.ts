import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { auditLimits } from "@ssa/contracts/audit-schema";
import { canonicalJson } from "@ssa/contracts/canonical-json";
import { assertAuditNetwork, auditRpc, type AuditCapture } from "@ssa/stellar/ledger-audit";
import { type StatementEntry } from "@ssa/domain";
import { jurySummary, verifyDemoResults, verifyJuryEvidence, type Bundle } from "./jury-verifier.ts";
export { jurySummary, verifyJuryEvidence };
import { auditAnchor, auditMixedSettlement, mixedScope, type MixedRequest, type MixedTerms } from "./mixed-audit-engine.ts";
import { runDeliveryDrill } from "./delivery-drill.ts";

const archiveFormat = "ssa-full-orbit-evidence/v2";
const maxBytes = auditLimits.networkBytes * 3;
type Run = { terms: MixedTerms; first: { txHash: string; ledger: number }; second: { txHash: string; ledger: number };
  omitted: { txHash: string; ledger: number }; excluded: { txHash: string; ledger: number } };

async function record(runFile: string, pairFile: string, directory: string) {
  const run = JSON.parse(await readFile(runFile, "utf8")) as Run;
  const resolver = auditRpc(auditLimits);
  await assertAuditNetwork(resolver);
  const fromLedger = await auditAnchor(resolver, run.first.ledger);
  const report: StatementEntry[] = [{ txHash: run.first.txHash, opIndex: 0, units: "600000000" },
    { txHash: run.second.txHash, opIndex: 0, units: "400000000" }];
  async function captureCase(cutoff: number) {
    const request: MixedRequest = { scope: mixedScope, terms: run.terms, fromLedger, toLedger: await auditAnchor(resolver, cutoff) };
    const rpc: AuditCapture[] = [];
    const result = await auditMixedSettlement(request, report, { capture: row => rpc.push(row) });
    return { request, rpc, result };
  }
  const { result: earlyResult, ...early } = await captureCase(run.second.ledger);
  const { result: lateResult, ...late } = await captureCase(run.excluded.ledger);
  const pairedRun = JSON.parse(await readFile(pairFile, "utf8")) as {
    terms: MixedTerms; pair: { txHash: string; ledger: number }
  };
  const anchor = await auditAnchor(resolver, pairedRun.pair.ledger);
  const paired = { request: { scope: mixedScope, terms: pairedRun.terms, fromLedger: anchor, toLedger: anchor },
    hash: pairedRun.pair.txHash, rpc: [] as AuditCapture[] } satisfies Bundle["paired"];
  const pairResult = await auditMixedSettlement(paired.request, [], { capture: row => paired.rpc.push(row) });
  if (lateResult.missing[0]?.txHash !== run.omitted.txHash ||
      !lateResult.observed.some(row => row.txHash === run.excluded.txHash && row.disposition === "WRONG_REFERENCE")) {
    throw new Error("UNEXPECTED_LIVE_REFERENCES");
  }
  const capturedAt = new Date().toISOString();
  const bundle: Bundle = { format: archiveFormat, capturedAt, report, early, late, paired };
  const replayed = await verifyJuryEvidence(bundle);
  verifyDemoResults(replayed);
  for (const [live, replay] of [[earlyResult, replayed.early], [lateResult, replayed.late], [pairResult, replayed.paired]] as const) {
    if (live.reason || canonicalJson(live.observed) !== canonicalJson(replay.observed)) throw new Error("JURY_REPLAY_MISMATCH");
  }
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "ssa-full-orbit-evidence.json.gz"), gzipSync(JSON.stringify(bundle)), { flag: "wx" });
  await writeFile(join(directory, "evidence-summary.json"), JSON.stringify(jurySummary(bundle, replayed), null, 2) + "\n", { flag: "wx" });
  console.log("Verified Testnet captures", lateResult.progress, pairResult.progress);
}

export async function readJuryBundle(path: string) {
  if ((await stat(path)).size > maxBytes) throw new Error("JURY_BUNDLE_TOO_LARGE");
  const data = gunzipSync(await readFile(path), { maxOutputLength: maxBytes });
  return JSON.parse(data.toString("utf8")) as Bundle;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [mode, file, option, target] = process.argv.slice(2);
    if (mode === "--record" && file && option && target) await record(file, option, target);
    else if (mode === "--delivery" && file && !option) {
      const verified = await verifyJuryEvidence(await readJuryBundle(file));
      verifyDemoResults(verified);
      console.log(JSON.stringify(await runDeliveryDrill(verified.paired.observed), null, 2));
    }
    else if (mode === "--verify" && file && (!option || option === "--online")) {
      const result = await verifyJuryEvidence(await readJuryBundle(file), option === "--online");
      console.log(JSON.stringify(result, null, 2));
      verifyDemoResults(result);
    } else throw new Error("Usage: pnpm audit:jury --verify <bundle.json.gz> [--online] or --delivery <bundle.json.gz> or --record <mixed run.json> <paired run.json> <output>");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "JURY_EVIDENCE_CHECK_FAILED");
    process.exitCode = 1;
  }
}

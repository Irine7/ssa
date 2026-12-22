import { auditLimits } from "@ssa/contracts/audit-schema";
import { parseEvidenceJson } from "@ssa/contracts/canonical-json";
import { portfolioLimits, type PortfolioResult } from "@ssa/contracts/portfolio";
import { comparePortfolio } from "../../../tools/testnet-demo/src/portfolio-comparison.ts";
import { preparePortfolio } from "../../../tools/testnet-demo/src/portfolio-input.ts";

async function readJson(file: File) {
  const raw = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  return parseEvidenceJson(raw, 32);
}

async function readRequired(file: File, label: string) {
  try { return await readJson(file); }
  catch { throw new Error("Choose a valid " + label + " JSON file with unique keys."); }
}

export async function importPortfolioFiles(manifest: File, request: File, reports: readonly File[],
  contextOrigin: PortfolioResult["contextOrigin"]) {
  if (reports.length > portfolioLimits.reports) throw new Error("Choose up to 15 report files.");
  const files = [manifest, request, ...reports];
  if (files.some(file => file.size > auditLimits.documentBytes) ||
      files.reduce((total, file) => total + file.size, 0) > portfolioLimits.bytes) {
    throw new Error("Choose files up to 2 MiB each and 16 MiB in total.");
  }
  const manifestInput = await readRequired(manifest, "merchant manifest");
  const requestInput = await readRequired(request, "portfolio audit request");
  const documents: unknown[] = [];
  for (const report of reports) {
    try { documents.push(await readJson(report)); }
    catch { documents.push(null); }
  }
  try {
    const input = preparePortfolio(manifestInput, requestInput, documents, contextOrigin);
    return {
      manifest: input.manifest,
      result: comparePortfolio(input),
      files: input.reports.map((report, index) => ({ name: reports[index]!.name, status: report.status }))
    };
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "DIGEST_MISMATCH") throw new Error("File digests disagree. Check the manifest and its audit request.");
    if (code === "SCOPE_INCOMPLETE" || code === "INVALID_WINDOW") throw new Error("Check the ledger range and cutoff in the request.");
    if (code === "NETWORK_MISMATCH") throw new Error("Choose a manifest and request for Stellar Testnet.");
    throw new Error("The files do not meet the Portfolio Audit v1 format or limits.");
  }
}

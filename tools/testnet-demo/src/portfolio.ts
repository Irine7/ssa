import { parseArgs } from "node:util";
import { portfolioLimits, type PortfolioResult } from "@ssa/contracts/portfolio";
import { formatAmount } from "@ssa/domain";
import { boundedText, document } from "./audit-document.ts";
import { comparePortfolio } from "./portfolio-comparison.ts";
import { auditPortfolio } from "./portfolio-network.ts";
import { inspectRoutes, preparePortfolio } from "./portfolio-input.ts";
import { verifyPortfolioContext, type PortfolioSignatures } from "./portfolio-signature.ts";

const usage = "pnpm audit:portfolio --manifest FILE (--inspect | --request FILE [--evidence FILE ...]) [--mode offline|receipts|scan] [--trusted-context] [--json]\n" +
  "Supply at least one evidence file for offline and receipts modes.\n" +
  "Signed context uses --manifest-signature FILE --manifest-key FILE --request-signature FILE --request-key FILE [--require-signed].";
const json = process.argv.includes("--json");

async function scanEvidence(path: string, budget: { remaining: number }): Promise<unknown> {
  try {
    return await document(path, budget);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    if (error instanceof Error) {
      const { code } = error as NodeJS.ErrnoException;
      if (error.message === "DUPLICATE_JSON_KEYS" ||
          ["ERR_ENCODING_INVALID_ENCODED_DATA", "ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(code ?? "")) return null;
    }
    throw error;
  }
}

function print(result: PortfolioResult) {
  if (json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(result.mode, result.source, result.portfolioOutcome, result.recommendation);
    console.log("Context", result.contextOrigin, result.contextOutcome, "Allocation", result.allocationOutcome);
    if (result.signatures) console.log("Context signatures", result.signatures.manifest, result.signatures.request);
    console.log("Receipts", result.receiptVerification, "Range", result.rangeCoverage, result.cutoffTime);
    if (result.progress?.providerRange) console.log("Last observed provider range",
      result.progress.providerRange.oldestLedger, result.progress.providerRange.latestLedger);
    for (const row of result.summaryByAsset) {
      console.log(row.asset.code, row.asset.issuer, row.claimsPartial ? "Partial claims" : "Claims",
        formatAmount(BigInt(row.reportedClaimTotal)), "Unique claimed", formatAmount(BigInt(row.uniqueClaimedUnits)),
        "Claimed overlap", formatAmount(BigInt(row.claimedOverlapDelta)));
      console.log("Confirmed overlap", row.confirmedOverlapDelta === null ? "Not verified" : formatAmount(BigInt(row.confirmedOverlapDelta)));
    }
    for (const issue of result.conflicts) console.log(issue.code, issue.certainty, ...issue.intentIds,
      issue.operation ? issue.operation.txHash + ":" + issue.operation.opIndex : "");
    for (const reason of result.reasons) console.log(reason);
  }
  process.exitCode = result.portfolioOutcome === "MATCH" ? 0 : result.portfolioOutcome === "MISMATCH" ? 1 : 3;
}

function signatureFailure(signatures: PortfolioSignatures) {
  const failure = { portfolioOutcome: "INCONCLUSIVE", contextOutcome: "INCONCLUSIVE", rangeCoverage: "NOT_RUN",
    reasons: ["SIGNED_CONTEXT_NOT_VERIFIED"], signatures };
  if (json) console.log(JSON.stringify(failure));
  else console.error("INCONCLUSIVE", "SIGNED_CONTEXT_NOT_VERIFIED", signatures.manifest, signatures.request);
  process.exitCode = 3;
}

try {
  const { values } = parseArgs({ options: {
    manifest: { type: "string" }, request: { type: "string" }, evidence: { type: "string", multiple: true },
    mode: { type: "string" }, inspect: { type: "boolean" }, "trusted-context": { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean" },
    "manifest-signature": { type: "string" }, "manifest-key": { type: "string" }, "request-signature": { type: "string" },
    "request-key": { type: "string" }, "require-signed": { type: "boolean" }
  } });
  if (values.help) console.log(usage);
  else {
    if (!values.manifest) throw new Error("INVALID_ARGUMENTS");
    const budget = { remaining: portfolioLimits.bytes };
    const manifest = await document(values.manifest, budget);
    const signed = values["require-signed"] || values["manifest-signature"] || values["request-signature"] ||
      values["manifest-key"] || values["request-key"];
    if (values.inspect) {
      if (values.evidence || values.request || values.mode || signed) throw new Error("INVALID_ARGUMENTS");
      const { routes, conflicts } = inspectRoutes(manifest);
      console.log(JSON.stringify({ mode: "ROUTE_INSPECTION", routes, conflicts, rangeCoverage: "NOT_RUN" }, null, 2));
      process.exitCode = conflicts.length ? 1 : 0;
    } else {
      const mode = values.mode ?? "offline";
      if (mode !== "offline" && mode !== "receipts" && mode !== "scan") throw new Error("INVALID_ARGUMENTS");
      const evidencePaths = values.evidence ?? [];
      if (!values.request || (mode !== "scan" && !evidencePaths.length)) throw new Error("INVALID_ARGUMENTS");
      if (evidencePaths.length > portfolioLimits.reports) throw new Error("LIMIT_REACHED");
      const request = await document(values.request, budget);
      let signatures: PortfolioSignatures | undefined;
      if (signed) {
        const [manifestSignature, requestSignature, manifestKey, requestKey] = await Promise.all([
          values["manifest-signature"] ? document(values["manifest-signature"], budget) : undefined,
          values["request-signature"] ? document(values["request-signature"], budget) : undefined,
          values["manifest-key"] ? boundedText(values["manifest-key"], 8192) : undefined,
          values["request-key"] ? boundedText(values["request-key"], 8192) : undefined
        ]);
        signatures = { manifest: verifyPortfolioContext("MANIFEST", manifest, manifestSignature, manifestKey),
          request: verifyPortfolioContext("AUDIT_REQUEST", request, requestSignature, requestKey) };
      }
      if (signatures && ((values["require-signed"] || values["manifest-signature"] || values["manifest-key"]) && signatures.manifest !== "VALID_PINNED" ||
          (values["require-signed"] || values["request-signature"] || values["request-key"]) && signatures.request !== "VALID_PINNED")) {
        signatureFailure(signatures);
      } else {
        const docs = [];
        for (const path of evidencePaths) docs.push(await (mode === "scan" ? scanEvidence : document)(path, budget));
        const trusted = values["trusted-context"] || signatures?.manifest === "VALID_PINNED" && signatures.request === "VALID_PINNED";
        const prepared = preparePortfolio(manifest, request, docs, trusted ? "VERIFIER_SUPPLIED" : "UNAUTHENTICATED");
        const input = { ...prepared, ...(signatures && { signatures }) };
        if (mode === "offline") print(comparePortfolio(input));
        else print(await auditPortfolio(input, mode === "scan" ? "BOUNDED_SCAN" : "RECEIPT_CHECK"));
      }
    }
  }
} catch (error) {
  const message = error instanceof Error ? error.message : "";
  const code = message === "SIZE_LIMIT" ? "LIMIT_REACHED" : ["INVALID_ARGUMENTS", "INVALID_MANIFEST", "INVALID_DESTINATION",
    "INVALID_WINDOW", "INVALID_MEMO", "INVALID_ASSET", "UNSUPPORTED_ROUTE", "NETWORK_MISMATCH", "DIGEST_MISMATCH",
    "DUPLICATE_JSON_KEYS", "LIMIT_REACHED", "SCOPE_INCOMPLETE"].includes(message) ? message : "INVALID_DOCUMENT";
  if (json) console.log(JSON.stringify({ portfolioOutcome: "INCONCLUSIVE", rangeCoverage: "NOT_RUN", reasons: [code] }));
  else console.error("INCONCLUSIVE", code, code === "INVALID_ARGUMENTS" ? usage : "");
  process.exitCode = 3;
}

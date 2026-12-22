import { z } from "zod";
import { auditLimits, auditRequestPayload, auditResult, consistentWindow } from "./audit-schema.ts";
import { id, key, run } from "./v1.ts";

export const portfolioLimits = { intents: 10, reports: 15, bytes: 16 * 1024 * 1024,
  ledgers: Math.min(50, auditLimits.ledgers), transactions: auditLimits.transactions } as const;

const hash = auditResult.shape.digest;
const fields = auditRequestPayload.shape;
const version = { schemaVersion: fields.schemaVersion, scopeVersion: fields.scopeVersion,
  network: fields.network, rulesVersion: fields.rulesVersion };
const window = { fromLedger: fields.fromLedger, toLedger: fields.toLedger, cutoffTime: fields.cutoffTime };
const intent = auditRequestPayload.pick({ intentId: true, externalId: true, destination: true, asset: true,
  memoType: true, memo: true, expected: true, createdAt: true, dueAt: true, rulesVersion: true });
export const merchantManifest = z.strictObject({
  ...version, type: z.literal("merchant-manifest"), manifestId: id, merchantNamespace: key,
  createdAt: fields.createdAt, completenessDeclared: z.boolean(),
  intents: z.array(intent).min(2).max(portfolioLimits.intents), digest: hash
});
export const portfolioRequest = z.strictObject({
  ...version, ...window, type: z.literal("portfolio-audit-request"), requestId: id,
  manifestDigest: hash, requestDigest: hash
}).refine(consistentWindow);

export const signedPortfolioContext = z.strictObject({
  schemaVersion: z.literal("ssa-signed-context/v1"), purpose: z.enum(["MANIFEST", "AUDIT_REQUEST"]),
  alg: z.literal("Ed25519"), signerKeyId: hash, payloadDigest: hash, payload: z.unknown(),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/), optionalPublicKey: z.string().regex(/^[A-Za-z0-9_-]{59}$/).optional()
});

export const contextSignatureState = z.enum(["NOT_REQUESTED", "VALID_PINNED", "VALID_UNTRUSTED", "INVALID_SIGNATURE",
  "PAYLOAD_MISMATCH", "UNSUPPORTED_ALGORITHM"]);
export const portfolioSignatures = z.strictObject({ manifest: contextSignatureState, request: contextSignatureState });

const units = auditResult.shape.observedAmounts.shape.receivedUnits;
const outcome = auditResult.shape.auditOutcome;
const opRef = z.strictObject({ txHash: hash, opIndex: z.int().min(0).max(99) });
const finding = z.strictObject({
  code: z.enum(["AMBIGUOUS_REFERENCE", "CLAIMED_OVERLAP", "DUPLICATE_OPERATION_CLAIM", "FIELD_CONFLICT",
    "SAME_REPORT_REPLAY", "REVISION_CONFLICT", "STALE_SNAPSHOT", "OUTSIDE_SCOPE", "NETWORK_MISMATCH",
    "MISSING_REPORT", "ORPHAN_REPORT", "INTENT_MISMATCH", "LOCAL_MISMATCH", "SCOPE_INCOMPLETE",
    "UNSUPPORTED_ROUTE", "WRONG_ISSUER", "WRONG_ASSET", "UNVERIFIED_CLAIM", "OMITTED_OPERATION",
    "UNASSIGNED_INFLOW", "UNEXPECTED_OPERATION", "RECEIPT_MISMATCH", "UNSUPPORTED_RELEVANT"]),
  certainty: z.enum(["LOGICAL", "CLAIMED", "NETWORK_CONFIRMED"]),
  intentIds: z.array(id), operation: opRef.nullable(), units: units.nullable(), asset: fields.asset.nullable()
});
const summary = z.strictObject({
  asset: fields.asset, declaredExpected: units, reportedClaimTotal: units, uniqueClaimedUnits: units,
  claimedOverlapDelta: units, claimsPartial: z.boolean(),
  confirmedClaimTotal: units.nullable(), uniqueConfirmedClaimed: units.nullable(),
  confirmedOverlapDelta: units.nullable(), knownContested: units.nullable(), confirmedPartial: z.boolean(),
  uniqueObservedInScope: units.nullable(), observedAssigned: units.nullable(),
  observedUnassigned: units.nullable(), observedContested: units.nullable()
});
export const portfolioResult = z.strictObject({
  ...version, ...window, requestId: id, type: z.literal("portfolio-audit-result"), digest: hash,
  requestDigest: hash, manifestDigest: hash, historyWindowDigest: hash, merchantNamespace: key,
  mode: z.enum(["OFFLINE", "RECEIPT_CHECK", "BOUNDED_SCAN"]),
  source: z.enum(["FILES", "LIVE_TESTNET", "SYNTHETIC", "RECORDED_TESTNET"]),
  signatures: portfolioSignatures.optional(),
  verifiedAt: run.shape.asOf.nullable(), contextOrigin: z.enum(["VERIFIER_SUPPLIED", "UNAUTHENTICATED"]),
  contextOutcome: outcome, allocationOutcome: outcome, portfolioOutcome: outcome,
  recommendation: z.enum(["HOLD_REVIEW", "MERCHANT_POLICY_APPLIES"]),
  rangeCoverage: auditResult.shape.rangeCoverage, progress: auditResult.shape.progress.nullable(),
  receiptVerification: z.union([auditResult.shape.receiptVerification, z.literal("NOT_RUN")]),
  reasons: auditResult.shape.reasons, completenessDeclared: z.boolean(),
  reports: z.array(z.strictObject({ digest: hash.nullable(), intentId: id.nullable(),
    mode: run.shape.mode.nullable(), localConsistency: auditResult.shape.localConsistency,
    status: z.enum(["ELIGIBLE", "REJECTED", "STALE_SNAPSHOT", "REVISION_CONFLICT", "SAME_REPORT_REPLAY"]) })),
  intents: z.array(z.strictObject({ intentId: id, externalId: fields.externalId, asset: fields.asset,
    expectedUnits: units, reportedUnits: units.nullable(), reconstructed: auditResult.shape.observedAmounts.nullable(),
    claims: z.array(opRef.extend({ units, digest: hash, confirmed: z.boolean().nullable() })) })),
  summaryByAsset: z.array(summary), conflicts: z.array(finding)
});

export type Manifest = z.infer<typeof merchantManifest>;
export type PortfolioRequest = z.infer<typeof portfolioRequest>;
export type PortfolioResult = z.infer<typeof portfolioResult>;
export type Finding = z.infer<typeof finding>;

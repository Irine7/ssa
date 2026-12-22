import { writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { auditLimits, type AuditRequest } from "@ssa/contracts/audit";
import { formatAmount } from "@ssa/domain";
import { decodeTestnetReceipt } from "@ssa/stellar";
import { assertAuditNetwork, auditRpc, scanLedgerWindow, type AuditCapture } from "@ssa/stellar/ledger-audit";
import { Networks } from "@stellar/stellar-sdk";
import { getIntent, record, type connect } from "../../../packages/db/src/index.ts";
import { readAuditRequest } from "./audit-comparison.ts";
import { boundedText, document } from "./audit-document.ts";
import { replayCapturedRpc } from "./audit-replay.ts";
import { parseEvidenceJson } from "./verify-evidence.ts";

type Capture = { primary: AuditCapture[]; secondary: AuditCapture[] };

async function compareWindows(scope: AuditRequest, primary: ReturnType<typeof auditRpc>, backup: ReturnType<typeof auditRpc>) {
  const scan = async (rpc: typeof primary) => {
    try {
      await assertAuditNetwork(rpc);
      return await scanLedgerWindow(rpc, scope, auditLimits);
    } catch { return null; }
  };
  const [first, second] = await Promise.all([scan(primary), scan(backup)]);
  if (!first || !second || first.reason || second.reason) {
    return { status: "INCONCLUSIVE" as const, primary: first, secondary: second, transactions: [] };
  }
  if (!isDeepStrictEqual(first.transactions, second.transactions)) {
    return { status: "PROVIDER_CONFLICT" as const, primary: first, secondary: second, transactions: [] };
  }
  return { status: "AGREED" as const, primary: first, secondary: second, transactions: first.transactions };
}

export async function comparePilotHistory(scope: AuditRequest, secondary: string, captures: Capture,
  transport: typeof fetch = fetch) {
  const alternate = new URL(secondary);
  if (alternate.protocol !== "https:" || alternate.hostname === "soroban-testnet.stellar.org" ||
      alternate.username || alternate.password || alternate.hash || alternate.search) throw new Error("INVALID_SECONDARY_RPC");
  const primary = auditRpc(auditLimits, transport, row => captures.primary.push(row));
  const backup = auditRpc(auditLimits, (_, init) => transport(alternate, init), row => captures.secondary.push(row));
  return compareWindows(scope, primary, backup);
}

export async function replayPilotHistory(path: string) {
  const archive = parseEvidenceJson(await boundedText(path, 4 * auditLimits.networkBytes)) as
    { network?: unknown; mode?: unknown; scope?: unknown; status?: unknown; captures?: Partial<Capture> } | null;
  if (archive?.network !== "testnet" || archive.mode !== "LIVE_TESTNET" || archive.status !== "AGREED") {
    throw new Error("INVALID_PILOT_ARCHIVE");
  }
  const scope = readAuditRequest(archive.scope);
  const primary = replayCapturedRpc(archive.captures?.primary);
  const secondary = replayCapturedRpc(archive.captures?.secondary);
  const result = await compareWindows(scope, auditRpc(auditLimits, primary.transport), auditRpc(auditLimits, secondary.transport));
  primary.ensureComplete();
  secondary.ensureComplete();
  if (result.status !== "AGREED") throw new Error("CAPTURE_MISMATCH");
  return { network: "testnet", mode: "RECORDED_TESTNET", status: result.status,
    fromLedger: scope.fromLedger, toLedger: scope.toLedger, transactions: result.transactions.length };
}

export async function backfillPilotHistory(db: ReturnType<typeof connect>, input: {
  organizationId: string; runId: string; request: string; secondary: string; archive: URL; apply: boolean;
}) {
  const scope = readAuditRequest(await document(input.request));
  const order = await getIntent(db, input.runId, scope.intentId);
  if (order.run.pilotOrganizationId !== input.organizationId || order.run.mode !== "LIVE_TESTNET" ||
      order.run.rulesVersion !== scope.rulesVersion || order.externalId !== scope.externalId ||
      order.run.merchantG !== scope.destination || order.run.assetCode !== scope.asset.code ||
      order.run.issuerG !== scope.asset.issuer || order.memo !== scope.memo ||
      formatAmount(order.expectedUnits) !== scope.expected || +order.createdAt !== Date.parse(scope.createdAt) ||
      +order.dueAt !== Date.parse(scope.dueAt) || Date.parse(scope.cutoffTime) > Date.now()) {
    throw new Error("PILOT_SCOPE_MISMATCH");
  }
  const captures: Capture = { primary: [], secondary: [] };
  const compared = await comparePilotHistory(scope, input.secondary, captures);
  const archive = {
    network: "testnet", mode: "LIVE_TESTNET", scope, status: compared.status,
    primary: { reason: compared.primary?.reason ?? null, progress: compared.primary?.progress ?? null },
    secondary: { reason: compared.secondary?.reason ?? null, progress: compared.secondary?.progress ?? null },
    captures
  };
  await writeFile(input.archive, JSON.stringify(archive, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  if (compared.status !== "AGREED") {
    return { status: compared.status, primary: archive.primary, secondary: archive.secondary, observed: 0, outcomes: [] };
  }
  const observed = compared.transactions.flatMap(tx => {
    if (tx.status !== "SUCCESS") return [];
    const event = decodeTestnetReceipt(Networks.TESTNET, tx.txHash, { ...tx, createdAt: String(tx.createdAt) });
    if (event.status !== "SUCCESS") throw new Error("UNVERIFIED_BACKFILL_TRANSACTION");
    if (event.envelopeType !== "classic" || event.memo?.type !== "text" || event.memo.value !== scope.memo ||
        !event.operations.some(op => op.kind === "payment" && op.destination === scope.destination)) return [];
    return [{ tx, event }];
  });
  const outcomes = [];
  if (input.apply) {
    // The usual worker writer provides locking and duplicate suppression. Restarting a partial import is safe.
    for (const { tx, event } of observed) {
      const outcome = await record(db, {
        runId: input.runId, observedAt: new Date(), provider: "stellar-testnet-dual-rpc",
        event: { ...event, mode: "LIVE_TESTNET", runId: input.runId },
        envelopeXdr: tx.envelopeXdr, feeBump: tx.feeBump
      });
      outcomes.push({ hash: event.hash, outcome });
      if (outcome === "HASH_MISMATCH" || outcome === "NETWORK_MISMATCH") break;
    }
  }
  return { status: "AGREED", observed: observed.length, outcomes };
}

import { compareEvidenceOperations, evidenceDigest, evidencePayload, type Evidence } from "@ssa/contracts/evidence";
import * as v1 from "@ssa/contracts/v1";
import type { Tx } from "@ssa/db";
import { readOrders } from "./queries.ts";
import { reject } from "./security.ts";

const iso = (date: Date) => date.toISOString().replace(".000Z", "Z");

export async function exportEvidence(tx: Tx, runId: string, intentId: string): Promise<Evidence> {
  const stored = await tx.run.findUnique({ where: { id: runId }, select: { asOf: true, rulesVersion: true } })
    ?? reject(404, "NOT_FOUND");
  const detail = v1.detail.parse(await readOrders(tx, runId, v1.orderQuery.parse({}), intentId));
  const rows = await tx.observation.findMany({
    where: { runId, intentId }, include: { check: true, allocation: { select: { intentId: true } } }
  });
  const cases = await tx.exception.findMany({
    where: { runId, intentId }, orderBy: { id: "asc" },
    select: { id: true, code: true, status: true, version: true, openedAt: true, resolvedAt: true,
      observation: { select: { txHash: true, opIndex: true } } }
  });
  const checks = new Map(rows.map(row => [row.txHash, row.check]));
  const payload = evidencePayload.parse({
    schemaVersion: 1, rulesVersion: stored.rulesVersion, runId,
    networkId: detail.network, mode: detail.mode, asOf: iso(stored.asOf), coverage: detail.coverage,
    order: {
      id: detail.id, externalId: detail.externalId, destination: detail.destination, asset: detail.asset,
      memoType: detail.memoType, memo: detail.memo, createdAt: detail.createdAt, dueAt: detail.dueAt,
      updatedAt: detail.updatedAt, expected: detail.expected, version: detail.version
    },
    operations: rows.map(row => ({
      txHash: row.txHash, opIndex: row.opIndex, ledger: Number(row.check.ledger),
      applicationOrder: row.check.applicationOrder!, closedAt: iso(row.check.closedAt!),
      source: row.fromG, destination: row.toG, asset: { code: row.assetCode, issuer: row.issuerG },
      units: row.units.toString(), memo: row.memoType === "text"
        ? { type: "text", value: row.memo } : { type: row.memoType },
      disposition: row.disposition, allocated: row.allocation?.intentId === intentId
    })).sort(compareEvidenceOperations),
    transactions: [...checks.keys()].sort().map(txHash => {
      const check = checks.get(txHash)!;
      return {
        txHash, ledger: Number(check.ledger), applicationOrder: check.applicationOrder, closedAt: iso(check.closedAt!),
        status: check.status, observedAt: iso(check.observedAt), envelopeXdr: check.envelopeXdr, feeBump: check.feeBump,
        verification: detail.mode === "SYNTHETIC" ? "SYNTHETIC"
          : check.provider === "recorded-testnet" ? "RECORDED_RPC"
          : check.provider === "stellar-testnet-rpc" ? "TESTNET_RPC" : "UNVERIFIED"
      };
    }),
    exceptions: cases.map(item => ({
      id: item.id, code: item.code, status: item.status, version: item.version,
      openedAt: iso(item.openedAt), resolvedAt: item.resolvedAt ? iso(item.resolvedAt) : null,
      operation: item.observation
    })),
    result: {
      received: detail.received, outstanding: detail.outstanding, excess: detail.excess,
      amountState: detail.amountState, openReasons: detail.openReasons, reviewRequired: detail.reviewRequired,
      overdue: detail.overdue, lateReceipt: detail.lateReceipt,
      readyForReviewFreeFulfillment: detail.readyForReviewFreeFulfillment
    }
  });
  return { ...payload, digest: evidenceDigest(payload) };
}

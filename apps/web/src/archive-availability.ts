import { assertAuditNetwork, auditRpc, type AuditRpc } from "@ssa/stellar/ledger-audit";
import replay from "../../../fixtures/recorded/runs/216f78cf1fb9f377155972c13b15cfd7b4c7bafa917b77f1b71b9a9284008df1.json" with { type: "json" };
import wrongIssuer from "../../../fixtures/recorded/wrong-issuer/sale-1043-v1.json" with { type: "json" };
import { archiveAvailability, captureV1 } from "@ssa/contracts/replay";

export async function checkArchive(rpc: AuditRpc) {
  const checkedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const entries = [...captureV1.parse(replay).transactions, wrongIssuer.capture];
  const online = await assertAuditNetwork(rpc).then(() => true, () => false);
  const receipts = await Promise.all(entries.map(async ({ expected, receipt: recorded }) => {
    const hash = expected.hash;
    const receipt = online ? await rpc.call("getTransaction", { hash }).catch(() => undefined) : undefined;
    if (!receipt) return { hash, status: "UNAVAILABLE" };
    if (receipt.status === "NOT_FOUND") return { hash, status: "NOT_FOUND" };
    return { hash, status: Object.entries(recorded).every(([key, value]) => receipt[key] === value)
      ? "CONFIRMED" : "MISMATCH" };
  }));
  return archiveAvailability.parse({ checkedAt, receipts });
}

let latest: { expiresAt: number; result: ReturnType<typeof checkArchive> } | undefined;

export function archiveStatus() {
  if (!latest || latest.expiresAt <= Date.now()) {
    const rpc = auditRpc({ ledgers: 0, transactions: 3, requests: 4, milliseconds: 8000, networkBytes: 1024 * 1024 });
    latest = { expiresAt: Date.now() + 30_000, result: checkArchive(rpc) };
  }
  return latest.result;
}

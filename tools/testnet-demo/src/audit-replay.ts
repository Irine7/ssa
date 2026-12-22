import { auditLimits } from "@ssa/contracts/audit";
import { canonicalJson, parseEvidenceJson } from "@ssa/contracts/canonical-json";
import type { AuditCapture } from "@ssa/stellar/ledger-audit";
import { boundedText } from "./audit-document.ts";

export async function replayAuditTransport(path: string) {
  return replayCapturedRpc(parseEvidenceJson(await boundedText(path, auditLimits.networkBytes * 2)));
}

export function replayCapturedRpc(rows: unknown) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > auditLimits.requests) throw new Error("CAPTURE_MISMATCH");
  let position = 0;
  let mismatch = false;
  const transport: typeof fetch = async (_url, init) => {
    const row = rows[position++] as Partial<AuditCapture> | undefined;
    const call = JSON.parse(String(init?.body)) as { method: string; params?: object };
    if (!row || row.method !== call.method || canonicalJson(row.params ?? {}) !== canonicalJson(call.params ?? {}) ||
        typeof row.status !== "number" || !Number.isInteger(row.status) || row.status < 200 || row.status > 599 ||
        typeof row.body !== "string") {
      mismatch = true;
      throw new Error("CAPTURE_MISMATCH");
    }
    return new Response(row.body || null, { status: row.status });
  };
  const ensureComplete = () => {
    if (mismatch || position !== rows.length) throw new Error("CAPTURE_MISMATCH");
  };
  return { transport, ensureComplete };
}

import { open } from "node:fs/promises";
import { auditLimits } from "@ssa/contracts/audit";
import { parseEvidenceJson } from "./verify-evidence.ts";

export async function document(path: string, budget?: { remaining: number }) {
  return parseEvidenceJson(await boundedText(path, auditLimits.documentBytes, budget));
}

export async function boundedText(path: string, limit: number, budget?: { remaining: number }) {
  const handle = await open(path, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error("SIZE_LIMIT");
    const bytes = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > limit) throw new Error("SIZE_LIMIT");
    if (budget && (budget.remaining -= length) < 0) throw new Error("LIMIT_REACHED");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
  } finally { await handle.close(); }
}

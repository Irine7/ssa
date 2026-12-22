import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical-json.ts";
import type { EvidencePayload } from "./evidence-schema.ts";

export * from "./evidence-schema.ts";

export function evidenceDigest(payload: EvidencePayload) {
  return canonicalDigest(payload);
}

export function canonicalDigest(payload: object) {
  return createHash("sha256").update(canonicalJson(payload)).digest("hex");
}

import { hash } from "@stellar/stellar-sdk/base";
import { canonicalJson } from "@ssa/contracts/canonical-json";

// Stellar SDK's SHA-256 also runs in browsers. Keep the same JCS bytes as Evidence v1.
export function auditDigest(payload: object) {
  return Array.from(hash(canonicalJson(payload)), byte => byte.toString(16).padStart(2, "0")).join("");
}

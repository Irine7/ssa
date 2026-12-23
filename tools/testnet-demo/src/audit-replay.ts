import { auditLimits } from "@ssa/contracts/audit";
import { parseEvidenceJson } from "@ssa/contracts/canonical-json";
import { replayCapturedRpc } from "./recorded-rpc.ts";
export { replayCapturedRpc };
import { boundedText } from "./audit-document.ts";

export async function replayAuditTransport(path: string) {
  return replayCapturedRpc(parseEvidenceJson(await boundedText(path, auditLimits.networkBytes * 2)));
}

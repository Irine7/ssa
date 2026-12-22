import { createHash, createPrivateKey, createPublicKey, type KeyObject, sign, verify } from "node:crypto";
import { canonicalJson } from "@ssa/contracts/canonical-json";
import { portfolioRequest, signedPortfolioContext, type portfolioSignatures } from "@ssa/contracts/portfolio";
import { auditDigest } from "./audit-digest.ts";
import { inspectRoutes } from "./portfolio-input.ts";

type Envelope = ReturnType<typeof signedPortfolioContext.parse>;
export type SignaturePurpose = Envelope["purpose"];
export type PortfolioSignatures = ReturnType<typeof portfolioSignatures.parse>;
type Header = Pick<Envelope, "schemaVersion" | "purpose" | "alg" | "signerKeyId" | "payloadDigest">;

function normalized(purpose: SignaturePurpose, input: unknown) {
  if (purpose === "MANIFEST") return inspectRoutes(input).manifest;
  const { requestDigest, ...body } = portfolioRequest.parse(input);
  if (auditDigest(body) !== requestDigest) throw new Error("DIGEST_MISMATCH");
  return { ...body, requestDigest };
}

function spki(key: KeyObject) {
  if (key.asymmetricKeyType !== "ed25519") throw new Error("INVALID_DOCUMENT_KEY");
  return key.export({ type: "spki", format: "der" });
}

const fingerprint = (der: Buffer) => createHash("sha256").update(der).digest("hex");
function bytes(header: Header, payload: object) {
  const domain = header.purpose === "MANIFEST" ? "ssa:merchant-manifest:v1" : "ssa:portfolio-audit-request:v1";
  return Buffer.from(domain + "\n" + canonicalJson(header) + "\n" + canonicalJson(payload), "utf8");
}

export function signPortfolioContext(purpose: SignaturePurpose, input: unknown, privatePem: string): Envelope {
  const payload = normalized(purpose, input);
  if (!/^-----BEGIN PRIVATE KEY-{5}\r?\n/.test(privatePem.trimStart())) throw new Error("INVALID_DOCUMENT_KEY");
  const key = createPrivateKey(privatePem);
  const der = spki(createPublicKey(key));
  const header: Header = { schemaVersion: "ssa-signed-context/v1", purpose, alg: "Ed25519",
    signerKeyId: fingerprint(der), payloadDigest: auditDigest(payload) };
  return { ...header, payload, optionalPublicKey: der.toString("base64url"),
    signature: sign(null, bytes(header, payload), key).toString("base64url") };
}

export function verifyPortfolioContext(purpose: SignaturePurpose, input: unknown, envelope: unknown, pinnedPem?: string):
  PortfolioSignatures["manifest"] {
  if (envelope === undefined) return "NOT_REQUESTED";
  if (envelope !== null && typeof envelope === "object" && "alg" in envelope && envelope.alg !== "Ed25519") return "UNSUPPORTED_ALGORITHM";
  const parsed = signedPortfolioContext.safeParse(envelope);
  if (!parsed.success) return "INVALID_SIGNATURE";
  const { signature, payload, optionalPublicKey, ...header } = parsed.data;
  if (header.purpose !== purpose || !payload || typeof payload !== "object") return "PAYLOAD_MISMATCH";
  let document: ReturnType<typeof normalized>;
  try {
    document = normalized(purpose, payload);
    // The exported envelope carries the exact canonical payload that was signed.
    if (canonicalJson(payload) !== canonicalJson(document) || header.payloadDigest !== auditDigest(document) ||
        canonicalJson(normalized(purpose, input)) !== canonicalJson(document)) return "PAYLOAD_MISMATCH";
  } catch { return "PAYLOAD_MISMATCH"; }
  try {
    if (pinnedPem && !pinnedPem.trimStart().startsWith("-----BEGIN PUBLIC KEY-----")) return "INVALID_SIGNATURE";
    const pinned = pinnedPem === undefined ? undefined : createPublicKey(pinnedPem);
    const isPinned = pinned !== undefined && fingerprint(spki(pinned)) === header.signerKeyId;
    const der = optionalPublicKey && Buffer.from(optionalPublicKey, "base64url");
    if (der && (der.toString("base64url") !== optionalPublicKey || fingerprint(der) !== header.signerKeyId)) return "INVALID_SIGNATURE";
    const key = isPinned ? pinned : der ? createPublicKey({ key: der, type: "spki", format: "der" }) : undefined;
    const decoded = Buffer.from(signature, "base64url");
    if (!key || key.asymmetricKeyType !== "ed25519" || decoded.length !== 64 || decoded.toString("base64url") !== signature ||
        !verify(null, bytes(header, document), key, decoded)) return "INVALID_SIGNATURE";
    return isPinned ? "VALID_PINNED" : "VALID_UNTRUSTED";
  } catch { return "INVALID_SIGNATURE"; }
}

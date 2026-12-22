import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalDigest } from "@ssa/contracts/evidence";
import { expect, test } from "vitest";
import { signPortfolioContext, verifyPortfolioContext } from "./portfolio-signature.ts";

const directory = new URL("../../../fixtures/synthetic/portfolio/", import.meta.url);
const read = (name: string) => JSON.parse(readFileSync(new URL(name + ".json", directory), "utf8"));
const manifest = read("manifest");
const request = read("request");
const keypair = () => generateKeyPairSync("ed25519", {
  privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" }
});
const author = keypair();
const caller = keypair();

test("SIG01 pinned manifest and audit request verify independently with stable canonical bytes", () => {
  const signedManifest = signPortfolioContext("MANIFEST", manifest, author.privateKey);
  expect(signedManifest).toEqual(signPortfolioContext("MANIFEST", { ...manifest }, author.privateKey));
  expect(verifyPortfolioContext("MANIFEST", manifest, signedManifest, author.publicKey)).toBe("VALID_PINNED");
  const signedRequest = signPortfolioContext("AUDIT_REQUEST", request, caller.privateKey);
  expect(verifyPortfolioContext("AUDIT_REQUEST", request, signedRequest, caller.publicKey)).toBe("VALID_PINNED");
});

test("SIG02 altered amounts, signing headers and noncanonical signature encodings fail closed", () => {
  const envelope = signPortfolioContext("MANIFEST", manifest, author.privateKey);
  const { digest: _, ...body } = structuredClone(manifest);
  body.intents[0].expected = "999.0000000";
  const changed = { ...body, digest: canonicalDigest(body) };
  expect(verifyPortfolioContext("MANIFEST", changed, { ...envelope, payload: changed }, author.publicKey)).toBe("PAYLOAD_MISMATCH");
  expect(verifyPortfolioContext("MANIFEST", manifest, { ...envelope, signerKeyId: "0".repeat(64) }, author.publicKey)).toBe("INVALID_SIGNATURE");
  expect(verifyPortfolioContext("MANIFEST", manifest, { ...envelope, signature: envelope.signature + "=" }, author.publicKey)).toBe("INVALID_SIGNATURE");
  expect(verifyPortfolioContext("MANIFEST", manifest, { ...envelope, alg: "RSA" }, author.publicKey)).toBe("UNSUPPORTED_ALGORITHM");
});

test("SIG03/SIG04 a new signer stays untrusted and a manifest signature cannot authorize a request", () => {
  const envelope = signPortfolioContext("MANIFEST", manifest, caller.privateKey);
  expect(verifyPortfolioContext("MANIFEST", manifest, envelope, author.publicKey)).toBe("VALID_UNTRUSTED");
  expect(verifyPortfolioContext("AUDIT_REQUEST", request, envelope, caller.publicKey)).toBe("PAYLOAD_MISMATCH");
  expect(verifyPortfolioContext("AUDIT_REQUEST", request, { ...envelope, purpose: "AUDIT_REQUEST" }, caller.publicKey)).toBe("PAYLOAD_MISMATCH");
});

test("SIG05 changing a ledger anchor invalidates the signed request even after resealing the digest", () => {
  const envelope = signPortfolioContext("AUDIT_REQUEST", request, caller.privateKey);
  const { requestDigest: _, ...body } = structuredClone(request);
  body.toLedger.hash = "d".repeat(64);
  const changed = { ...body, requestDigest: canonicalDigest(body) };
  expect(verifyPortfolioContext("AUDIT_REQUEST", changed, envelope, caller.publicKey)).toBe("PAYLOAD_MISMATCH");
});

test("SIG06 CLI checks both pinned roles before scheduling network work", () => {
  const temp = mkdtempSync(join(tmpdir(), "ssa-context-"));
  const cli = (script: string, ...args: string[]) => spawnSync(process.execPath,
    [fileURLToPath(new URL(script, import.meta.url)), ...args], { encoding: "utf8" });
  try {
    const sources = ["manifest", "request", "a"].map(name => fileURLToPath(new URL(name + ".json", directory)));
    const args = ["--manifest", sources[0]!, "--request", sources[1]!, "--evidence", sources[2]!, "--require-signed", "--json"];
    const missing = cli("portfolio.ts", ...args, "--mode", "scan");
    expect(missing.status).toBe(3);
    expect(JSON.parse(missing.stdout)).toMatchObject({ rangeCoverage: "NOT_RUN",
      signatures: { manifest: "NOT_REQUESTED", request: "NOT_REQUESTED" } });
    for (const [index, [role, pair]] of ([ ["manifest", author], ["request", caller] ] as const).entries()) {
      const privatePath = join(temp, role + ".private.pem");
      const publicPath = join(temp, role + ".public.pem");
      const signedPath = join(temp, role + ".signature.json");
      writeFileSync(privatePath, pair.privateKey, { mode: 0o600 });
      writeFileSync(publicPath, pair.publicKey);
      const signed = cli("sign-context.ts", "--purpose", role, "--input", sources[index]!,
        "--private-key", privatePath, "--out", signedPath);
      expect(signed.status).toBe(0);
      expect(signed.stdout).toBe("");
      args.push(`--${role}-signature`, signedPath, `--${role}-key`, publicPath);
    }
    const checked = cli("portfolio.ts", ...args);
    expect([0, 1, 3]).toContain(checked.status);
    expect(JSON.parse(checked.stdout)).toMatchObject({ contextOrigin: "VERIFIER_SUPPLIED", mode: "OFFLINE",
      signatures: { manifest: "VALID_PINNED", request: "VALID_PINNED" }, rangeCoverage: "NOT_RUN" });
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

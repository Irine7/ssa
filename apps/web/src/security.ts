import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { signature } from "@ssa/contracts/local";

export function reject(status: number, code: string): never {
  throw Object.assign(new Error(code), { status, code });
}

export function localAccess(request: Request) {
  const origin = process.env.SSA_ORIGIN;
  const secret = process.env.SSA_LOCAL_SECRET;
  if (!secret || secret.length < 64 || !origin || !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(origin)) {
    reject(503, "LOCAL_ONLY");
  }
  const supplied = request.headers.get("origin");
  const host = request.headers.get("host");
  const internal = process.env.SSA_INTERNAL_HOST === "web:3000" && host === "web:3000" && supplied === null;
  if ((!internal && host !== new URL(origin).host) ||
      (supplied !== null && supplied !== origin)) reject(403, "FORBIDDEN");
  return secret;
}

function csrf(secret: string, session: string) {
  return createHmac("sha256", secret).update("csrf:" + session).digest("hex");
}

export function browserSession(secret: string) {
  const session = Date.now() + "." + randomBytes(24).toString("hex");
  return {
    "Set-Cookie": "ssa_session=" + session + "; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=3600",
    "X-SSA-CSRF": csrf(secret, session)
  };
}

function equal(actual: string, expected: string) {
  return /^[a-f0-9]{64}$/.test(actual) && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

// One API process per demo. Restarting it also rotates the signing secret.
const used = new Map<string, number>();
const writes: number[] = [];
export function authorize(request: Request, secret: string, path: string, body: string, bootstrap: boolean) {
  const now = Date.now();
  const auth = request.headers.get("authorization");
  if (auth !== null) {
    const parts = /^Bearer ((\d{13})\.[a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(auth);
    if (!parts || request.headers.has("origin")) reject(403, "FORBIDDEN");
    const nonce = parts[1]!;
    const issued = Number(parts[2]);
    for (const [id, expires] of used) if (expires < now) used.delete(id);
    const key = request.headers.get("idempotency-key") ?? "";
    if (issued > now || now - issued > 60000 || used.has(nonce) ||
        !equal(parts[3]!, signature(secret, nonce, path, key, body))) reject(403, "FORBIDDEN");
    used.set(nonce, issued + 60000);
  } else {
    const cookie = request.headers.get("cookie") ?? "";
    const parts = /(?:^|;\s*)ssa_session=((\d{13})\.[0-9a-f]{48})(?:;|$)/.exec(cookie);
    if (bootstrap || !request.headers.has("origin") || !parts || now - Number(parts[2]) > 3600000 ||
        !equal(request.headers.get("x-ssa-csrf") ?? "", csrf(secret, parts[1]!))) reject(403, "FORBIDDEN");
  }
  while (writes.length && writes[0]! <= now - 60000) writes.shift();
  if (writes.length >= 120) reject(429, "RATE_LIMITED");
  writes.push(now);
}

export async function readBody(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    reject(422, "JSON_REQUIRED");
  }
  const maxBytes = 4096;
  if (Number(request.headers.get("content-length")) > maxBytes) reject(413, "BODY_TOO_LARGE");
  const reader = request.body?.getReader();
  if (!reader) reject(400, "INVALID_JSON");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      reject(413, "BODY_TOO_LARGE");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

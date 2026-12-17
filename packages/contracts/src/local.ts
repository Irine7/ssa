import { createHmac, randomUUID } from "node:crypto";

// Local CLI only. Bind each short-lived token to one exact mutation.
export function signature(secret: string, nonce: string, path: string, key: string, body: string) {
  return createHmac("sha256", secret).update(JSON.stringify(["POST", nonce, path, key, body])).digest("hex");
}

export function authorization(secret: string, path: string, key: string, body: string) {
  const nonce = Date.now() + "." + randomUUID();
  return "Bearer " + nonce + "." + signature(secret, nonce, path, key, body);
}

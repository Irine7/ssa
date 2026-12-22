import { open } from "node:fs/promises";
import { parseArgs } from "node:util";
import type { Evidence } from "@ssa/contracts/evidence";
import { id, orders, prefix } from "@ssa/contracts/v1";
import { decodeTestnetReceipt } from "@ssa/stellar";
import { ProviderError, testnetProviders } from "../../../apps/worker/src/providers.ts";
import { parseEvidenceJson, verifyEvidence } from "./verify-evidence.ts";

const maxBytes = 32 * 1024 * 1024;
const usage = "Usage: pnpm verify --file <path> [--online] | pnpm verify --run <id> --api <loopback URL> [--online]";

async function file(path: string) {
  const handle = await open(path, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new Error("INVALID_FILE");
    const contents = await handle.readFile();
    if (contents.length > maxBytes) throw new Error("INVALID_FILE");
    return new TextDecoder("utf-8", { fatal: true }).decode(contents);
  } finally { await handle.close(); }
}

function networkResult(status: "NETWORK_MISMATCH" | "NETWORK_UNAVAILABLE", reference: string, code: string) {
  console.log(status, reference, code);
  if (status === "NETWORK_MISMATCH") process.exitCode = 1;
  else process.exitCode ||= 3;
}

async function checkNetwork(doc: Evidence) {
  if (doc.mode === "SYNTHETIC" || !doc.transactions.length) {
    return networkResult("NETWORK_UNAVAILABLE", doc.order.externalId, "NO_TESTNET_RECEIPTS");
  }
  const provider = testnetProviders();
  let reference = doc.order.externalId;
  try {
    const network = await provider.state();
    for (const receipt of doc.transactions) {
      reference = receipt.txHash;
      const actual = await provider.receipt(reference);
      if (actual.status === "NOT_FOUND") return networkResult("NETWORK_UNAVAILABLE", reference, "NOT_FOUND");
      const tx = decodeTestnetReceipt(network.passphrase, reference, actual);
      if (tx.status !== "SUCCESS" || tx.ledger !== receipt.ledger || tx.applicationOrder !== receipt.applicationOrder ||
          tx.ledgerClosedAt * 1000 !== Date.parse(receipt.closedAt) || actual.feeBump !== receipt.feeBump ||
          (receipt.envelopeXdr !== null && actual.envelopeXdr !== receipt.envelopeXdr)) {
        return networkResult("NETWORK_MISMATCH", reference, "RECEIPT_DIFFERENCE");
      }
      if (receipt.envelopeXdr === null) return networkResult("NETWORK_UNAVAILABLE", reference, "NO_LOCAL_ENVELOPE");
    }
    console.log("NETWORK_CONFIRMED", doc.order.externalId, "receipts=" + doc.transactions.length);
  } catch (error) {
    if (error instanceof ProviderError && error.code === "NETWORK_MISMATCH") {
      return networkResult("NETWORK_MISMATCH", reference, error.code);
    }
    networkResult("NETWORK_UNAVAILABLE", reference, error instanceof ProviderError ? error.code : "PROVIDER_UNAVAILABLE");
  }
}

async function printResult(raw: string, online: boolean, scope?: { run: string; order: string }) {
  const doc = verifyEvidence(parseEvidenceJson(raw));
  if (scope && (doc.runId !== scope.run || doc.order.id !== scope.order)) throw new Error("SCOPE_MISMATCH");
  console.log("LOCAL_MATCH", doc.order.externalId, doc.mode, doc.digest);
  if (online) await checkNetwork(doc);
}

async function get(url: URL) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("HTTP_" + response.status);
  return response.text();
}

function mismatch(error: unknown, order?: string) {
  const code = error instanceof Error && /^[A-Z0-9_]+$/.test(error.message) ? error.message : "INVALID_EVIDENCE";
  console.error("LOCAL_MISMATCH", ...(order ? [order] : []), code);
  process.exitCode = 1;
}

async function verifyRun(run: string, origin: string, online: boolean) {
  const api = new URL(origin);
  const compose = origin === "http://web:3000" && process.env.SSA_COMPOSE_API === origin;
  if (api.protocol !== "http:" || (!compose && (api.hostname !== "127.0.0.1" || !api.port)) ||
      api.pathname !== "/" || api.search || api.hash || api.username || api.password) {
    throw new Error("LOOPBACK_API_REQUIRED");
  }
  const base = prefix + "/runs/" + id.parse(run) + "/intents";
  const list = new URL(base + "?limit=100", api);
  const visited = new Set<string>();
  do {
    const page = orders.parse(JSON.parse(await get(list)));
    for (const item of page.items) {
      if (visited.has(item.id)) throw new Error("PAGINATION_MISMATCH");
      visited.add(item.id);
      try {
        await printResult(await get(new URL(base + "/" + item.id + "/evidence", api)), online, { run, order: item.id });
      } catch (error) { mismatch(error, item.id); }
    }
    if (!page.nextCursor) break;
    if (page.nextCursor !== page.items.at(-1)?.id) throw new Error("PAGINATION_MISMATCH");
    list.searchParams.set("cursor", page.nextCursor);
  } while (true);
  if (!visited.size) throw new Error("NO_ORDERS");
}

try {
  const { values } = parseArgs({ options: {
    file: { type: "string" }, run: { type: "string" }, api: { type: "string" }, online: { type: "boolean" }, help: { type: "boolean" }
  } });
  if (values.help) console.log(usage);
  else if (values.file && !values.run && !values.api) await printResult(await file(values.file), !!values.online);
  else if (values.run && !values.file && (values.api || process.env.SSA_API_ORIGIN)) {
    await verifyRun(values.run, (values.api || process.env.SSA_API_ORIGIN)!, !!values.online);
  } else {
    console.error(usage);
    process.exitCode = 2;
  }
} catch (error) { mismatch(error); }

import { open } from "node:fs/promises";
import { parseArgs } from "node:util";
import { id, orders, prefix } from "@ssa/contracts/v1";
import { verifyEvidence } from "./verify-evidence.ts";

const maxBytes = 32 * 1024 * 1024;
const usage = "Usage: pnpm verify --file <path> | pnpm verify --run <id> --api <loopback URL>";

function parseDocument(raw: string): unknown {
  const parsed: unknown = JSON.parse(raw);
  // JSON.parse collapses repeated keys. JCS requires unique keys in the input.
  let serializedKeys = 0;
  for (const token of raw.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/gs)) if (token[1]) serializedKeys++;
  let parsedKeys = 0;
  const pending: unknown[] = [parsed];
  while (pending.length) {
    const node = pending.pop();
    if (node !== null && typeof node === "object") {
      if (!Array.isArray(node)) parsedKeys += Object.keys(node).length;
      for (const value of Object.values(node)) if (value !== null && typeof value === "object") pending.push(value);
    }
  }
  if (parsedKeys !== serializedKeys) throw new Error("DUPLICATE_JSON_KEYS");
  return parsed;
}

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

function printResult(raw: string, scope?: { run: string; order: string }) {
  const doc = verifyEvidence(parseDocument(raw));
  if (scope && (doc.runId !== scope.run || doc.order.id !== scope.order)) throw new Error("SCOPE_MISMATCH");
  console.log("LOCAL_MATCH", doc.order.externalId, doc.mode, doc.digest);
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

async function verifyRun(run: string, origin: string) {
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
        printResult(await get(new URL(base + "/" + item.id + "/evidence", api)), { run, order: item.id });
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
    file: { type: "string" }, run: { type: "string" }, api: { type: "string" }, help: { type: "boolean" }
  } });
  if (values.help) console.log(usage);
  else if (values.file && !values.run && !values.api) printResult(await file(values.file));
  else if (values.run && !values.file && (values.api || process.env.SSA_API_ORIGIN)) {
    await verifyRun(values.run, (values.api || process.env.SSA_API_ORIGIN)!);
  } else {
    console.error(usage);
    process.exitCode = 2;
  }
} catch (error) { mismatch(error); }
